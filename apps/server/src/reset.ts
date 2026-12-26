import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { relative } from "node:path";
import { RESET_WORD } from "@agentic-ops/shared";
import { Hono } from "hono";
import { requireOwner } from "./auth";
import { config } from "./config";
import { rememberSetupCode } from "./setup";
import { askForWipe } from "./wipe";

interface Parts {
  updating(): boolean;
  /** Where backups go, when that is a folder on this server. */
  backupFolder(): string | null;
  /** Stops all work and ends what reaches outside this server: logins at services, and folders on the owner's computers. */
  letGo(): Promise<void>;
  /** Ends the server. The installer's service starts it again. */
  restart(): void;
}

const installed = config.updateDir !== null;
const isInside = (folder: string) => !relative(config.dataDir, folder).startsWith("..");

/** The master reset: back to how the app was when it was installed. */
export function createResetRoutes({ updating, backupFolder, letGo, restart }: Parts) {
  const routes = new Hono();
  let begun = false;
  routes.use(requireOwner);
  routes.post("/", async (c) => {
    const { confirm } = (await c.req.json().catch(() => ({}))) as { confirm?: unknown };
    const refuse = (error: string) => c.json({ error }, 422);
    if (confirm !== RESET_WORD) return refuse(`Type ${RESET_WORD} to confirm.`);
    if (begun) return refuse("The reset is already under way.");
    if (updating()) return refuse("An update is being installed. Try again when it is done.");
    if (!installed && config.dataDir === homedir()) return refuse("This copy keeps its data in your home folder, so a reset would delete that.");
    const folder = backupFolder();
    if (folder && isInside(folder)) return refuse(`Your backups are in ${folder}, which a reset deletes. Move them and turn backups off first.`);
    begun = true;
    const setupCode = randomBytes(24).toString("hex");
    askForWipe(setupCode);
    await letGo().catch((error) => console.error("The reset could not let go of everything:", error));
    // The one who resets is the one who may create the new account.
    rememberSetupCode(c, setupCode);
    setTimeout(restart, 500);
    return c.json({ restarts: installed });
  });
  return routes;
}
