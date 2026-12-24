import { createPrivateKey, createSign } from "node:crypto";
import type { Fields } from "../vault";

/** Kept in an object so tests can point it elsewhere. */
export const GOOGLE = { token: "https://oauth2.googleapis.com/token", userinfo: "https://openidconnect.googleapis.com/v1/userinfo", calendar: "https://www.googleapis.com/calendar/v3" };
const SCOPE = "https://www.googleapis.com/auth/drive";

interface ServiceKey {
  client_email: string;
  private_key: string;
}

const tokens = new Map<string, { value: string; until: number }>();
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function readServiceKey(text: string): ServiceKey {
  try {
    const key = JSON.parse(text) as Partial<ServiceKey>;
    if (!key.client_email || !key.private_key) throw new Error();
    createPrivateKey(key.private_key);
    return key as ServiceKey;
  } catch {
    throw new Error("That is not a service account key. Paste everything in the .json file Google gave you.");
  }
}

/** Asks Google something with the owner's login. Its own words are passed on, because they say what to turn on where. */
export async function askGoogle<T>(fields: Fields, address: string): Promise<T> {
  const response = await fetch(address, { headers: { Authorization: `Bearer ${fields.token}` }, signal: AbortSignal.timeout(30_000) });
  const reply = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!response.ok) throw new Error(`Google says: ${reply.error?.message ?? response.status}`);
  return reply;
}

/** The address of who signed in. */
export async function googleAccount(fields: Fields): Promise<string> {
  const { email } = await askGoogle<{ email?: string }>(fields, GOOGLE.userinfo);
  if (!email) throw new Error("Google did not say whose account that is.");
  return email;
}

/** The owner's login, or a service account, which sees only what people have shared with its address. */
export async function googleToken(fields: Fields): Promise<string> {
  if (fields.login) return fields.token ?? "";
  const key = readServiceKey(fields.key ?? "");
  const known = tokens.get(key.private_key);
  if (known && known.until > Date.now()) return known.value;
  const now = Math.floor(Date.now() / 1000);
  const claim = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: key.client_email, scope: SCOPE, aud: GOOGLE.token, iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(claim).sign(key.private_key, "base64url");
  const response = await fetch(GOOGLE.token, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${claim}.${signature}` }),
    signal: AbortSignal.timeout(30_000),
  });
  const reply = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!response.ok || !reply.access_token) throw new Error(`Google did not accept that key: ${reply.error_description ?? response.status}`);
  tokens.set(key.private_key, { value: reply.access_token, until: Date.now() + ((reply.expires_in ?? 3600) - 120) * 1000 });
  return reply.access_token;
}
