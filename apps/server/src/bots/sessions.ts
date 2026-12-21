import { existsSync, readdirSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { config } from "../config";

/** Where Claude Code and Codex keep conversations, below the data folder. Codex has one place per account. */
export function conversationFolders(): string[] {
  const others = join(config.dataDir, "codex-accounts");
  const accounts = existsSync(others) ? readdirSync(others) : [];
  return ["claude/projects", "codex/sessions", ...accounts.map((id) => `codex-accounts/${id}/sessions`)].filter((folder) => existsSync(join(config.dataDir, folder)));
}

/** Deletes what Claude Code or Codex saved of a conversation. */
export async function deleteSession(sessionId: string): Promise<void> {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(sessionId)) return;
  for (const folder of conversationFolders()) {
    const root = join(config.dataDir, folder);
    const mine = (await readdir(root, { recursive: true, withFileTypes: true })).filter(({ name }) => name === sessionId || name.endsWith(`${sessionId}.jsonl`));
    for (const entry of mine) await rm(join(entry.parentPath, entry.name), { recursive: true, force: true });
  }
}
