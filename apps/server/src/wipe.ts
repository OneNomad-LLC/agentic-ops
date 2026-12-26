import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "./data-dir";

const NAME = "reset-request";
const file = join(dataDir, NAME);

/** Leaves word that everything has to go. It goes on the next start, before anything has opened a file. */
export function askForWipe(setupCode: string) {
  writeFileSync(`${file}.new`, setupCode, { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

function remove(path: string) {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // A folder that a bot made read-only keeps what is in it.
    execFileSync("chmod", ["-R", "u+rwX", path], { stdio: "ignore" });
    rmSync(path, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** The request is dropped last, so a wipe that is cut short starts again. */
function wipe(): boolean {
  if (!existsSync(file)) return false;
  const setupCode = readFileSync(file, "utf8");
  for (const name of readdirSync(dataDir)) {
    if (name === NAME) continue;
    try {
      remove(join(dataDir, name));
    } catch (error) {
      console.error(`The reset could not delete ${join(dataDir, name)}:`, error);
    }
  }
  writeFileSync(join(dataDir, "setup-code"), setupCode, { mode: 0o600 });
  rmSync(file);
  console.log("Everything was reset.");
  return true;
}

/** Whether this start is the first after a reset. Has to be imported before anything that reads or writes the folder. */
export const wasReset = wipe();
