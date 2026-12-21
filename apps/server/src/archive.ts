import { ACTIVITY, DIRECTOR_LOG, type Message, type OpsEvent } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { requireOwner } from "./auth";
import type { Ops } from "./ops";

/** How much of each list stays in the snapshot, which every browser gets whole and which is saved again and again. */
const KEEP = { busy: 200, quiet: 20, finished: 0, records: 500 };
const QUIET_MS = 7 * 24 * 3_600_000;
const MAX_PAGE = 5000;
const MAX_HITS = 100;

/** Older messages and records, out of the snapshot but still there to read and search. */
export function createArchive(db: Database, ops: Ops) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS old_entries (id TEXT PRIMARY KEY, list TEXT NOT NULL, n INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS old_entries_list ON old_entries (list, n);
  `);
  const add = db.prepare("INSERT OR REPLACE INTO old_entries (id, list, n, body) VALUES (?, ?, ?, ?)");
  const last = db.prepare("SELECT body FROM (SELECT n, body FROM old_entries WHERE list = ? ORDER BY n DESC LIMIT ?) ORDER BY n");
  const drop = db.prepare("DELETE FROM old_entries WHERE list = ?");
  const find = db.prepare(
    `SELECT body FROM old_entries WHERE list NOT IN ('${ACTIVITY}', '${DIRECTOR_LOG}') AND json_extract(body, '$.kind') = 'text' AND json_extract(body, '$.text') LIKE ? ESCAPE '\\' ORDER BY rowid DESC LIMIT ${MAX_HITS}`,
  );

  const latest = <T>(list: string, count: number) => (last.all(list, count) as { body: string }[]).map((row) => JSON.parse(row.body) as T);

  /** Moves entries, oldest first, out of the snapshot. They are saved first, so a crash in between loses nothing. */
  function move(list: string, entries: { id: string }[]) {
    const upTo = entries.at(-1);
    if (!upTo) return;
    const before = ops.snap().earlier[list] ?? 0;
    db.transaction(() => entries.forEach((entry, i) => add.run(entry.id, list, before + i, JSON.stringify(entry))))();
    ops.emit({ type: "trimmed", list, upTo: upTo.id, count: entries.length });
  }

  function sweep(now: Date) {
    const { threads, bots, cards, activity, directorLog } = ops.snap();
    const byThread = new Map<string, Message[]>();
    for (const message of threads) {
      const known = byThread.get(message.threadId);
      if (known) known.push(message);
      else byThread.set(message.threadId, [message]);
    }
    const open = new Set(cards.filter((card) => card.status === "pending").map((card) => card.id));
    const unsettled = (message: Message) =>
      (message.kind === "text" && message.streaming) || (message.kind === "tool" && message.call.status === "running") || (message.kind === "card" && open.has(message.cardId));
    for (const bot of bots) {
      const messages = byThread.get(bot.id) ?? [];
      const quiet = bot.archivedAt || now.getTime() - new Date(bot.lastActivityAt).getTime() > QUIET_MS;
      const keep = bot.kind === "subchat" && bot.archivedAt ? KEEP.finished : quiet ? KEEP.quiet : KEEP.busy;
      // Half as many again may gather first, so a busy chat is not trimmed at every message.
      if (messages.length <= keep * 1.5) continue;
      const old = messages.slice(0, messages.length - keep);
      const stop = old.findIndex(unsettled);
      move(bot.id, stop === -1 ? old : old.slice(0, stop));
    }
    for (const [list, entries] of [[ACTIVITY, activity], [DIRECTOR_LOG, directorLog]] as const) {
      if (entries.length > KEEP.records * 1.5) move(list, entries.slice(KEEP.records).reverse());
    }
  }

  const routes = new Hono();
  routes.use(requireOwner);
  routes.get("/search", (c) => {
    const words = (c.req.query("q") ?? "").trim().slice(0, 200);
    if (words.length < 2) return c.json({ messages: [] });
    const rows = find.all(`%${words.replace(/[\\%_]/g, "\\$&")}%`) as { body: string }[];
    return c.json({ messages: rows.map((row) => JSON.parse(row.body) as Message) });
  });
  /** The last entries that are no longer in the snapshot, oldest first. */
  routes.get("/:list", (c) => {
    const count = Math.min(MAX_PAGE, Math.max(1, Math.floor(Number(c.req.query("last"))) || 200));
    return c.json({ entries: latest<unknown>(c.req.param("list"), count) });
  });

  // What the snapshot forgets for good is gone from here too.
  const stop = ops.watch((events: OpsEvent[]) => {
    for (const event of events) {
      if (event.type === "thread_cleared") drop.run(event.threadId);
      if (event.type === "bot_removed") for (const id of event.botIds) drop.run(id);
      if (event.type === "project_removed") for (const id of event.botIds) drop.run(id);
    }
  });

  type Said = Extract<Message, { kind: "text" }>;

  return {
    sweep,
    routes,
    /** Messages in these conversations with any of the words, those with the most of them first and then the newest. */
    find(threadIds: string[], words: string[], count: number): Said[] {
      if (words.length === 0) return [];
      const wanted = new Set(threadIds);
      const old = db
        .prepare(`SELECT body FROM old_entries WHERE list IN (SELECT value FROM json_each(?)) AND json_extract(body, '$.kind') = 'text' AND (${words.map(() => "json_extract(body, '$.text') LIKE ? ESCAPE '\\'").join(" OR ")}) ORDER BY rowid DESC LIMIT 1000`)
        .all(JSON.stringify(threadIds), ...words.map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`)) as { body: string }[];
      const all = [...old.map((row) => JSON.parse(row.body) as Said), ...ops.snap().threads.filter((message): message is Said => message.kind === "text" && wanted.has(message.threadId))];
      const scored = all.map((message) => ({ message, score: words.filter((word) => message.text.toLowerCase().includes(word)).length }));
      return scored
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score || b.message.createdAt.localeCompare(a.message.createdAt))
        .slice(0, count)
        .map(({ message }) => message);
    },
    /** The end of a conversation, wherever it is kept. */
    read(threadId: string, count: number): Message[] {
      const here = ops.snap().threads.filter((message) => message.threadId === threadId).slice(-count);
      return here.length < count && ops.snap().earlier[threadId] ? [...latest<Message>(threadId, count - here.length), ...here] : here;
    },
    close: stop,
  };
}
export type Archive = ReturnType<typeof createArchive>;
