import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";

/** The cookie that carries the setup code. */
export const FIRST_OWNER = "first-owner";

const file = join(config.dataDir, "setup-code");
const onThisMachine = ["localhost", "127.0.0.1"].includes(new URL(config.publicUrl).hostname);

/**
 * A server on a public address could be claimed by whoever finds it first, so its owner is created through a link that
 * only someone with access to the server can read.
 */
export function prepareSetupCode(hasOwner: boolean) {
  if (hasOwner || onThisMachine) return rmSync(file, { force: true });
  if (!existsSync(file)) writeFileSync(file, randomBytes(24).toString("hex"), { mode: 0o600 });
  console.log("This server has no owner yet. Its setup link is printed by: agentic-ops setup-link");
}

export function setupCodeFits(given: string | undefined): boolean {
  if (onThisMachine) return true;
  if (!given || !existsSync(file)) return false;
  const [a, b] = [Buffer.from(given), Buffer.from(readFileSync(file, "utf8").trim())];
  return a.length === b.length && timingSafeEqual(a, b);
}

export const forgetSetupCode = () => rmSync(file, { force: true });
