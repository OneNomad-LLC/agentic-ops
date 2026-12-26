import type { Bot, Message } from "@agentic-ops/shared";
import type { Archive } from "../archive";
import { inWords } from "../attachments";
import { ends, short, type Ops } from "../ops";

export type History = Pick<Archive, "read">;

const MESSAGES = 1500;
const EACH = 4000;
/** A conversation up to this size is passed on as it was said. */
const WHOLE = 24_000;
/** How much of the end of a longer one is, next to a summary of the rest. */
const TAIL = 12_000;
const MAX_SUMMED = 240_000;

export const SUMMARIZER = `You write the handover for a bot that takes over a conversation it cannot open. You are given the record of it. Do not carry on with the work, and do not answer anything in it.

Write only these sections, in short plain bullets, and leave out those with nothing in them:

## Goal
What the owner is after, in one or two sentences.
## What the owner asked for and ruled out
Requirements, preferences, limits and answers they gave, close to their words.
## Decisions
What was decided, and why.
## Done
What is finished, and how that was checked.
## In progress and blocked
What was being worked on, what is in the way, and what is still waiting on the owner.
## Next
What to do next, in order.
## Where things are
Files, folders, addresses, branches, commands and ids that will be needed, each with why. Say what is committed, pushed or published and what is not.

Keep exact names, paths, commands, figures and error messages. Where the record contradicts itself, the later part counts. Leave out what can be read again from the files.`;

export function sayer(ops: Ops, message: Extract<Message, { kind: "text" }>, readerId: string): string {
  if (message.author === "user") return "Owner";
  return message.botId === readerId ? "You" : (ops.botById(message.botId)?.name ?? "Another bot");
}

/** A bot's conversation up to its own last word, for a model that cannot open the conversation itself. Null if it is new. */
export function pastOf(ops: Ops, history: History, bot: Bot): { whole: string } | { older: string; tail: string } | null {
  const messages = history.read(bot.id, MESSAGES);
  const last = messages.findLastIndex((message) => message.kind === "text" && message.author === "bot" && message.botId === bot.id);
  const lines = messages.slice(0, last + 1).flatMap((message) => {
    if (message.kind === "text" && inWords(message)) return [`${sayer(ops, message, bot.id)}: ${ends(inWords(message), EACH)}`];
    if (message.kind === "tool") return [`(${message.call.summary}${message.call.status === "error" ? `, which failed: ${short(message.call.output ?? "", 300)}` : ""})`];
    return [];
  });
  if (lines.length === 0) return null;
  const all = lines.join("\n\n");
  if (all.length <= WHOLE) return { whole: all };
  let size = 0;
  const from = lines.findLastIndex((line) => (size += line.length + 2) > TAIL) + 1;
  return { older: ends(lines.slice(0, from).join("\n\n"), MAX_SUMMED), tail: lines.slice(from).join("\n\n") };
}

export function recap(past: ReturnType<typeof pastOf>, summary?: string): string {
  if (!past) return "";
  const earlier = "whole" in past ? past.whole : summary ? past.tail : `${ends(past.older, WHOLE - TAIL)}\n\n${past.tail}`;
  return `This is ${summary ? "a summary of your conversation so far and the end of it" : "your conversation so far"}, for reference. Do not answer it again.\n${summary ? `<summary>\n${summary}\n</summary>\n` : ""}<earlier>\n${earlier}\n</earlier>\n\n`;
}
