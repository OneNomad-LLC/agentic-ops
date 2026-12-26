import type { Database } from "better-sqlite3";
import type { SubchatPart } from "./tools/work";

/** Reports wait until every sub-chat has finished. Notes wait for whatever comes next. A message starts a turn as soon as the bot is free. */
export type MailKind = "message" | "report" | "note";

interface Mail {
  id: number;
  kind: MailKind;
  text: string;
}

export interface QueuedPart extends SubchatPart {
  itemId: string;
  chatId: string;
}

/** What bots still have to do, kept in the database so a pause or a restart loses nothing. */
export function openQueue(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bot_mail (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_turns (bot_id TEXT PRIMARY KEY, prompt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_sessions (bot_id TEXT PRIMARY KEY, session_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_handovers (bot_id TEXT PRIMARY KEY, reason TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_relays (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id TEXT NOT NULL, to_id TEXT NOT NULL, taken INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS queued_subchats (item_id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, part TEXT NOT NULL);
  `);
  const addMail = db.prepare("INSERT INTO bot_mail (bot_id, kind, text) VALUES (?, ?, ?)");
  const mailFor = db.prepare("SELECT id, kind, text FROM bot_mail WHERE bot_id = ? ORDER BY id");
  const dropMail = db.prepare("DELETE FROM bot_mail WHERE bot_id = ?");
  const turnFor = db.prepare("SELECT prompt FROM bot_turns WHERE bot_id = ?");
  const saveTurn = db.prepare("INSERT OR REPLACE INTO bot_turns (bot_id, prompt) VALUES (?, ?)");
  const dropTurn = db.prepare("DELETE FROM bot_turns WHERE bot_id = ?");
  const waiting = db.prepare(
    "SELECT bot_id, 0 AS place FROM bot_turns UNION ALL SELECT bot_id, MIN(id) AS place FROM bot_mail GROUP BY bot_id ORDER BY place",
  );
  const sessionFor = db.prepare("SELECT session_id FROM bot_sessions WHERE bot_id = ?");
  const saveSession = db.prepare("INSERT OR REPLACE INTO bot_sessions (bot_id, session_id) VALUES (?, ?)");
  const dropSession = db.prepare("DELETE FROM bot_sessions WHERE bot_id = ?");
  const handoverFor = db.prepare("SELECT reason FROM bot_handovers WHERE bot_id = ?");
  const saveHandover = db.prepare("INSERT OR REPLACE INTO bot_handovers (bot_id, reason) VALUES (?, ?)");
  const dropHandover = db.prepare("DELETE FROM bot_handovers WHERE bot_id = ?");
  const addPart = db.prepare("INSERT INTO queued_subchats (item_id, chat_id, part) VALUES (?, ?, ?)");
  const allParts = db.prepare("SELECT item_id, chat_id, part FROM queued_subchats ORDER BY rowid");
  const dropPart = db.prepare("DELETE FROM queued_subchats WHERE item_id = ?");
  const dropParts = db.prepare("DELETE FROM queued_subchats WHERE chat_id = ?");

  const addRelay = db.prepare("INSERT INTO bot_relays (from_id, to_id) VALUES (?, ?)");
  const takeRelays = db.prepare("UPDATE bot_relays SET taken = 1 WHERE to_id = ?");
  const answered = db.prepare("DELETE FROM bot_relays WHERE to_id = ? AND taken = 1 RETURNING from_id");
  const dropAsks = db.prepare("DELETE FROM bot_relays WHERE to_id = ? RETURNING from_id");
  const openRelay = db.prepare("SELECT to_id FROM bot_relays WHERE from_id = ? LIMIT 1");
  const dropRelays = db.prepare("DELETE FROM bot_relays WHERE from_id = ?");

  return {
    addMail: (botId: string, kind: MailKind, text: string) => void addMail.run(botId, kind, text),
    mail: (botId: string) => mailFor.all(botId) as Mail[],
    /** Bots with something to do, longest wait first. */
    waiting: () => [...new Set((waiting.all() as { bot_id: string }[]).map((row) => row.bot_id))],
    /** The prompt of a turn that was cut off. */
    unfinished: (botId: string) => (turnFor.get(botId) as { prompt: string } | undefined)?.prompt,
    beginTurn: db.transaction((botId: string, prompt: string) => {
      saveTurn.run(botId, prompt);
      dropMail.run(botId);
      dropHandover.run(botId);
      takeRelays.run(botId);
    }),
    endTurn: (botId: string) => void dropTurn.run(botId),
    session: (botId: string) => (sessionFor.get(botId) as { session_id: string } | undefined)?.session_id,
    saveSession: (botId: string, sessionId: string) => void saveSession.run(botId, sessionId),
    dropSession: (botId: string) => void dropSession.run(botId),
    handover: (botId: string) => (handoverFor.get(botId) as { reason: string } | undefined)?.reason,
    saveHandover: (botId: string, reason: string) => void saveHandover.run(botId, reason),
    dropHandover: (botId: string) => void dropHandover.run(botId),
    addPart: ({ itemId, chatId, ...part }: QueuedPart) => void addPart.run(itemId, chatId, JSON.stringify(part)),
    parts: () =>
      (allParts.all() as { item_id: string; chat_id: string; part: string }[]).map(
        (row): QueuedPart => ({ itemId: row.item_id, chatId: row.chat_id, ...(JSON.parse(row.part) as SubchatPart) }),
      ),
    dropPart: (itemId: string) => void dropPart.run(itemId),
    /** Forgets everything the bot had to do. Its conversation stays. */
    clear: db.transaction((botId: string) => {
      dropMail.run(botId);
      dropTurn.run(botId);
      dropHandover.run(botId);
      dropParts.run(botId);
      dropRelays.run(botId);
    }),
    addRelay: (fromId: string, toId: string) => void addRelay.run(fromId, toId),
    /** Who asked for what the bot has just finished. Clears them. */
    askersOf: (botId: string) => [...new Set((answered.all(botId) as { from_id: string }[]).map((row) => row.from_id))],
    /** Everyone who asked it for something, answered or not. Clears them. */
    dropAsks: (botId: string) => [...new Set((dropAsks.all(botId) as { from_id: string }[]).map((row) => row.from_id))],
    /** Who the bot is waiting to hear back from, if anyone. */
    asked: (botId: string) => (openRelay.get(botId) as { to_id: string } | undefined)?.to_id,
  };
}
