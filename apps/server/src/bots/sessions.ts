import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { config } from "../config";

/** Deletes what Claude Code or Codex saved of a conversation. */
export async function deleteSession(sessionId: string): Promise<void> {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(sessionId)) return;
  for (const folder of ["claude/projects", "codex/sessions"]) {
    const root = join(config.dataDir, folder);
    if (!existsSync(root)) continue;
    const mine = (await readdir(root, { recursive: true, withFileTypes: true })).filter(({ name }) => name === sessionId || name.endsWith(`${sessionId}.jsonl`));
    for (const entry of mine) await rm(join(entry.parentPath, entry.name), { recursive: true, force: true });
  }
}
