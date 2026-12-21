import type { CardAction, ConnectionKind } from "@agentic-ops/shared";
import type { Fields } from "../vault";
import { googleToken } from "./google";

const TIMEOUT_MS = 30_000;
const MAX_REPLY = 2 * 1024 * 1024;

export interface ApiCall {
  method: string;
  /** From the slash after the service's address, with any query. */
  path: string;
  body?: string;
}

interface Service {
  base: string;
  /** Parts of the service with an address of their own, by how their paths start. */
  parts?: Record<string, string>;
  /** Set where the token has to be fetched with what the owner gave. */
  token?(fields: Fields): Promise<string>;
  headers?: Record<string, string>;
  scheme?: string;
  /** A call that proves the token works, and how to name the account from its answer. */
  whoami: string;
  account(reply: never): string;
  /** What a change is, for its approval card. */
  action(call: ApiCall): CardAction;
  /** Set where a GET can change things too: whether this path only reads. */
  reads?(path: string): boolean;
  hint: string;
}

const deletes = (call: ApiCall) => call.method === "DELETE";

/** Services bots use through their own web API, with the token added here and never shown to a bot. */
export const SERVICES: Partial<Record<ConnectionKind, Service>> = {
  github: {
    base: "https://api.github.com",
    headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    whoami: "/user",
    account: (reply: { login: string }) => reply.login,
    action: (call) =>
      deletes(call) ? "delete" : /\/merge$|\/merges$|\/git\/refs|\/releases|\/contents\//.test(call.path) ? "push" : /\/dispatches$|\/deployments/.test(call.path) ? "deploy" : /comments|\/issues|\/reviews/.test(call.path) ? "message" : "change",
    hint: "GitHub's REST API, such as /repos/OWNER/REPO/issues",
  },
  slack: {
    base: "https://slack.com/api",
    whoami: "/auth.test",
    account: (reply: { team: string; user: string }) => `${reply.user} in ${reply.team}`,
    reads: (path) => /\.(list|history|info|replies|members|get|test|getPermalink)$|\/search\.\w+$/.test(path),
    action: (call) => (/delete|archive|kick/.test(call.path) ? "delete" : "message"),
    hint: "Slack's Web API, such as GET /conversations.list, GET /conversations.history?channel=ID and POST /chat.postMessage",
  },
  discord: {
    base: "https://discord.com/api/v10",
    scheme: "Bot",
    whoami: "/users/@me",
    account: (reply: { username: string }) => reply.username,
    action: (call) => (deletes(call) ? "delete" : "message"),
    hint: "Discord's API, such as GET /users/@me/guilds, GET /guilds/ID/channels and POST /channels/ID/messages",
  },
  vercel: {
    base: "https://api.vercel.com",
    whoami: "/v2/user",
    account: (reply: { user: { username: string } }) => reply.user.username,
    action: (call) => (deletes(call) ? "delete" : /deployments|promote|rollback|alias/.test(call.path) ? "deploy" : "change"),
    hint: "Vercel's REST API, such as /v9/projects and /v6/deployments",
  },
  cloudflare: {
    base: "https://api.cloudflare.com/client/v4",
    whoami: "/user/tokens/verify",
    account: () => "API token",
    action: (call) => (deletes(call) ? "delete" : /workers|pages/.test(call.path) ? "deploy" : "change"),
    hint: "Cloudflare's v4 API, such as /zones and /zones/ID/dns_records",
  },
  drive: {
    base: "https://www.googleapis.com",
    parts: { "/v4/spreadsheets": "https://sheets.googleapis.com", "/v1/documents": "https://docs.googleapis.com" },
    token: googleToken,
    whoami: "/drive/v3/about?fields=user",
    account: (reply: { user: { emailAddress: string } }) => reply.user.emailAddress,
    action: (call) => (deletes(call) ? "delete" : /\/permissions/.test(call.path) ? "message" : "change"),
    hint: "Google Drive, Sheets and Docs. Find files with GET /drive/v3/files?q=QUERY&fields=files(id,name,mimeType,modifiedTime), read a Doc with GET /drive/v3/files/ID/export?mimeType=text/markdown, a sheet with GET /v4/spreadsheets/ID/values/RANGE, and any other file with GET /drive/v3/files/ID?alt=media and save_as. Change them with PUT /v4/spreadsheets/ID/values/RANGE?valueInputOption=USER_ENTERED and POST /v1/documents/ID:batchUpdate. It cannot create files, only change ones shared with it",
  },
  digitalocean: {
    base: "https://api.digitalocean.com",
    whoami: "/v2/account",
    account: (reply: { account: { email: string } }) => reply.account.email,
    action: (call) => (deletes(call) ? "delete" : /deployments/.test(call.path) ? "deploy" : /\/(droplets|databases|volumes|load_balancers|apps)$/.test(call.path) ? "spend" : "change"),
    hint: "DigitalOcean's v2 API, such as /v2/droplets and /v2/apps",
  },
};

/** The full address, or an error if the path tries to leave the service. */
export function addressOf(service: Service, path: string): URL {
  const full = path.startsWith("/") ? path : `/${path}`;
  const start = Object.keys(service.parts ?? {}).find((entry) => full.startsWith(entry));
  const base = new URL(start ? service.parts![start]! : service.base);
  const url = new URL(`${base.origin}${base.pathname.replace(/\/$/, "")}${full}`);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new Error("That path leads outside the service.");
  return url;
}

/** Whether a call only reads, and so needs nobody's approval. */
export const onlyReads = (service: Service, call: ApiCall) =>
  call.method === "GET" && (service.reads?.(addressOf(service, call.path).pathname) ?? true);

export async function callApi(service: Service, fields: Fields, call: ApiCall): Promise<{ status: number; ok: boolean; text: string; bytes: Buffer }> {
  const token = service.token ? await service.token(fields) : fields.token;
  const response = await fetch(addressOf(service, call.path), {
    method: call.method,
    headers: {
      ...service.headers,
      Authorization: `${service.scheme ?? "Bearer"} ${token}`,
      "User-Agent": "agentic-ops",
      ...(call.body ? { "Content-Type": "application/json" } : {}),
    },
    body: call.body,
    // A redirect is reported, not followed, so the token only ever goes to the service itself.
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = bytes.subarray(0, MAX_REPLY).toString("utf8");
  // Slack answers 200 and says in the body that it failed.
  const refused = service.base.startsWith("https://slack.com") && /^\s*\{\s*"ok":\s*false/.test(text);
  return { status: response.status, ok: response.ok && !refused, text, bytes };
}

export async function checkApi(service: Service, fields: Fields): Promise<string> {
  const { ok, status, text } = await callApi(service, fields, { method: "GET", path: service.whoami });
  if (!ok) throw new Error(status === 401 || status === 403 ? "The service did not accept that token." : `The service answered with an error (${status}).`);
  return service.account(JSON.parse(text) as never);
}
