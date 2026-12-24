import { randomBytes } from "node:crypto";
import { discoverAuthorizationServerMetadata, discoverOAuthServerInfo, exchangeAuthorization, refreshAuthorization, registerClient, startAuthorization } from "@modelcontextprotocol/sdk/client/auth.js";
import { InvalidClientError, InvalidGrantError, UnauthorizedClientError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthorizationServerMetadata, OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { ClientSetup, ConnectionKind, OwnClient } from "@agentic-ops/shared";
import { ToolError } from "../bots/tools/tool";
import { config } from "../config";
import type { Fields, Vault } from "../vault";
import { claimGithubApp, CLIENT, CLIENT_PAGE, createClients, GITHUB, isPublic, needsNewApp, readClient, RETURN_TO, setupOf, SLACK_SCOPES, type Client } from "./clients";

const LIFETIME_MS = 15 * 60_000;
/** A token this close to its end is renewed first. */
const MARGIN_MS = 90_000;

interface Place {
  /** A tool server, which says itself where its owner signs in. */
  server?: string;
  /** Or the sign-in of a service whose web API takes the token as it is. */
  issuer?: string;
  /** Set where the service does not say these itself. */
  metadata?: AuthorizationServerMetadata;
  scope?: string;
  /** What else its sign-in page has to be told. */
  asks?: Record<string, string>;
  /** Set where the service only knows apps that somebody made there. This copy then has one of its owner's. */
  client?: OwnClient;
  /** Set where it only knows apps that describe themselves at an address. */
  byAddress?: true;
  /** Set where a sign-in is not tied to the page it began on by a code of its own, only by the state. */
  plain?: true;
}

const google = (scope: string): Place => ({ issuer: "https://accounts.google.com", client: "google", scope: `openid email ${scope}`, asks: { access_type: "offline", prompt: "consent" } });

/** Where to sign in. No copy of this app needs an account of ours with any of them. */
export const LOGINS: Partial<Record<ConnectionKind, Place>> = {
  digitalocean: { issuer: "https://cloud.digitalocean.com" },
  resend: { issuer: "https://api.resend.com", scope: "full_access" },
  // Asking for nothing in particular has its page offer the owner the choice.
  cloudflare: { server: "https://mcp.cloudflare.com/mcp" },
  porkbun: { server: "https://mcp.porkbun.com/mcp", scope: "api offline_access" },
  vercel: { server: "https://mcp.vercel.com", scope: "openid offline_access", byAddress: true },
  github: { issuer: "https://github.com/login/oauth", client: "github" },
  gmail: google("https://mail.google.com/"),
  calendar: google("https://www.googleapis.com/auth/calendar.readonly"),
  drive: google("https://www.googleapis.com/auth/drive"),
  slack: {
    metadata: { issuer: "https://slack.com", authorization_endpoint: "https://slack.com/oauth/v2/authorize", token_endpoint: "https://slack.com/api/oauth.v2.access", revocation_endpoint: "https://slack.com/api/auth.revoke", response_types_supported: ["code"] },
    client: "slack",
    scope: SLACK_SCOPES.join(","),
    plain: true,
  },
};

/** What it takes to stay signed in. Kept in the vault with the connection, as `login`. */
interface Login {
  issuer: string;
  metadata: AuthorizationServerMetadata;
  client: OAuthClientInformationMixed;
  resource?: string;
  refresh?: string;
  /** In milliseconds. Null when the service did not say. */
  until: number | null;
}

interface Waiting {
  login: Login;
  verifier: string;
  finish(fields: Fields): Promise<{ id: string }>;
  given: Fields;
  timer: NodeJS.Timeout;
  place: Place;
  plain: boolean;
  /** Set until GitHub has made the app that the owner then signs in with. */
  creating: boolean;
}

/** `creates` is set where the service first has the owner make an app. */
export type Begun = { id: string; link: string; creates?: true } | { setup: ClientSetup };

export type SignInState = { waiting: true } | { waiting: false; problem: string | null; connectionId?: string };

const safe = (address: string | undefined) => {
  const url = address && URL.canParse(address) ? new URL(address) : null;
  return url !== null && (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)));
};

const introduced = ({ id, secret }: Client): OAuthClientInformationMixed => ({ client_id: id, client_secret: secret, token_endpoint_auth_method: "client_secret_post" });

const MEANS: Record<string, string> = { bad_refresh_token: "invalid_grant", bad_verification_code: "invalid_grant", incorrect_client_credentials: "invalid_client", bad_client_secret: "invalid_client", invalid_client_id: "invalid_client" };

/** GitHub and Slack answer 200 and say in the body that it failed. */
async function fetchPlainly(url: string | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, init);
  const { error, error_description } = response.ok ? ((await response.clone().json().catch(() => ({}))) as { error?: string; error_description?: string }) : {};
  return error ? Response.json({ error: MEANS[error] ?? error, error_description: error_description ?? error }, { status: 400 }) : response;
}

function kept(login: Login, tokens: OAuthTokens): Fields {
  const next: Login = { ...login, refresh: tokens.refresh_token ?? login.refresh, until: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null };
  return { token: tokens.access_token, login: JSON.stringify(next) };
}

/** Signing in to a service in the owner's browser, and staying signed in. */
export function createLogins(vault: Vault, onSignedOut: (connectionId: string) => void) {
  const clients = createClients(vault);
  const waiting = new Map<string, Waiting>();
  const ended = new Map<string, { problem: string | null; connectionId?: string }>();
  /** Back from the service, and being tried. */
  const finishing = new Set<string>();
  const renewing = new Map<string, Promise<Fields>>();

  function end(state: string, problem: string | null, connectionId?: string) {
    clearTimeout(waiting.get(state)?.timer);
    waiting.delete(state);
    ended.set(state, { problem, connectionId });
    setTimeout(() => ended.delete(state), LIFETIME_MS).unref();
  }

  async function find(place: Place) {
    if (place.metadata) return { issuer: place.metadata.issuer, metadata: place.metadata, resource: undefined };
    if (place.issuer) return { issuer: place.issuer, metadata: await discoverAuthorizationServerMetadata(place.issuer), resource: undefined };
    const { authorizationServerUrl, authorizationServerMetadata, resourceMetadata } = await discoverOAuthServerInfo(place.server ?? "");
    const resource = resourceMetadata?.resource;
    // The token is for this server only if the server says so itself.
    if (resource && new URL(resource).origin !== new URL(place.server ?? "").origin) throw new Error("That server names another one as the place to sign in for.");
    return { issuer: authorizationServerUrl, metadata: authorizationServerMetadata, resource };
  }

  /** Has the service know this app, by itself wherever that can be. */
  async function introduce(place: Place, issuer: string, metadata: AuthorizationServerMetadata): Promise<OAuthClientInformationMixed> {
    const looksUp = isPublic && metadata.client_id_metadata_document_supported === true;
    if (looksUp && (place.byAddress || !metadata.registration_endpoint)) return { client_id: CLIENT_PAGE };
    if (place.byAddress) throw new Error(`That service only signs in to an https address, and this copy is at ${config.publicUrl}.`);
    if (!metadata.registration_endpoint) throw new Error("That service has no login that this app can use. Give it a token instead.");
    if (!safe(metadata.registration_endpoint)) throw new Error("The addresses that service gives for signing in are not safe to use.");
    return registerClient(issuer, { metadata, clientMetadata: { ...CLIENT, ...(place.scope && { scope: place.scope }) } }).catch((error: Error) => {
      throw new Error(`The service did not let this app sign in: ${error.message}`);
    });
  }

  const renewed = (login: Login) => refreshAuthorization(login.issuer, { metadata: login.metadata, clientInformation: login.client, refreshToken: login.refresh!, resource: login.resource, fetchFn: fetchPlainly });

  async function renew(id: string, fields: Fields, login: Login): Promise<Fields> {
    try {
      const next = { ...fields, ...kept(login, await renewed(login)) };
      // Saved before it is used, because most services accept each refresh token only once.
      if (vault.get(id)) vault.put(id, next);
      return next;
    } catch (error) {
      if (!(error instanceof InvalidGrantError || error instanceof InvalidClientError || error instanceof UnauthorizedClientError)) throw new ToolError("The service could not be reached to renew the sign-in. Try again in a moment.");
      onSignedOut(id);
      throw new ToolError("That sign-in has ended. The owner has to sign in again under Settings, Connections.");
    }
  }

  return {
    /**
     * Gives the page to send the owner to, or what they have to set up before there is one. `details` is that setup once
     * it is done, and `again` starts it over. `finish` gets the details to save once they are back.
     */
    async begin(place: Place, given: Fields, finish: (fields: Fields) => Promise<{ id: string }>, details: Fields = {}, again = false): Promise<Begun> {
      const { client: name } = place;
      const saved = name && !again ? clients.get(name) : null;
      const own = name ? (readClient(name, details) ?? (saved && name === "github" && (await needsNewApp(saved)) ? null : saved)) : null;
      if (name && name !== "github" && !own) return { setup: setupOf(name) };
      const { issuer, metadata, resource } = await find(place).catch((error: Error) => {
        throw new Error(`Could not find where to sign in: ${error.message}`);
      });
      if (!metadata) throw new Error("That service has no login that this app can use. Give it a token instead.");
      if (![metadata.authorization_endpoint, metadata.token_endpoint].every(safe)) throw new Error("The addresses that service gives for signing in are not safe to use.");
      const creating = name === "github" && !own;
      const client = own ? introduced(own) : creating ? { client_id: "" } : await introduce(place, issuer, metadata);
      const id = randomBytes(32).toString("base64url");
      const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, { metadata, clientInformation: client, redirectUrl: RETURN_TO, scope: place.scope, state: id, resource: resource ? new URL(resource) : undefined });
      for (const [key, value] of Object.entries(place.asks ?? {})) authorizationUrl.searchParams.set(key, value);
      if (place.plain) for (const key of ["code_challenge", "code_challenge_method"]) authorizationUrl.searchParams.delete(key);
      // GitHub gives an app no repositories until the owner has chosen some, and signs them in on the way.
      const choosing = own?.page && !own.installed ? `${own.page}?state=${id}` : null;
      const timer = setTimeout(() => end(id, "That took too long. Start again."), LIFETIME_MS).unref();
      waiting.set(id, { login: { issuer, metadata, client, resource, until: null }, verifier: codeVerifier, finish, given: { ...given, ...(own?.page && { page: own.page }) }, timer, place, plain: place.plain === true || choosing !== null || creating, creating });
      if (creating) return { id, link: `${RETURN_TO}/github/new?state=${id}`, creates: true };
      return { id, link: choosing ?? authorizationUrl.toString() };
    },

    /** Whether this sign-in is one that begins with the owner making an app on GitHub. */
    creates: (id: string) => waiting.get(id)?.creating === true,

    /** GitHub made the app. Gives the page where the owner chooses repositories and signs in with it. */
    async created({ state = "", code = "" }: Record<string, string>): Promise<{ next: string } | { problem: string }> {
      const attempt = waiting.get(state);
      if (!attempt?.creating || !code) return { problem: "That sign-in has ended. Start again from Settings." };
      attempt.creating = false;
      try {
        const app = await claimGithubApp(code);
        clients.save("github", app);
        attempt.login.client = introduced(app);
        attempt.given.page = app.page!;
        return { next: `${app.page}?state=${state}` };
      } catch (error) {
        end(state, (error as Error).message);
        return { problem: (error as Error).message };
      }
    },

    /** The owner is back. The state is what proves it is them: only the page they started from was given it. */
    async finish(query: Record<string, string>): Promise<string | null> {
      const id = query.state ?? "";
      const attempt = waiting.get(id);
      if (!attempt || attempt.creating) return "That sign-in has ended. Start again from Settings.";
      const { login, verifier, given, place, plain } = attempt;
      // One try each, whatever comes of it.
      waiting.delete(id);
      finishing.add(id);
      let connectionId: string | undefined;
      const problem = await (async () => {
        if (query.iss && query.iss !== login.metadata.issuer) return "The answer came from somewhere else. Start again.";
        if (query.error || !query.code) return query.error === "access_denied" ? "You did not allow it, so nothing was connected." : `The service said no: ${query.error_description ?? query.error ?? "no reason given"}`;
        const { client_id, client_secret = "" } = login.client;
        const tokens = await exchangeAuthorization(login.issuer, {
          metadata: login.metadata,
          clientInformation: login.client,
          authorizationCode: query.code,
          codeVerifier: verifier,
          redirectUri: RETURN_TO,
          resource: login.resource,
          fetchFn: fetchPlainly,
          ...(plain && {
            addClientAuthentication: (_headers: Headers, form: URLSearchParams) => {
              form.delete("code_verifier");
              form.set("client_id", client_id);
              form.set("client_secret", client_secret);
            },
          }),
        }).catch((error: Error) => {
          throw error instanceof InvalidClientError ? new Error("The service does not know this copy any more. Set it up again.") : error;
        });
        // It works, so it is what the next sign-in uses too.
        if (place.client) clients.save(place.client, { ...clients.get(place.client), id: client_id, secret: client_secret, ...(given.page && { page: given.page, installed: true }) });
        if (place.client === "google") {
          const allowed = tokens.scope?.split(" ") ?? [];
          if (place.scope!.split(" ").some((scope) => scope.startsWith("https:") && !allowed.includes(scope))) return "The box for this access was not ticked on Google's page. Sign in again and tick it.";
        }
        ({ id: connectionId } = await attempt.finish({ ...given, ...kept(login, tokens) }));
        return null;
      })().catch((error: Error) => error.message || "That sign-in did not work.");
      clearTimeout(attempt.timer);
      finishing.delete(id);
      end(id, problem, connectionId);
      return problem;
    },

    state: (id: string): SignInState => {
      if (waiting.has(id) || finishing.has(id)) return { waiting: true };
      return { waiting: false, ...(ended.get(id) ?? { problem: "That sign-in has ended. Start again." }) };
    },

    cancel: (id: string) => waiting.has(id) && end(id, null),

    /** The details of a connection with a token that still works. */
    async fresh(id: string, fields: Fields): Promise<Fields> {
      if (!fields.login) return fields;
      const login = JSON.parse(fields.login) as Login;
      if (login.until === null || login.until - Date.now() > MARGIN_MS || !login.refresh) return fields;
      const going = renewing.get(id) ?? renew(id, vault.get(id) ?? fields, login).finally(() => renewing.delete(id));
      renewing.set(id, going);
      return going;
    },

    /** Tells the service that this app is done with the login. Nothing depends on the answer. */
    async revoke(kind: ConnectionKind, fields: Fields) {
      if (!fields.login) return;
      const login = JSON.parse(fields.login) as Login;
      const { metadata, client, refresh, until } = login;
      const ask = { signal: AbortSignal.timeout(15_000) };
      if (LOGINS[kind]?.client === "github") {
        // It has to be named by a token that still works.
        const token = until !== null && until < Date.now() && refresh ? (await renewed(login).catch(() => null))?.access_token : fields.token;
        const authorization = `Basic ${Buffer.from(`${client.client_id}:${client.client_secret}`).toString("base64")}`;
        if (token) await fetch(`${GITHUB.api}/applications/${client.client_id}/grant`, { ...ask, method: "DELETE", headers: { Accept: "application/vnd.github+json", "User-Agent": "agentic-ops", Authorization: authorization }, body: JSON.stringify({ access_token: token }) }).catch(() => {});
        return;
      }
      const address = (metadata as { revocation_endpoint?: string }).revocation_endpoint;
      if (!safe(address)) return;
      const body = new URLSearchParams({ client_id: client.client_id, token: refresh ?? fields.token ?? "", token_type_hint: refresh ? "refresh_token" : "access_token" });
      await fetch(address!, { ...ask, method: "POST", body }).catch(() => {});
    },
  };
}
export type Logins = ReturnType<typeof createLogins>;
