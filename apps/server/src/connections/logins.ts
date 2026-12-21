import { randomBytes } from "node:crypto";
import { discoverAuthorizationServerMetadata, discoverOAuthServerInfo, exchangeAuthorization, refreshAuthorization, registerClient, startAuthorization } from "@modelcontextprotocol/sdk/client/auth.js";
import { InvalidClientError, InvalidGrantError, UnauthorizedClientError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthorizationServerMetadata, OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { ConnectionKind } from "@agentic-ops/shared";
import { ToolError } from "../bots/tools/tool";
import { config } from "../config";
import type { Fields, Vault } from "../vault";

const LIFETIME_MS = 15 * 60_000;
/** A token this close to its end is renewed first. */
const MARGIN_MS = 90_000;
const RETURN_TO = `${config.publicUrl}/api/sign-in-return`;

interface Place {
  /** A tool server, which says itself where its owner signs in. */
  server?: string;
  /** Or the sign-in of a service whose web API takes the token as it is. */
  issuer?: string;
  scope?: string;
}

/** Where to sign in. Each of these lets an app introduce itself, so no copy of this one needs an account with them. */
export const LOGINS: Partial<Record<ConnectionKind, Place>> = {
  digitalocean: { issuer: "https://cloud.digitalocean.com" },
  resend: { issuer: "https://api.resend.com", scope: "full_access" },
  // Asking for nothing in particular has its page offer the owner the choice.
  cloudflare: { server: "https://mcp.cloudflare.com/mcp" },
  porkbun: { server: "https://mcp.porkbun.com/mcp", scope: "api offline_access" },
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
  finish(fields: Fields): Promise<unknown>;
  given: Fields;
  timer: NodeJS.Timeout;
}

export type SignInState = { waiting: true } | { waiting: false; problem: string | null };

const safe = (address: string | undefined) => {
  const url = address && URL.canParse(address) ? new URL(address) : null;
  return url !== null && (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)));
};

function kept(login: Login, tokens: OAuthTokens): Fields {
  const next: Login = { ...login, refresh: tokens.refresh_token ?? login.refresh, until: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null };
  return { token: tokens.access_token, login: JSON.stringify(next) };
}

/** Signing in to a service in the owner's browser, and staying signed in. */
export function createLogins(vault: Vault, onSignedOut: (connectionId: string) => void) {
  const waiting = new Map<string, Waiting>();
  const ended = new Map<string, string | null>();
  /** Back from the service, and being tried. */
  const finishing = new Set<string>();
  const renewing = new Map<string, Promise<Fields>>();

  function end(state: string, problem: string | null) {
    clearTimeout(waiting.get(state)?.timer);
    waiting.delete(state);
    ended.set(state, problem);
    setTimeout(() => ended.delete(state), LIFETIME_MS).unref();
  }

  async function find(place: Place) {
    if (place.issuer) return { issuer: place.issuer, metadata: await discoverAuthorizationServerMetadata(place.issuer), resource: undefined };
    const { authorizationServerUrl, authorizationServerMetadata, resourceMetadata } = await discoverOAuthServerInfo(place.server ?? "");
    const resource = resourceMetadata?.resource;
    // The token is for this server only if the server says so itself.
    if (resource && new URL(resource).origin !== new URL(place.server ?? "").origin) throw new Error("That server names another one as the place to sign in for.");
    return { issuer: authorizationServerUrl, metadata: authorizationServerMetadata, resource };
  }

  async function renew(id: string, fields: Fields, login: Login): Promise<Fields> {
    try {
      const tokens = await refreshAuthorization(login.issuer, { metadata: login.metadata, clientInformation: login.client, refreshToken: login.refresh!, resource: login.resource });
      const next = { ...fields, ...kept(login, tokens) };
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
    /** Gives the page to send the owner to. `finish` gets the details to save once they are back. */
    async begin(place: Place, given: Fields, finish: (fields: Fields) => Promise<unknown>): Promise<{ id: string; link: string }> {
      const { issuer, metadata, resource } = await find(place).catch((error: Error) => {
        throw new Error(`Could not find where to sign in: ${error.message}`);
      });
      if (!metadata?.registration_endpoint) throw new Error("That service has no login that this app can use. Give it a token instead.");
      if (![metadata.authorization_endpoint, metadata.token_endpoint, metadata.registration_endpoint].every(safe)) throw new Error("The addresses that service gives for signing in are not safe to use.");
      const client = await registerClient(issuer, {
        metadata,
        clientMetadata: { client_name: "Agentic Ops", redirect_uris: [RETURN_TO], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", ...(place.scope && { scope: place.scope }) },
      }).catch((error: Error) => {
        throw new Error(`The service did not let this app sign in: ${error.message}`);
      });
      const id = randomBytes(32).toString("base64url");
      const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, { metadata, clientInformation: client, redirectUrl: RETURN_TO, scope: place.scope, state: id, resource: resource ? new URL(resource) : undefined });
      const timer = setTimeout(() => end(id, "That took too long. Start again."), LIFETIME_MS).unref();
      waiting.set(id, { login: { issuer, metadata, client, resource, until: null }, verifier: codeVerifier, finish, given, timer });
      return { id, link: authorizationUrl.toString() };
    },

    /** The owner is back. The state is what proves it is them: only the page they started from was given it. */
    async finish(query: Record<string, string>): Promise<string | null> {
      const id = query.state ?? "";
      const attempt = waiting.get(id);
      if (!attempt) return "That sign-in has ended. Start again from Settings.";
      const { login, verifier, given } = attempt;
      // One try each, whatever comes of it.
      waiting.delete(id);
      finishing.add(id);
      const problem = await (async () => {
        if (query.iss && query.iss !== login.metadata.issuer) return "The answer came from somewhere else. Start again.";
        if (query.error || !query.code) return query.error === "access_denied" ? "You did not allow it, so nothing was connected." : `The service said no: ${query.error_description ?? query.error ?? "no reason given"}`;
        const tokens = await exchangeAuthorization(login.issuer, { metadata: login.metadata, clientInformation: login.client, authorizationCode: query.code, codeVerifier: verifier, redirectUri: RETURN_TO, resource: login.resource });
        await attempt.finish({ ...given, ...kept(login, tokens) });
        return null;
      })().catch((error: Error) => error.message || "That sign-in did not work.");
      clearTimeout(attempt.timer);
      finishing.delete(id);
      end(id, problem);
      return problem;
    },

    state: (id: string): SignInState => {
      if (waiting.has(id) || finishing.has(id)) return { waiting: true };
      const problem = ended.get(id);
      return { waiting: false, problem: problem === undefined ? "That sign-in has ended. Start again." : problem };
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
    async revoke(fields: Fields | null) {
      if (!fields?.login) return;
      const { metadata, client, refresh } = JSON.parse(fields.login) as Login;
      const address = (metadata as { revocation_endpoint?: string }).revocation_endpoint;
      if (!safe(address)) return;
      const body = new URLSearchParams({ client_id: client.client_id, token: refresh ?? fields.token ?? "", token_type_hint: refresh ? "refresh_token" : "access_token" });
      await fetch(address!, { method: "POST", body, signal: AbortSignal.timeout(15_000) }).catch(() => {});
    },
  };
}
export type Logins = ReturnType<typeof createLogins>;
