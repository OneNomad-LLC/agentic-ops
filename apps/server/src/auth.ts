import { passkey } from "@better-auth/passkey";
import { APIError } from "better-auth/api";
import { betterAuth, type BetterAuthOptions, type GenericEndpointContext } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { twoFactor } from "better-auth/plugins";
import type { MiddlewareHandler } from "hono";
import { config } from "./config";
import { db } from "./db";
import { desktopSignIn } from "./desktop-sign-in";
import { emailReset, passwordWasReset, RESET_LIFETIME_S } from "./password-reset";
import { FIRST_OWNER, forgetSetupCode, prepareSetupCode, setupCodeFits } from "./setup-code";

const APP_NAME = "Agentic Ops";
const SESSION_CHECK_MS = 15_000;

export function hasOwner(): boolean {
  return db.prepare('SELECT 1 FROM "user" LIMIT 1').get() !== undefined;
}

async function allowOnlyTheOwner(_user: unknown, context: GenericEndpointContext | null) {
  if (hasOwner()) throw new APIError("FORBIDDEN", { message: "This server already has an owner." });
  if (!setupCodeFits(context?.getCookie(FIRST_OWNER) ?? undefined)) throw new APIError("FORBIDDEN", { message: "Open the setup link to create the owner." });
}

const options = {
  appName: APP_NAME,
  database: db,
  baseURL: config.publicUrl,
  basePath: "/api/auth",
  secret: config.authSecret,
  emailAndPassword: {
    enabled: true,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: RESET_LIFETIME_S,
    sendResetPassword: async ({ user, token }) => emailReset(user.email, token),
    onPasswordReset: async () => passwordWasReset(),
  },
  socialProviders: {
    ...(config.google && { google: config.google }),
    ...(config.github && { github: config.github }),
    ...(config.apple && { apple: config.apple }),
  },
  trustedOrigins: config.apple ? ["https://appleid.apple.com"] : [],
  account: { accountLinking: { enabled: true, trustedProviders: ["google", "github", "apple"] } },
  databaseHooks: { user: { create: { before: allowOnlyTheOwner, after: async () => forgetSetupCode() } } },
  plugins: [
    twoFactor({ issuer: APP_NAME }),
    desktopSignIn(),
    passkey({ rpID: new URL(config.publicUrl).hostname, rpName: APP_NAME, origin: config.publicUrl }),
  ],
} satisfies BetterAuthOptions;

const { runMigrations } = await getMigrations(options);
await runMigrations();
prepareSetupCode(hasOwner());

export const auth = betterAuth(options);

export async function getSessionUser(headers: Headers) {
  const session = await auth.api.getSession({ headers });
  return session?.user ?? null;
}

/** Browsers always send Origin on a socket or a POST, so a missing one is refused too. */
export const sameOrigin = (origin: string | undefined) => origin === config.publicUrl;

/** Lets a request through only from the signed-in owner, and a change only from this app's own pages. */
export const requireOwner: MiddlewareHandler = async (c, next) => {
  if (!(await getSessionUser(c.req.raw.headers))) return c.json({ error: "Sign in first." }, 401);
  if (c.req.method !== "GET" && !sameOrigin(c.req.header("origin"))) return c.json({ error: "Forbidden" }, 403);
  await next();
};

/** Calls back once the session behind these headers has ended. Returns a function that stops checking. */
export function onSignedOut(headers: Headers, callback: () => void): () => void {
  const timer = setInterval(async () => {
    const user = await getSessionUser(headers).catch(() => undefined);
    if (user !== null) return;
    clearInterval(timer);
    callback();
  }, SESSION_CHECK_MS);
  return () => clearInterval(timer);
}
