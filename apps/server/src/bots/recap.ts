import { short, type Ops } from "../ops";

const MESSAGES = 40;
const EACH = 1500;
const ALL = 24_000;

/** The end of a bot's conversation as text, for a model that cannot open the conversation itself. Empty if it is new. */
export function recap(ops: Ops, botId: string): string {
  const said = ops.snap().threads.flatMap((message) => (message.threadId === botId && message.kind === "text" && message.text ? [message] : []));
  const last = said.findLastIndex((message) => message.author === "bot" && message.botId === botId);
  const lines = said
    .slice(Math.max(0, last + 1 - MESSAGES), last + 1)
    .map((message) => `${message.author === "user" ? "Owner" : message.botId === botId ? "You" : (ops.botById(message.botId)?.name ?? "Another bot")}: ${short(message.text, EACH)}`);
  if (lines.length === 0) return "";
  return `This is the end of your conversation so far, for reference. Do not answer it again.\n<earlier>\n${lines.join("\n\n").slice(-ALL)}\n</earlier>\n\n`;
}
