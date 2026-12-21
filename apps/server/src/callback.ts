import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

/** What came after the ? when the owner was sent back from the approval page. */
export const returnedSchema = z.object({ query: z.string().regex(/^[\x21-\x7e]{1,6000}$/) });

/**
 * Claude Code and Codex wait on a port of the machine they run on for the approval to come back. When the owner's
 * browser is on another machine, the desktop app catches it there and it is handed on here.
 */
export async function handOn(link: string, query: string): Promise<boolean> {
  const back = new URL(new URL(link).searchParams.get("redirect_uri") ?? "");
  if (back.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(back.hostname)) return false;
  back.search = query;
  const reply = await fetch(back, { redirect: "manual", signal: AbortSignal.timeout(30_000) }).catch(() => null);
  return reply !== null && reply.status < 400;
}

/** A stand-in for a browser that only notes the page it was asked to open, because the owner's is somewhere else. */
export function createNotedBrowser() {
  const folder = mkdtempSync(join(tmpdir(), "agentic-ops-browser-"));
  const command = join(folder, "open");
  const note = join(folder, "link");
  writeFileSync(command, `#!/bin/sh\nprintf '%s' "$1" > "$0.part" && mv "$0.part" '${note}'\n`);
  chmodSync(command, 0o700);
  return {
    command,
    async link(ms: number): Promise<string | null> {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50))) if (existsSync(note)) return readFileSync(note, "utf8");
      return null;
    },
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}
