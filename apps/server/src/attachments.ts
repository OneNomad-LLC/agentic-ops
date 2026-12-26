import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { fileViewOf, fmtBytes, MAX_UPLOAD_MB, type AttachedFile, type Bot, type Message, type OpsEvent, type Upload } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Archive } from "./archive";
import { requireOwner } from "./auth";
import { ToolError } from "./bots/tools/tool";
import { config } from "./config";
import { safeName } from "./files";
import type { Ops } from "./ops";
import type { Computers } from "./sandbox/computers";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = 24 * 60 * 60 * 1000;
const LOOK_BACK = 1000;

type Said = Pick<Extract<Message, { kind: "text" }>, "text" | "files">;

/** A message in words, with where each file that came with it is. */
export function inWords({ text, files }: Said): string {
  if (!files?.length) return text;
  const list = files.map((file) => `- ${file.path ?? file.name} (${fmtBytes(file.sizeBytes)}${file.path ? "" : `, id ${file.id}`})`);
  return `${text}\n\nAttached files:\n${list.join("\n")}`.trim();
}

/** Two pasted screenshots have the same name. */
function freeName(name: string, taken: Set<string>): string {
  const end = extname(name);
  const start = name.slice(0, name.length - end.length);
  let free = name;
  for (let n = 2; taken.has(free.toLowerCase()); n += 1) free = `${start}-${n}${end}`;
  taken.add(free.toLowerCase());
  return free;
}

/**
 * Files that come with a message. The server keeps them with the conversation, so that one can be sent to a bot that is
 * paused or that has no computer. They go to the bot's computer when its next turn starts.
 */
export function createAttachments(ops: Ops, db: Database, computers: Pick<Computers, "run">, archive: Pick<Archive, "read">, dataDir = config.dataDir) {
  /** Uploaded, but not sent yet. */
  const waiting = join(dataDir, "uploads");
  /** Next to what bots show, so both open the same way. */
  const kept = join(dataDir, "shown");
  db.exec("CREATE TABLE IF NOT EXISTS bot_files (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT NOT NULL, file TEXT NOT NULL, path TEXT NOT NULL)");
  const addFile = db.prepare("INSERT INTO bot_files (bot_id, file, path) VALUES (?, ?, ?)");
  const filesFor = db.prepare("SELECT id, file, path FROM bot_files WHERE bot_id = ? ORDER BY id");
  const dropFile = db.prepare("DELETE FROM bot_files WHERE id = ?");
  const dropFiles = db.prepare("DELETE FROM bot_files WHERE bot_id = ?");

  const inside = (folder: string) => (existsSync(folder) ? readdirSync(folder)[0] : undefined);

  async function sweep() {
    for (const name of await readdir(waiting).catch(() => [])) {
      const { mtimeMs } = await stat(join(waiting, name));
      if (Date.now() - mtimeMs > DAY) await rm(join(waiting, name), { recursive: true, force: true });
    }
  }

  const routes = new Hono();
  routes.use(requireOwner);
  /** The body is the file itself, so a large one goes to the disk as it comes in. */
  routes.post("/", bodyLimit({ maxSize: MAX_UPLOAD_MB * 1024 * 1024, onError: (c) => c.json({ error: `Files can be up to ${MAX_UPLOAD_MB} MB.` }, 413) }), async (c) => {
    await sweep().catch((error) => console.error("Could not clear old uploads:", error));
    const id = `f_${randomUUID()}`;
    const name = safeName(c.req.query("name") ?? "");
    const folder = join(waiting, id);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    try {
      const { body } = c.req.raw;
      await pipeline(body ? Readable.fromWeb(body as ReadableStream) : Readable.from([]), createWriteStream(join(folder, name), { mode: 0o600 }));
      return c.json({ id, name, sizeBytes: (await stat(join(folder, name))).size } satisfies Upload);
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    }
  });

  /** Puts files with a bot's conversation and has them brought to its computer. Files sent together stay in one folder. */
  function keep(bot: Bot, sources: { file: string; name: string }[], put: (from: string, to: string) => void): AttachedFile[] {
    const place = randomUUID().slice(0, 6);
    const taken = new Set<string>();
    return sources.map(({ file, name: given }) => {
      const id = `f_${randomUUID()}`;
      const name = freeName(given, taken);
      const folder = join(kept, bot.id, id);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const copy = join(folder, name);
      put(file, copy);
      const path = bot.kind === "director" ? null : `uploads/${place}/${name}`;
      if (path) addFile.run(bot.id, copy, path);
      return { id, name, path, sizeBytes: statSync(copy).size, view: fileViewOf(name) };
    });
  }

  /** Files the owner has just uploaded, to go with a message. One that is gone is left out. */
  function take(bot: Bot, uploads: Pick<Upload, "id">[]): AttachedFile[] {
    const sources = uploads.flatMap(({ id }) => {
      const name = SAFE_ID.test(id) ? inside(join(waiting, id)) : undefined;
      return name ? [{ file: join(waiting, id, name), name }] : [];
    });
    const files = keep(bot, sources, renameSync);
    for (const { file } of sources) rmSync(dirname(file), { recursive: true, force: true });
    return files;
  }

  /** The server's copy of a file that came with a message in this conversation. */
  function find(bot: Bot, wanted: string): AttachedFile & { file: string } {
    const all = archive.read(bot.id, LOOK_BACK).flatMap((message) => (message.kind === "text" ? (message.files ?? []) : []));
    const found = all.find(({ id }) => id === wanted) ?? all.findLast(({ name, path }) => name === wanted || (path !== null && wanted.replace(/^\/workspace\//, "") === path));
    const name = found && inside(join(kept, bot.id, found.id));
    if (!found || !name) throw new ToolError(`There is no attached file ${wanted} in this conversation.${all.length ? ` There is: ${all.slice(-20).map((file) => `${file.name} (${file.id})`).join(", ")}.` : ""}`);
    return { ...found, file: join(kept, bot.id, found.id, name) };
  }

  /** Passes files from one bot's conversation on to another's. */
  const pass = (from: Bot, wanted: string[]) => {
    const sources = wanted.map((file) => find(from, file));
    return (to: Bot) => keep(to, sources, linkSync);
  };

  /** Brings what was sent to a bot to its computer. What could not be brought is tried again next time. */
  async function bring(bot: Bot, signal: AbortSignal) {
    // Git leaves the folder out, so a bot does not commit the owner's files by accident.
    const script = '[ -e uploads/.gitignore ] || { mkdir -p uploads && echo "*" > uploads/.gitignore; }; mkdir -p -- "$(dirname -- "$1")" && cat > "$1"';
    for (const { id, file, path } of filesFor.all(bot.id) as { id: number; file: string; path: string }[]) {
      if (existsSync(file)) {
        const { code, stderr } = await computers.run(bot.id, ["bash", "-c", script, "bring", path], { cwd: "/workspace", input: createReadStream(file), signal });
        if (code !== 0) throw new Error(`Could not bring ${path} to the computer of ${bot.id}: ${stderr}`);
      }
      dropFile.run(id);
    }
  }

  const stop = ops.watch((events: OpsEvent[]) => {
    for (const event of events) {
      if (event.type === "thread_cleared") dropFiles.run(event.threadId);
      if (event.type === "bot_removed" || event.type === "project_removed") for (const id of event.botIds) dropFiles.run(id);
    }
  });

  return { routes, take, find, pass, bring, close: stop };
}
export type Attachments = ReturnType<typeof createAttachments>;
