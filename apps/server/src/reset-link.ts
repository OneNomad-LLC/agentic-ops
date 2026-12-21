import { auth } from "./auth";
import { db } from "./db";
import { RESET_LIFETIME_S, resetLink } from "./password-reset";
import { randomBytes } from "node:crypto";

/** Prints a link to choose a new password. Whoever can run this already has the whole server. */
const owner = db.prepare('SELECT id, email FROM "user" LIMIT 1').get() as { id: string; email: string } | undefined;
if (!owner) {
  console.error("This server has no owner yet.");
  process.exit(1);
}
const token = randomBytes(24).toString("base64url");
const { internalAdapter } = await auth.$context;
await internalAdapter.createVerificationValue({ identifier: `reset-password:${token}`, value: owner.id, expiresAt: new Date(Date.now() + RESET_LIFETIME_S * 1000) });
console.log(`Choose a new password for ${owner.email} here. The link works once, for an hour, so keep it to yourself:\n${resetLink(token)}`);
db.close();
process.exit(0);
