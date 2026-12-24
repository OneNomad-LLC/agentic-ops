import type { CardAction, ConnectionKind } from "@agentic-ops/shared";
import { short } from "../ops";
import type { Fields } from "../vault";
import { ToolError } from "../bots/tools/tool";
import { googleToken } from "./google";
import { LOGINS } from "./logins";
import { callTool } from "./mcp";

const TIMEOUT_MS = 30_000;
const CLOUDFLARE_TOOLS = LOGINS.cloudflare!.server!;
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
  /** Set where a GET can change things too, or gives away something secret: whether this path only reads. */
  reads?(path: string): boolean;
  /** Set where the service signs calls in some other way than with one token. */
  signs?(fields: Fields): Record<string, string>;
  /** What to call an account that may do too little to say who it is, from the service's refusal. */
  limited?(reply: string): string | null;
  hint: string;
  /** The same for an account the owner signed in to, where that can do more. */
  loginHint?: string;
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
    hint: "GitHub's REST API, such as /repos/OWNER/REPO/issues. Create a repository with POST /user/repos or /orgs/ORG/repos, then put the code in it with open_pull_request. If GitHub says it is not accessible by integration, the owner has to allow that for its app or token, on GitHub",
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
    get loginHint() {
      return this.hint.replace(/It cannot create.*$/, 'Create one with POST /drive/v3/files and {"name", "mimeType": "application/vnd.google-apps.document"}, or .spreadsheet or .folder');
    },
  },
  digitalocean: {
    base: "https://api.digitalocean.com",
    whoami: "/v2/account",
    account: (reply: { account: { email: string } }) => reply.account.email,
    action: (call) => (deletes(call) ? "delete" : /deployments/.test(call.path) ? "deploy" : /\/(droplets|databases|volumes|load_balancers|apps)$/.test(call.path) ? "spend" : "change"),
    hint: "DigitalOcean's v2 API, such as /v2/droplets and /v2/apps",
  },
  porkbun: {
    base: "https://api.porkbun.com/api/json/v3",
    signs: ({ key = "", token = "" }) => ({ "X-API-Key": key, "X-Secret-API-Key": token }),
    whoami: "/account/balance",
    account: () => "API key",
    reads: (path) => !/\/ssl\/|WpCredentials/.test(path),
    action: (call) =>
      /delete|\/cancel/i.test(call.path) ? "delete" : /\/domain\/(create|renew|transfer|startTransfer)\/|\/buy\/|topup|\/hosting\/create\/|\/(create|renew)Mailbox\//i.test(call.path) ? "spend" : /\/hosting\/(deploy|publish)/.test(call.path) ? "deploy" : "change",
    hint: "Porkbun's v3 API. Read with GET, such as /domain/listAll, /domain/get/DOMAIN and /dns/retrieve/DOMAIN. Change with POST, such as /dns/create/DOMAIN. The body needs no keys",
  },
  resend: {
    base: "https://api.resend.com",
    whoami: "/domains",
    account: (reply: { data: { name: string }[] }) => short(reply.data.map(({ name }) => name).join(", "), 80) || "no domains yet",
    limited: (reply) => (reply.includes("restricted_api_key") ? "sending only" : null),
    reads: (path) => !path.startsWith("/api-keys"),
    action: (call) => (deletes(call) ? "delete" : /^\/(emails|broadcasts)/.test(call.path) ? "message" : "change"),
    hint: "Resend's API, such as GET /domains, GET /emails and POST /emails",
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
      ...(service.signs?.(fields) ?? { Authorization: `${service.scheme ?? "Bearer"} ${token}` }),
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
  const limited = ok ? null : service.limited?.(text);
  if (limited) return limited;
  const said = !ok && fields.login ? /"message":\s*("(?:[^"\\]|\\.)*")/.exec(text)?.[1] : null;
  if (said) throw new Error(`The service says: ${JSON.parse(said) as string}`);
  if (!ok) throw new Error(status === 401 || status === 403 ? "The service did not accept that token." : `The service answered with an error (${status}).`);
  return service.account(JSON.parse(text) as never);
}

/**
 * Cloudflare gives a login to its tool server only, not to its web API. That server runs code against the API, so the
 * same calls go through it, written here and never by a bot. A login with one account needs nothing said about which.
 */
export async function callCloudflare(fields: Fields, { method, path, body }: ApiCall, url = CLOUDFLARE_TOOLS): Promise<{ status: number; ok: boolean; text: string; bytes: Buffer }> {
  addressOf(SERVICES.cloudflare!, path);
  const request = JSON.stringify({ method, path: path.startsWith("/") ? path : `/${path}`, ...(body && { body: JSON.parse(body) }) });
  const answer = (text: string, ok: boolean) => ({ status: ok ? 200 : 400, ok, text, bytes: Buffer.from(text) });
  try {
    const parts = await callTool({ ...fields, url }, "execute", { code: `async () => cloudflare.request(${request})`, truncate: false });
    return answer(parts.map((part) => (part.type === "text" ? part.text : "[image]")).join("\n"), true);
  } catch (error) {
    if (error instanceof ToolError) return answer(error.message, false);
    throw error;
  }
}

/** One call to a connected service, by whichever way its account goes. */
export const reach = (kind: ConnectionKind, fields: Fields, call: ApiCall) => (kind === "cloudflare" && fields.login ? callCloudflare(fields, call) : callApi(SERVICES[kind]!, fields, call));
