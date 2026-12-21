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
  others: string;
}
/** Files that changed during a turn but are not, or not only, the work of its bot. */
interface Others {
  theirs?: string[];
  shared?: string[];
}
/** The files at one moment, and who was changing any since the moment before. */
interface Write {
  path: string;
  by: string;
}
interface Moment {
  trees: Trees | null;
  by: Set<string>;
  wrote: Write[];
}
/** One computer. Several bots of a project can be at work on it at the same time. */
interface Place {
  moments: Moment[];
  /** Turns that have changed files, with the moment before they did. */
  turns: Map<string, Promise<Moment>>;
  /** Bots in the middle of a call, with how many. */
  calls: Map<string, number>;
  /** Who has been in a call since the last moment. */
  since: Set<string>;
  /** Files written by name since the last moment, so there is no doubt by whom. */
  wrote: Write[];
  writing: Set<Write>;
  last: Promise<unknown>;
}

export interface Snapshots {
  /** Wraps whatever may change files. `path` is the one file it writes, if it is that kind of call. */
  during<T>(bot: Bot, signal: AbortSignal, work: () => Promise<T>, path?: string): Promise<T>;
  /** Ends the turn: shows the owner which files it changed, if any. */
  finish(botId: string): Promise<void>;
  /** Whose turn a message sums up. */
  ownerOf(messageId: string): string | undefined;
  /** Puts the files of a turn back, but for those that others have changed too. Says what it did. */
  undo(messageId: string): Promise<{ botId: string; undone: string[]; kept: string[] } | null>;
}

export function createSnapshots(ops: Ops, db: Database, computers: Computers): Snapshots {
  db.exec("CREATE TABLE IF NOT EXISTS turn_changes (message_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, before_trees TEXT NOT NULL, after_trees TEXT NOT NULL, others TEXT NOT NULL DEFAULT '{}')");
  if (!(db.pragma("table_info(turn_changes)") as { name: string }[]).some(({ name }) => name === "others")) db.exec("ALTER TABLE turn_changes ADD COLUMN others TEXT NOT NULL DEFAULT '{}'");
  const save = db.prepare("INSERT INTO turn_changes (message_id, bot_id, before_trees, after_trees, others) VALUES (?, ?, ?, ?, ?)");
  const load = db.prepare("SELECT bot_id, before_trees, after_trees, others FROM turn_changes WHERE message_id = ?");
  const dropFor = db.prepare("DELETE FROM turn_changes WHERE bot_id = ?");
  const places = new Map<string, Place>();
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

  /** What changed in each step. Folders that are only in one of the two, such as a repo that was cloned in between, cannot be compared. */
  async function compare(botId: string, steps: [Trees, Trees][]): Promise<Changed[][]> {
    const asked = steps.flatMap(([from, to], step) => Object.entries(from).flatMap(([root, tree]) => (to[root] && to[root] !== tree ? [{ step, args: [root, tree, to[root]] }] : [])));
    const changed: Changed[][] = steps.map(() => []);
    if (asked.length === 0) return changed;
    const { code, stdout } = await script(botId, ["diff", ...asked.flatMap(({ args }) => args)]);
    if (code !== 0) return changed;
    const parts = stdout.toString().split("\0");
    const top = asked.map(({ step }) => Object.keys(steps[step]![0])).flat().reduce((a, b) => (a.length <= b.length ? a : b));
    let i = 0;
    for (const { step } of asked) {
      const root = parts[i]!;
      for (i += 1; parts[i]; i += 2) {
        const inRoot = parts[i + 1]!;
        const how = parts[i] === "A" ? "added" : parts[i] === "D" ? "deleted" : "changed";
        changed[step]!.push({ root, inRoot, how, path: `${root}/${inRoot}`.slice(top.length + 1) });
      }
      i += 1;
    }
    return changed;
  }

  function placeFor(botId: string): Place {
    const key = placeOf(botId);
    const place = places.get(key) ?? { moments: [], turns: new Map(), calls: new Map(), since: new Set(), wrote: [], writing: new Set(), last: Promise.resolve() };
    places.set(key, place);
    return place;
  }

  /** One at a time in a place, so that each covers exactly what happened since the one before. */
  function moment(place: Place, botId: string, signal?: AbortSignal): Promise<Moment> {
    const taking = place.last.then(async () => {
      const { since: by, wrote } = place;
      place.since = new Set(place.calls.keys());
      place.wrote = [...place.writing];
      const next = { trees: await take(botId, signal).catch(() => null), by, wrote };
      place.moments.push(next);
      return next;
    });
    place.last = taking;
    return taking;
  }

  /** Which of the files that changed during a turn the bot changed itself, and which of those another did too. */
  async function credit(botId: string, place: Place, start: Moment, net: Changed[]): Promise<{ mine: Changed[]; others: Others }> {
    const moments = place.moments.slice(place.moments.indexOf(start));
    if (moments.slice(1).every(({ by }) => [...by].every((id) => id === botId))) return { mine: net, others: {} };
    const steps = moments.slice(1).flatMap(({ trees, by, wrote }, i) => (trees && moments[i]!.trees && by.size ? [{ by, wrote, pair: [moments[i]!.trees, trees] as [Trees, Trees] }] : []));
    const changed = await compare(botId, steps.map(({ pair }) => pair));
    const credited = new Map<string, Set<string>>();
    steps.forEach(({ by, wrote }, i) => {
      for (const { path } of changed[i]!) {
        const writers = wrote.flatMap((write) => (write.path === `/workspace/${path}` ? [write.by] : []));
        const all = credited.get(path) ?? new Set();
        for (const id of writers.length ? writers : by) all.add(id);
        credited.set(path, all);
      }
    });
    const mine = net.filter(({ path }) => credited.get(path)?.has(botId));
    const paths = (files: Changed[]) => files.map(({ path }) => path);
    return { mine, others: { theirs: paths(net.filter((file) => !mine.includes(file))), shared: paths(mine.filter(({ path }) => credited.get(path)!.size > 1)) } };
  }

  return {
    async during(bot, signal, work, path) {
      const place = placeFor(bot.id);
      if (!place.turns.has(bot.id)) place.turns.set(bot.id, moment(place, bot.id, signal));
      await place.turns.get(bot.id);
      const write = path ? { path, by: bot.id } : null;
      if (write) {
        place.writing.add(write);
        place.wrote.push(write);
      }
      place.calls.set(bot.id, (place.calls.get(bot.id) ?? 0) + 1);
      place.since.add(bot.id);
      try {
        return await work();
      } finally {
        const left = place.calls.get(bot.id)! - 1;
        if (left) place.calls.set(bot.id, left);
        else place.calls.delete(bot.id);
        if (write) place.writing.delete(write);
        // Alone, the whole turn is one step. With others about, each call is.
        if (place.turns.size > 1) await moment(place, bot.id);
      }
    },
    async finish(botId) {
      const place = placeFor(botId);
      const start = await place.turns.get(botId);
      if (!start) return;
      const end = await moment(place, botId);
      const [net] = start.trees && end.trees ? await compare(botId, [[start.trees, end.trees]]) : [[]];
      const { mine: files, others } = net!.length ? await credit(botId, place, start, net!) : { mine: [], others: {} };
      place.turns.delete(botId);
      if (place.turns.size === 0) places.delete(placeOf(botId));
      if (files.length === 0 || !ops.botById(botId)) return;
      const id = nid("m");
      save.run(id, botId, JSON.stringify(start.trees), JSON.stringify(end.trees), JSON.stringify(others));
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
      const { theirs = [], shared = [] } = JSON.parse(saved.others) as Others;
      const [net, since] = await compare(saved.bot_id, [[before, after], [after, now]]);
      const files = net!.filter(({ path }) => !theirs.includes(path));
      const touched = new Set([...shared, ...since!.map(({ path }) => path)]);
      const kept = files.filter(({ path, root }) => touched.has(path) || !now[root]);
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
