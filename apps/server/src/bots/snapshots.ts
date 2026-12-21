import type { Bot, FileChange } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { nid, nowIso, type Ops } from "../ops";
import type { Computers } from "../sandbox/computers";

const MAX_LISTED = 200;
const MAX_SECONDS = 40;

/**
 * Keeps copies of /workspace in git folders of its own, one for each repo in it and one for what is in none, so that a
 * project's own git never sees them. It runs on the bot's computer, and files that git ignores are left out.
 */
const SCRIPT = `
if [ -z "$OPS_LIMITED" ] && command -v timeout >/dev/null; then OPS_LIMITED=1 exec timeout ${MAX_SECONDS} bash -c "$BASH_EXECUTION_STRING" snapshots "$@"; fi
set -e
store=/home/agent/.snapshots
mkdir -p "$store"
if command -v flock >/dev/null; then exec 9>"$store/lock"; flock 9; fi
mode="$1"; shift
use() {
  root="$1"
  dir="$store/$(printf %s "$root" | cksum | tr ' ' '-')"
  export GIT_DIR="$dir" GIT_WORK_TREE="$root" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
}
case "$mode" in
take)
  repos="$(find /workspace -maxdepth 4 \\( -name node_modules -o -name .venv \\) -prune -o -name .git -print -prune | sed 's|/.git$||')"
  printf '%s\\n' /workspace "$repos" | sort -u | while IFS= read -r root; do
    [ -n "$root" ] || continue
    use "$root"
    if [ ! -f "$dir/HEAD" ]; then
      env -u GIT_DIR -u GIT_WORK_TREE git init -q --bare "$dir"
      git config core.bare false; git config core.autocrlf false; git config gc.auto 0; git config core.safecrlf false
      mkdir -p "$dir/info"; echo '* -text -filter -ident' > "$dir/info/attributes"
    fi
    {
      printf '%s\\n' node_modules/ .venv/ __pycache__/ .next/ .turbo/ .cache/ .DS_Store
      printf '%s\\n' "$repos" | while IFS= read -r inner; do
        case "$inner" in "$root"/*) printf '/%s/\\n' "\${inner#"$root"/}";; esac
      done
      (cd "$root" && find . \\( -name node_modules -o -name .git -o -name .venv \\) -prune -o -type f -size +5000k -print | sed 's|^\\.||; s|[][*?\\\\]|\\\\&|g')
    } > "$dir/info/exclude"
    if [ -z "$(find "$dir/swept" -mtime -1 2>/dev/null)" ]; then touch "$dir/swept"; git gc -q --prune=7.days.ago 2>/dev/null || true; fi
    cd "$root"
    git add -A --ignore-errors . 2>/dev/null || true
    printf '%s\\0%s\\0' "$root" "$(git write-tree)"
  done;;
diff)
  while [ $# -ge 3 ]; do
    use "$1"
    printf '%s\\0' "$1"; git diff-tree -r -z --name-status --no-renames "$2" "$3"; printf '\\0'
    shift 3
  done;;
restore)
  use "$1"; before="$2"; list="$(mktemp)"; cat > "$list"
  export GIT_INDEX_FILE="$dir/restore.$$"
  git read-tree "$before"
  cd "$root"
  while IFS= read -r -d '' path; do
    if git ls-files --error-unmatch -- ":(literal)$path" >/dev/null 2>&1; then printf '%s\\0' "$path"; else rm -f -- "$path"; rmdir -p -- "$(dirname -- "$path")" 2>/dev/null || true; fi
  done < "$list" | git checkout-index -f -z --stdin
  rm -f "$GIT_INDEX_FILE" "$list";;
esac`;

type Trees = Record<string, string>;
interface Changed extends FileChange {
  root: string;
  /** Relative to the root. */
  inRoot: string;
}
interface Saved {
  bot_id: string;
  before_trees: string;
  after_trees: string;
}

export interface Snapshots {
  /** Called before the bot changes files. Only the first call in a turn does anything. */
  before(bot: Bot, signal: AbortSignal): Promise<void>;
  /** Ends the turn: shows the owner which files it changed, if any. */
  finish(botId: string): Promise<void>;
  /** Whose turn a message sums up. */
  ownerOf(messageId: string): string | undefined;
  /** Puts the files of a turn back, but for those that have changed again since. Says what it did. */
  undo(messageId: string): Promise<{ botId: string; undone: string[]; kept: string[] } | null>;
}

export function createSnapshots(ops: Ops, db: Database, computers: Computers): Snapshots {
  db.exec("CREATE TABLE IF NOT EXISTS turn_changes (message_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, before_trees TEXT NOT NULL, after_trees TEXT NOT NULL)");
  const save = db.prepare("INSERT INTO turn_changes (message_id, bot_id, before_trees, after_trees) VALUES (?, ?, ?, ?)");
  const load = db.prepare("SELECT bot_id, before_trees, after_trees FROM turn_changes WHERE message_id = ?");
  const dropFor = db.prepare("DELETE FROM turn_changes WHERE bot_id = ?");
  const started = new Map<string, Promise<Trees | null>>();
  /** Places where it took too long. They are left alone until the server starts again. */
  const tooSlow = new Set<string>();
  const placeOf = (botId: string) => {
    const bot = ops.botById(botId);
    const owner = ops.botById(bot?.parentId) ?? bot;
    return owner?.projectId ?? (owner?.kind === "agent" ? owner.id : "personal");
  };
  ops.watch((events) => {
    for (const event of events) if (event.type === "bot_removed" || event.type === "project_removed") for (const id of event.botIds) dropFor.run(id);
  });

  const script = (botId: string, args: string[], input?: string, signal?: AbortSignal) => computers.run(botId, ["bash", "-c", SCRIPT, "snapshots", ...args], { input, signal });

  async function take(botId: string, signal?: AbortSignal): Promise<Trees | null> {
    if (tooSlow.has(placeOf(botId))) return null;
    const { code, stdout, stderr } = await script(botId, ["take"], undefined, signal);
    if (code !== 0) {
      if (code === 124) tooSlow.add(placeOf(botId));
      else console.error(`Could not take a copy of the files for ${botId}: ${stderr.trim().slice(-300)}`);
      return null;
    }
    const parts = stdout.toString().split("\0");
    const trees: Trees = {};
    for (let i = 0; i + 1 < parts.length; i += 2) trees[parts[i]!] = parts[i + 1]!;
    return trees;
  }

  /** Folders that are only in one of the two, such as a repo that was cloned in between, cannot be compared. */
  async function compare(botId: string, from: Trees, to: Trees): Promise<Changed[]> {
    const args = Object.entries(from).flatMap(([root, tree]) => (to[root] && to[root] !== tree ? [root, tree, to[root]] : []));
    if (args.length === 0) return [];
    const { code, stdout } = await script(botId, ["diff", ...args]);
    if (code !== 0) return [];
    const parts = stdout.toString().split("\0");
    const changed: Changed[] = [];
    const top = Object.keys(from).reduce((a, b) => (a.length <= b.length ? a : b));
    for (let i = 0; i < parts.length && parts[i]; i += 1) {
      const root = parts[i]!;
      for (i += 1; parts[i]; i += 2) {
        const inRoot = parts[i + 1]!;
        const how = parts[i] === "A" ? "added" : parts[i] === "D" ? "deleted" : "changed";
        changed.push({ root, inRoot, how, path: `${root}/${inRoot}`.slice(top.length + 1) });
      }
    }
    return changed;
  }

  return {
    async before(bot, signal) {
      let taking = started.get(bot.id);
      if (!taking) {
        taking = take(bot.id, signal).catch(() => null);
        started.set(bot.id, taking);
      }
      await taking;
    },
    async finish(botId) {
      const before = await started.get(botId);
      started.delete(botId);
      if (!before || !ops.botById(botId)) return;
      const after = await take(botId);
      if (!after) return;
      const files = await compare(botId, before, after);
      if (files.length === 0) return;
      const id = nid("m");
      save.run(id, botId, JSON.stringify(before), JSON.stringify(after));
      ops.post({
        id,
        kind: "event",
        threadId: botId,
        text: `Changed ${files.length === 1 ? "1 file" : `${files.length} files`}`,
        tone: "muted",
        createdAt: nowIso(),
        changes: { files: files.slice(0, MAX_LISTED).map(({ path, how }) => ({ path, how })), undone: false },
      });
    },
    ownerOf: (messageId) => (load.get(messageId) as Saved | undefined)?.bot_id,
    async undo(messageId) {
      const saved = load.get(messageId) as Saved | undefined;
      if (!saved) return null;
      const [before, after] = [JSON.parse(saved.before_trees) as Trees, JSON.parse(saved.after_trees) as Trees];
      const now = await take(saved.bot_id);
      if (!now) throw new Error("The files could not be read.");
      const files = await compare(saved.bot_id, before, after);
      const later = new Set((await compare(saved.bot_id, after, now)).map(({ path }) => path));
      const kept = files.filter(({ path, root }) => later.has(path) || !now[root]);
      const back = files.filter((file) => !kept.includes(file));
      for (const root of new Set(back.map((file) => file.root))) {
        const paths = back.filter((file) => file.root === root).map((file) => file.inRoot);
        const { code, stderr } = await script(saved.bot_id, ["restore", root, before[root]!], `${paths.join("\0")}\0`);
        if (code !== 0) throw new Error(stderr.trim().split("\n").at(-1) || "The files could not be put back.");
      }
      return { botId: saved.bot_id, undone: back.map(({ path }) => path), kept: kept.map(({ path }) => path) };
    },
  };
}
