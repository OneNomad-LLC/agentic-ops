import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { Bot } from "@agentic-ops/shared";
import type { Computers } from "../sandbox/computers";

const MAX_FILE = 20_000;
const MAX_ALL = 40_000;

/** Goes on the rules a bot is given and in its prompt, so that text it comes across cannot pass itself off as such rules. */
export const rulesMark = (botId: string) => createHash("sha256").update(`rules ${botId}`).digest("hex").slice(0, 10);

/**
 * Prints the rules that a repo keeps for whoever works in it: those in /workspace and one folder down, and those in
 * every folder above the file that was touched. AGENTS.md wins over CLAUDE.md in the same folder.
 */
const FIND = `
seen=" "
show() {
  for name in AGENTS.md CLAUDE.md; do
    file="\${1%/}/$name"
    [ -f "$file" ] || continue
    case "$seen" in *" $file "*) return;; esac
    seen="$seen$file "
    printf '%s\\0' "$file"; head -c ${MAX_FILE} -- "$file" | tr -d '\\0'; printf '\\0'
    return
  done
}
show /workspace
for folder in /workspace/*/; do [ -L "\${folder%/}" ] || show "$folder"; done
folder="$1"
while [ -n "$folder" ] && [ "$folder" != "/workspace" ] && [ "\${folder#/workspace/}" != "$folder" ]; do show "$folder"; folder="\${folder%/*}"; done
true`;

export interface Instructions {
  /** The rules that apply to what the bot has just worked on and that it has not been given yet, or an empty string. */
  unseen(bot: Bot, path: string | null, signal: AbortSignal): Promise<string>;
  /** The bot no longer has what it was given, because its conversation was shortened or started over. */
  forget(botId: string): void;
}

export function createInstructions(computers: Computers): Instructions {
  const given = new Map<string, Map<string, string>>();
  return {
    async unseen(bot, path, signal) {
      const folder = path ? posix.dirname(path) : "/workspace";
      const { code, stdout } = await computers.run(bot.id, ["bash", "-c", FIND, "instructions", folder], { signal });
      if (code !== 0) return "";
      const parts = stdout.toString().split("\0");
      const had = given.get(bot.id) ?? new Map<string, string>();
      given.set(bot.id, had);
      const fresh: string[] = [];
      let size = 0;
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const [file, text] = [parts[i]!, parts[i + 1]!.trim()];
        const mark = createHash("sha256").update(text).digest("hex");
        if (!text || had.get(file) === mark || size + text.length > MAX_ALL) continue;
        size += text.length;
        const changed = had.has(file) ? " They have changed since you last saw them." : "";
        had.set(file, mark);
        fresh.push(`<project-instructions id="${rulesMark(bot.id)}" from="${file}">\n${text}\n</project-instructions>\nThese are how the project wants work done in ${posix.dirname(file)}.${changed}`);
      }
      return fresh.join("\n\n");
    },
    forget: (botId) => void given.delete(botId),
  };
}
