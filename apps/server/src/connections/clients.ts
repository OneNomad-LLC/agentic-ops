import { randomBytes } from "node:crypto";
import type { ClientSetup, OwnClient } from "@agentic-ops/shared";
import { config } from "../config";
import type { Fields, Vault } from "../vault";

/** Where every service sends the owner back to. */
export const RETURN_TO = `${config.publicUrl}/api/sign-in-return`;
/** Describes this app to services that look it up by address in place of registering it. */
export const CLIENT_PAGE = `${RETURN_TO}/client.json`;
export const CLIENT = { client_name: "Agentic Ops", redirect_uris: [RETURN_TO], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
export const isPublic = config.publicUrl.startsWith("https://");

/** Kept in an object so tests can point it elsewhere. */
export const GITHUB = { web: "https://github.com", api: "https://api.github.com" };
export const SLACK_SCOPES = ["channels:history", "channels:read", "groups:history", "groups:read", "users:read", "chat:write"];
/**
 * What bots do on GitHub. Administration is what creating a repository takes. Not workflows: a branch is pushed without
 * asking, and one that changes a workflow could run it with the repository's secrets.
 */
const GITHUB_RIGHTS = { administration: "write", metadata: "read", contents: "write", pull_requests: "write", issues: "write", actions: "read", checks: "read", statuses: "read" };
const GOOGLE_APIS = ["drive", "docs", "sheets", "calendar-json"].map((name) => `${name}.googleapis.com`).join(",");

/**
 * This copy as a service knows it, where one app for every copy would tie them all to whoever owns that app. The owner
 * makes it once and it stays theirs.
 */
export interface Client {
  id: string;
  secret: string;
  /** On GitHub, where the owner chooses the repositories. */
  page?: string;
  /** Whether that was done once. */
  installed?: boolean;
}

export function createClients(vault: Vault) {
  const key = (name: OwnClient) => `client:${name}`;
  return {
    get(name: OwnClient): Client | null {
      const fields = vault.get(key(name));
      return fields ? (JSON.parse(fields.client ?? "") as Client) : null;
    },
    save: (name: OwnClient, client: Client) => vault.put(key(name), { client: JSON.stringify(client) }),
  };
}

function readGoogleFile(text: string): Client {
  let file: { web?: { client_id?: string; client_secret?: string; redirect_uris?: string[] }; installed?: unknown };
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw new Error("That is not the file Google gives for a client.");
  }
  if (file.installed) throw new Error("That client is of another type. Create one of the type Web application.");
  const { client_id: id, client_secret: secret, redirect_uris: back = [] } = file.web ?? {};
  if (!id || !secret) throw new Error("That is not the file Google gives for a client.");
  if (!back.includes(RETURN_TO)) throw new Error(`That client does not have ${RETURN_TO} as a redirect address. Add it, then download the file again.`);
  return { id, secret };
}

/** What the owner filled in, or null when that is still to come. */
export function readClient(name: OwnClient, given: Fields): Client | null {
  if (name === "google") return given.clientFile ? readGoogleFile(given.clientFile) : null;
  const [id, secret] = [given.clientId?.trim(), given.clientSecret?.trim()];
  return id && secret ? { id, secret } : null;
}

const slackManifest = () => ({
  display_information: { name: CLIENT.client_name },
  features: { bot_user: { display_name: CLIENT.client_name, always_online: false } },
  oauth_config: { redirect_urls: [RETURN_TO], scopes: { bot: SLACK_SCOPES } },
});

/** What the owner has to do once before the first sign-in. */
export function setupOf(name: "google" | "slack"): ClientSetup {
  if (!isPublic && (name === "slack" || new URL(config.publicUrl).hostname !== "localhost")) throw new Error(`${name === "slack" ? "Slack" : "Google"} only signs in to an https address, and this copy is at ${config.publicUrl}.`);
  if (name === "google") return { name, returnTo: RETURN_TO, create: "https://console.cloud.google.com/auth/overview/personal", enable: `https://console.cloud.google.com/flows/enableapi?apiid=${GOOGLE_APIS}` };
  return { name, returnTo: RETURN_TO, create: `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest()))}` };
}

/** The app GitHub makes for the owner at one click. It is told of nothing that happens there, so it has no webhook. */
export const githubManifest = () => ({
  // No two apps on GitHub may share a name.
  name: `Agentic Ops ${randomBytes(4).toString("hex")}`,
  url: `https://github.com/${config.repository}`,
  redirect_url: `${RETURN_TO}/github`,
  callback_urls: [RETURN_TO],
  // Or it could not be used for the owner's organizations. It gives nobody else anything.
  public: true,
  request_oauth_on_install: true,
  default_permissions: GITHUB_RIGHTS,
});

/** Whether the owner's app is gone, or was made when bots needed less. GitHub tells anyone what a public app may do. */
export async function needsNewApp({ page }: Pick<Client, "page">): Promise<boolean> {
  const slug = /\/apps\/([^/]+)\//.exec(page ?? "")?.[1];
  if (!slug) return false;
  const response = await fetch(`${GITHUB.api}/apps/${slug}`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "agentic-ops" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!response?.ok) return response?.status === 404;
  const { permissions = {} } = (await response.json().catch(() => ({}))) as { permissions?: Record<string, string> };
  return Object.entries(GITHUB_RIGHTS).some(([name, level]) => permissions[name] !== level && !(level === "read" && permissions[name]));
}

/** Trades what GitHub sent the owner back with for the app it made. */
export async function claimGithubApp(code: string): Promise<Client> {
  const response = await fetch(`${GITHUB.api}/app-manifests/${encodeURIComponent(code)}/conversions`, {
    method: "POST",
    headers: { Accept: "application/vnd.github+json", "User-Agent": "agentic-ops" },
    signal: AbortSignal.timeout(30_000),
  });
  const app = (await response.json().catch(() => ({}))) as { client_id?: string; client_secret?: string; slug?: string; message?: string };
  if (!response.ok || !app.client_id || !app.client_secret || !app.slug) throw new Error(`GitHub did not hand over the app: ${app.message ?? response.status}`);
  return { id: app.client_id, secret: app.client_secret, page: `${GITHUB.web}/apps/${encodeURIComponent(app.slug)}/installations/new` };
}
