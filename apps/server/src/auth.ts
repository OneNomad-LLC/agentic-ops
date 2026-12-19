import { passkey } from "@better-auth/passkey";
import { APIError } from "better-auth/api";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { twoFactor } from "better-auth/plugins";
import { config } from "./config";
import { db } from "./db";

const APP_NAME = "Agentic Ops";

export function hasOwner(): boolean {
  return db.prepare('SELECT 1 FROM "user" LIMIT 1').get() !== undefined;
}

async function allowOnlyOneUser() {
  if (hasOwner()) throw new APIError("FORBIDDEN", { message: "This server already has an owner." });
}

const options = {
  appName: APP_NAME,
  database: db,
  baseURL: config.publicUrl,
  basePath: "/api/auth",
  secret: config.authSecret,
  emailAndPassword: { enabled: true },
  socialProviders: {
    ...(config.google && { google: config.google }),
    ...(config.github && { github: config.github }),
    ...(config.apple && { apple: config.apple }),
  },
  trustedOrigins: config.apple ? ["https://appleid.apple.com"] : [],
  account: { accountLinking: { enabled: true, trustedProviders: ["google", "github", "apple"] } },
  databaseHooks: { user: { create: { before: allowOnlyOneUser } } },
  plugins: [
    twoFactor({ issuer: APP_NAME }),
    passkey({ rpID: new URL(config.publicUrl).hostname, rpName: APP_NAME, origin: config.publicUrl }),
  ],
} satisfies BetterAuthOptions;

const { runMigrations } = await getMigrations(options);
await runMigrations();

export const auth = betterAuth(options);

export async function getSessionUser(headers: Headers) {
  const session = await auth.api.getSession({ headers });
  return session?.user ?? null;
}
