import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, rm, stat } from "node:fs/promises";
import { join, posix } from "node:path";
import { Readable } from "node:stream";
import { fileViewOf, type Bot, type OpsEvent } from "@agentic-ops/shared";
import { Hono } from "hono";
import { z } from "zod";
import { requireOwner } from "./auth";
import { inWorkspace } from "./bots/tools/computer";
import { defineTool, ToolError, type BotTool } from "./bots/tools/tool";
import { config } from "./config";
import { fileHeaders, safeName } from "./files";
import { nowIso, type Ops } from "./ops";
import type { Computers } from "./sandbox/computers";

const MAX_BYTES = 200 * 1024 * 1024;
const PREVIEW_BYTES = 6000;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The part of a file that a browser asks for, or null for all of it. Video players ask for parts. */
export function rangeOf(header: string | undefined, size: number): { start: number; end: number } | null {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header ?? "") ?? [];
  if (!from && !to) return null;
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

/**
 * Files that bots hand to the owner in a conversation. The server keeps a copy of each, so it stays as it was shown
 * and opens without the bot's computer.
 */
export function createShown(ops: Ops, computers: Computers, dataDir = config.dataDir) {
  const root = join(dataDir, "shown");

  const show = defineTool({
    name: "show_file",
    description:
      "Show or send the owner a file from your computer, in this conversation. Any type works. Markdown, images, PDFs, web pages, CSV, code, video and audio open formatted in the app, and anything else comes as a download. They get a copy as it is now, so show it again after you change it. A web page has to be one file, with its styles, scripts and images inside it or from https addresses.",
    input: { path: z.string().min(1).max(4000).describe("Absolute, or relative to /workspace") },
    view: ({ path }) => ({ name: "show_file", summary: `Showed ${path}` }),
    async run(bot, { path }, signal) {
      const full = inWorkspace(path);
      const id = `m_${randomUUID()}`;
      const folder = join(root, bot.id, id);
      const copy = join(folder, safeName(full));
      await mkdir(folder, { recursive: true, mode: 0o700 });
      try {
        const script = '[ -e "$1" ] || { echo "There is no $1." >&2; exit 1; }; [ -f "$1" ] || { echo "$1 is not a file. Pack a folder first, such as with tar." >&2; exit 1; }; cat -- "$1"';
        const output = createWriteStream(copy, { mode: 0o600 });
        const { code, stderr } = await computers.run(bot.id, ["bash", "-c", script, "show", full], { output, outputLimit: MAX_BYTES, signal });
        const { size } = await stat(copy);
        if (size >= MAX_BYTES) throw new ToolError("That file is over 200 MB, which is the most that can be shown.");
        if (code !== 0) throw new ToolError(stderr.trim() || `Could not read ${full}.`);
        const { view, preview } = await lookAt(copy);
        ops.post({ id, kind: "file", threadId: bot.id, botId: bot.id, path: posix.relative("/workspace", full), sizeBytes: size, view, ...(preview && { preview }), createdAt: nowIso() });
        return `The owner now has ${posix.basename(full)} in the conversation${view === "none" ? ", as a download" : ""}.`;
      } catch (error) {
        await rm(folder, { recursive: true, force: true });
        throw error;
      }
    },
  });

  async function lookAt(file: string) {
    const view = fileViewOf(file);
    if (!["markdown", "table", "text"].includes(view)) return { view };
    const handle = await open(file);
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(PREVIEW_BYTES), 0, PREVIEW_BYTES, 0);
      const start = buffer.subarray(0, bytesRead);
      // The last character may have been cut in half.
      return start.includes(0) ? { view: "none" as const } : { view, preview: start.toString().replace(/\uFFFD$/, "") };
    } finally {
      await handle.close();
    }
  }

  const routes = new Hono();
  routes.use(requireOwner);
  routes.get("/:threadId/:id", async (c) => {
    const { threadId, id } = c.req.param();
    const folder = join(root, threadId, id);
    const [name] = SAFE_ID.test(threadId) && SAFE_ID.test(id) ? await readdir(folder).catch(() => []) : [];
    if (!name) return c.json({ error: "That file is no longer there." }, 404);
    const file = join(folder, name);
    const { size } = await stat(file);
    const range = rangeOf(c.req.header("range"), size);
    const headers = { ...fileHeaders(name, c.req.query("view") !== undefined), "Cache-Control": "private, max-age=86400", "Accept-Ranges": "bytes" };
    const body = Readable.toWeb(createReadStream(file, range ?? {})) as ReadableStream;
    if (!range) return c.body(body, 200, { ...headers, "Content-Length": String(size) });
    return c.body(body, 206, { ...headers, "Content-Length": String(range.end - range.start + 1), "Content-Range": `bytes ${range.start}-${range.end}/${size}` });
  });

  const forget = (threadId: string) => {
    if (SAFE_ID.test(threadId)) rm(join(root, threadId), { recursive: true, force: true }).catch((error) => console.error("Could not delete shown files:", error));
  };
  const stop = ops.watch((events: OpsEvent[]) => {
    for (const event of events) {
      if (event.type === "thread_cleared") forget(event.threadId);
      if (event.type === "bot_removed" || event.type === "project_removed") event.botIds.forEach(forget);
    }
  });

  return {
    routes,
    /** A sub-chat reports to its chat, which shows the owner what matters. */
    tools: (bot: Bot): BotTool[] => (bot.kind === "chat" || bot.kind === "agent" ? [show] : []),
    close: stop,
  };
}
export type Shown = ReturnType<typeof createShown>;
