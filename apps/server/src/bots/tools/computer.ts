import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import type { Bot } from "@agentic-ops/shared";
import { z } from "zod";
import { short } from "../../ops";
import type { CommandResult, Computers } from "../../sandbox/computers";
import type { Instructions } from "../instructions";
import type { Snapshots } from "../snapshots";
import { replaceText } from "./replace";
import { defineTool, ToolError, type BotTool, type ToolContent } from "./tool";

const MAX_TEXT = 48_000;
const MAX_LINE = 2000;
const MAX_FILE = 5 * 1024 * 1024;
const MAX_PAGE = 16_000;
const DEFAULT_LINES = 2000;
/** Where output that is too long to show is kept, on the bot's own computer. Not in /workspace, so it stays out of the owner's files. */
const OUTPUT_FOLDER = "/tmp/tool-output";
const IMAGES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

const text = (value: string): ToolContent => ({ type: "text", text: value });
export const oneLine = (value: string, max = 110) => short(value.replace(/\s+/g, " ").trim(), max);

/** Shows the start and the end, where the useful parts of long output usually are, and says where to find the rest. */
async function fit(value: string, computers: Computers, bot: Bot): Promise<string> {
  if (value.length <= MAX_TEXT) return value;
  const file = `${OUTPUT_FOLDER}/${randomUUID().slice(0, 8)}.txt`;
  const script = 'mkdir -p -- "$2" && find "$2" -type f -mtime +7 -delete && cat > "$1"';
  const saved = await computers.run(bot.id, ["bash", "-c", script, "save", file, OUTPUT_FOLDER], { input: value }).then(
    ({ code }) => code === 0,
    () => false,
  );
  const half = MAX_TEXT / 2;
  const where = saved ? `The full output is in ${file} on your computer. Search it with rg or read part of it with read_file.` : "It could not be saved. Run it again with less output.";
  return `${value.slice(0, half)}\n\n[${value.length - MAX_TEXT} characters left out here. ${where}]\n\n${value.slice(-half)}`;
}

export async function shellOutput({ code, stdout }: CommandResult, seconds: number, computers: Computers, bot: Bot): Promise<string> {
  const output = (await fit(stdout.toString().trimEnd(), computers, bot)) || "(no output)";
  if (code === 0) return output;
  throw new ToolError(`${output}\n${code === 124 ? `Stopped after ${seconds} seconds.` : `Exit code ${code}`}`);
}

export const inWorkspace = (path: string) => posix.resolve("/workspace", path.replace(/^~(?=\/|$)/, "/home/agent"));

const pathInput = z.string().min(1).max(4000).describe("Absolute, or relative to /workspace");

const desktopActions = ["screenshot", "click", "double_click", "right_click", "move", "drag", "type", "key", "scroll"] as const;
const pageActions = ["open", "read", "click", "type", "upload", "back"] as const;

export function computerTools(computers: Computers, instructions: Instructions, snapshots: Pick<Snapshots, "during">): BotTool[] {
  /** Adds the project's own rules for this place, the first time a bot comes across them. */
  async function withRules(bot: Bot, result: string, path: string | null, signal: AbortSignal): Promise<string> {
    const rules = await instructions.unseen(bot, path, signal).catch(() => "");
    return rules ? `${result}\n\n${rules}` : result;
  }

  async function readBytes(bot: Bot, path: string, signal: AbortSignal): Promise<Buffer> {
    const full = inWorkspace(path);
    const { code, stdout, stderr } = await computers.run(bot.id, ["head", "-c", String(MAX_FILE + 1), "--", full], { signal });
    if (code !== 0) throw new ToolError(stderr.trim() || `Could not read ${full}.`);
    if (stdout.length > MAX_FILE) throw new ToolError("That file is over 5 MB. Use bash to read part of it.");
    return stdout;
  }

  async function writeBytes(bot: Bot, path: string, content: string, signal: AbortSignal) {
    const script = 'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"';
    const { code, stderr } = await computers.run(bot.id, ["bash", "-c", script, "write", inWorkspace(path)], { input: content, signal });
    if (code !== 0) throw new ToolError(stderr.trim() || "Could not write the file.");
  }

  async function screenshot(bot: Bot, signal: AbortSignal): Promise<ToolContent> {
    const { code, stdout, stderr } = await computers.run(bot.id, ["ops-screen", "shot", bot.id], { signal });
    if (code !== 0) throw new ToolError(`Could not take a screenshot. ${stderr.trim()}`);
    return { type: "image", data: stdout.toString("base64"), mimeType: "image/jpeg" };
  }

  /** The bot's own hands stay off the screen while the owner is driving it. */
  async function screen(bot: Bot, signal: AbortSignal) {
    await computers.released(bot.id, signal);
    await computers.startScreen(bot.id);
  }

  return [
    defineTool({
      name: "bash",
      description:
        "Run a bash command on your computer. It starts in /workspace each time, so nothing carries over but files. stdout and stderr come back together. Search with rg. Read and change files with read_file and edit_file, not with cat and sed. To leave a server running, start it with nohup, send its output to a file and end with &.",
      input: {
        command: z.string().min(1).max(100_000),
        description: z.string().max(200).describe("What it does, in a few plain words the owner will see"),
        timeout_seconds: z.number().int().min(1).max(600).default(120),
      },
      view: ({ command, description }) => ({ name: "shell", summary: oneLine(description || command), input: command }),
      async run(bot, { command, timeout_seconds }, signal) {
        const result = await snapshots.during(bot, signal, () => computers.shell(bot.id, command, timeout_seconds, signal));
        const output = await shellOutput(result, timeout_seconds, computers, bot);
        return withRules(bot, output, null, signal);
      },
    }),
    defineTool({
      name: "read_file",
      description: "Read a file on your computer. Lines come back numbered. Images come back as images. Read several files at once by making the calls together.",
      readOnly: true,
      input: {
        path: pathInput,
        offset: z.number().int().min(1).optional().describe("First line to read"),
        limit: z.number().int().min(1).max(5000).optional(),
      },
      view: ({ path }) => ({ name: "read_file", summary: `Read ${path}` }),
      async run(bot, { path, offset = 1, limit = DEFAULT_LINES }, signal) {
        const bytes = await readBytes(bot, path, signal);
        const mimeType = IMAGES[posix.extname(path).toLowerCase()];
        if (mimeType) return [{ type: "image", data: bytes.toString("base64"), mimeType }];
        if (bytes.subarray(0, 8000).includes(0)) throw new ToolError("That is not a text file.");
        const lines = bytes.toString().replaceAll("\r\n", "\n").split("\n");
        if (lines.at(-1) === "") lines.pop();
        if (lines.length === 0) return "(empty file)";
        if (offset > lines.length) throw new ToolError(`The file has ${lines.length} lines.`);
        const part: string[] = [];
        let size = 0;
        for (const [i, line] of lines.slice(offset - 1, offset - 1 + limit).entries()) {
          const shown = line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)} [line cut, ${line.length} characters in all]` : line;
          const numbered = `${offset + i}: ${shown}`;
          if (size + numbered.length > MAX_TEXT) break;
          size += numbered.length + 1;
          part.push(numbered);
        }
        const end = offset - 1 + part.length;
        const more = end < lines.length ? `\n[lines ${offset} to ${end} of ${lines.length}. Read on with offset ${end + 1}.]` : "";
        return withRules(bot, part.join("\n") + more, inWorkspace(path), signal);
      },
    }),
    defineTool({
      name: "write_file",
      description: "Create a file on your computer, or replace all of it. Folders are created as needed.",
      input: { path: pathInput, content: z.string().max(2_000_000) },
      view: ({ path, content }) => ({ name: "write_file", summary: `Wrote ${path}`, input: content }),
      async run(bot, { path, content }, signal) {
        const full = inWorkspace(path);
        await computers.exclusive(bot.id, full, () => snapshots.during(bot, signal, () => writeBytes(bot, path, content, signal), full));
        return withRules(bot, `Wrote ${full}.`, full, signal);
      },
    }),
    defineTool({
      name: "edit_file",
      description: "Replace text in a file. Copy old_text exactly, with its indentation and without the line numbers read_file adds. It must appear exactly once unless replace_all is set, so add a line or two around it when it could match elsewhere.",
      input: { path: pathInput, old_text: z.string().min(1), new_text: z.string(), replace_all: z.boolean().default(false) },
      view: ({ path, old_text, new_text }) => ({ name: "edit_file", summary: `Edited ${path}`, input: `- ${old_text}\n+ ${new_text}` }),
      async run(bot, { path, old_text, new_text, replace_all }, signal) {
        const full = inWorkspace(path);
        const count = await computers.exclusive(bot.id, full, async () => {
          const { text: changed, count } = replaceText((await readBytes(bot, path, signal)).toString(), old_text, new_text, replace_all);
          await snapshots.during(bot, signal, () => writeBytes(bot, path, changed, signal), full);
          return count;
        });
        return withRules(bot, `Replaced ${count === 1 ? "it" : `${count} places`} in ${full}.`, full, signal);
      },
    }),
    defineTool({
      name: "browser",
      description:
        'Use the web browser on your screen. Every action returns the page as text, with things you can act on numbered, like [12 link "Pricing"]. Use those numbers as ref. The numbers change on every call. "read" with an offset carries on through a long page. Use the desktop tool for anything the text does not show, such as a canvas or a map.',
      input: {
        action: z.enum(pageActions),
        url: z.string().max(8000).optional().describe("For open"),
        ref: z.number().int().min(1).optional().describe("For click, type and upload"),
        text: z.string().max(100_000).optional().describe("For type. Replaces what is there. For a list, the option to choose"),
        submit: z.boolean().optional().describe("For type. Press Enter afterwards"),
        path: z.string().max(4000).optional().describe("For upload. A file on your computer"),
        offset: z.number().int().min(0).default(0).describe("Characters of the page to skip"),
      },
      view: ({ action, url, text: typed }) => ({
        name: "browser",
        summary: {
          open: `Opened ${oneLine(url ?? "a page")}`,
          read: "Read the page",
          click: "Clicked on the page",
          type: "Typed on the page",
          upload: "Uploaded a file",
          back: "Went back a page",
        }[action],
        input: typed,
      }),
      async run(bot, { action, url, ref, text: typed, submit, path, offset }, signal) {
        if (action === "open" && !/^(https?:\/\/|file:\/\/\/workspace\/)/i.test(url ?? "")) throw new ToolError("open needs a url that starts with http://, https:// or file:///workspace/.");
        if (["click", "type", "upload"].includes(action) && !ref) throw new ToolError(`${action} needs a ref.`);
        if (action === "type" && typed === undefined) throw new ToolError("type needs text.");
        if (action === "upload" && !path) throw new ToolError("upload needs a path.");
        await screen(bot, signal);
        const request = JSON.stringify({ action, url, ref, text: typed, submit, path: path && inWorkspace(path) });
        const { stdout, stderr } = await computers.run(bot.id, ["ops-page"], { input: request, signal });
        let reply: { ok: true; page: { title: string; url: string; text: string } } | { ok: false; error: string };
        try {
          reply = JSON.parse(stdout.toString());
        } catch {
          throw new ToolError(`The browser did not answer. ${stderr.trim().split("\n").at(-1) ?? ""}`);
        }
        if (!reply.ok) throw new ToolError(reply.error);
        const { title, url: at, text: body } = reply.page;
        const end = offset + MAX_PAGE;
        const more = body.length > end ? `\n[${body.length - end} characters left. Read with offset ${end} for more.]` : "";
        return `${title}\n${at}\n\n${body.slice(offset, end)}${more}`;
      },
    }),
    defineTool({
      name: "desktop",
      description:
        "Use the mouse and keyboard on your screen, which is 1280 by 800. Every action returns a screenshot. Coordinates are pixels in it. Prefer browser for web pages.",
      input: {
        action: z.enum(desktopActions),
        x: z.number().int().min(0).max(1279).optional(),
        y: z.number().int().min(0).max(799).optional(),
        to_x: z.number().int().min(0).max(1279).optional().describe("For drag"),
        to_y: z.number().int().min(0).max(799).optional().describe("For drag"),
        text: z.string().max(20_000).optional().describe('For type, the text. For key, a key or combination such as "Return" or "ctrl+l"'),
        amount: z.number().int().min(-30).max(30).default(5).describe("For scroll. Negative scrolls up"),
      },
      view: ({ action, x, y, text: typed }) => ({
        name: "desktop",
        summary: {
          screenshot: "Looked at the screen",
          click: `Clicked at ${x}, ${y}`,
          double_click: `Double-clicked at ${x}, ${y}`,
          right_click: `Right-clicked at ${x}, ${y}`,
          move: "Moved the mouse",
          drag: "Dragged on the screen",
          type: "Typed on the screen",
          key: `Pressed ${typed ?? "a key"}`,
          scroll: "Scrolled the screen",
        }[action],
        input: action === "type" ? typed : undefined,
      }),
      async run(bot, { action, x, y, to_x, to_y, text: typed, amount }, signal) {
        await screen(bot, signal);
        if (action !== "screenshot") {
          const at = x !== undefined && y !== undefined ? ["mousemove", String(x), String(y)] : [];
          const pointed = !["type", "key", "scroll"].includes(action);
          if (pointed && at.length === 0) throw new ToolError(`${action} needs x and y.`);
          if (action === "drag" && (to_x === undefined || to_y === undefined)) throw new ToolError("drag needs to_x and to_y.");
          if ((action === "type" || action === "key") && !typed) throw new ToolError(`${action} needs text.`);
          if (action === "key" && !/^[A-Za-z0-9_+]+( [A-Za-z0-9_+]+)*$/.test(typed ?? "")) throw new ToolError("That is not a key name.");
          const steps: Record<Exclude<typeof action, "screenshot">, string[]> = {
            click: [...at, "click", "1"],
            double_click: [...at, "click", "--repeat", "2", "--delay", "80", "1"],
            right_click: [...at, "click", "3"],
            move: at,
            drag: [...at, "mousedown", "1", "mousemove", String(to_x), String(to_y), "mouseup", "1"],
            type: [...at, "type", "--delay", "8", "--", typed ?? ""],
            key: ["key", "--", ...(typed ?? "").split(" ")],
            scroll: [...at, "click", "--repeat", String(Math.max(1, Math.abs(amount))), "--delay", "20", amount < 0 ? "4" : "5"],
          };
          const { code, stderr } = await computers.run(bot.id, ["ops-screen", "do", bot.id, ...steps[action]], { signal });
          if (code !== 0) throw new ToolError(stderr.trim() || "That did not work.");
          await new Promise((resolve) => setTimeout(resolve, 600));
        }
        return [text("The screen now:"), await screenshot(bot, signal)];
      },
    }),
  ];
}
