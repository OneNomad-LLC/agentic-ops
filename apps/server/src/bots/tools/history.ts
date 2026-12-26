import type { Bot, Message } from "@agentic-ops/shared";
import { z } from "zod";
import type { Archive } from "../../archive";
import { inWords } from "../../attachments";
import { ends, short, type Ops } from "../../ops";
import { sayer } from "../recap";
import { defineTool, ToolError, type BotTool } from "./tool";

const MAX_READ = 24_000;

/** Looking back through conversations: a project's in the project, an agent's own for the agent, and all of them for the Director. */
export function historyTools(ops: Ops, archive: Pick<Archive, "read" | "find">, reader: Bot): BotTool[] {
  const open = () =>
    ops.snap().bots.filter((bot) => {
      if (reader.kind === "director") return true;
      if (reader.kind === "agent") return bot.id === reader.id;
      return (bot.kind === "chat" || bot.kind === "subchat") && bot.projectId === reader.projectId;
    });
  const where = { chat: "this project's chats", subchat: "this project's chats", agent: "your own conversation, also the parts you no longer remember", director: "every conversation" }[reader.kind];

  function around(text: string, words: string[]): string {
    const flat = text.replace(/\s+/g, " ");
    const at = Math.max(0, Math.min(...words.map((word) => flat.toLowerCase().indexOf(word)).filter((i) => i >= 0)) - 100);
    return `${at > 0 ? "…" : ""}${short(flat.slice(at), 300)}`;
  }

  return [
    defineTool({
      name: "search_chats",
      readOnly: true,
      description: `Search ${where} for something said before, such as a decision or how a problem was solved. Finds messages with any of the words, best match first. Then use read_chat for what was said around it.`,
      input: { query: z.string().min(2).max(200).describe("A few telling words, names or numbers") },
      view: ({ query }) => ({ name: "search_notes", summary: `Searched past chats for "${short(query, 60)}"` }),
      run(_bot, { query }) {
        const words = [...new Set(query.toLowerCase().split(/\s+/).filter((word) => word.length > 1))];
        const found = archive.find(open().map((bot) => bot.id), words, 12);
        const lines = found.map((message) => `- chat ${message.threadId} "${ops.botById(message.threadId)?.name}", message ${message.id}, ${message.createdAt.slice(0, 16)}, ${sayer(ops, message, reader.id)}: ${around(message.text, words)}`);
        return lines.join("\n") || "Nothing was found. Try other words.";
      },
    }),
    defineTool({
      name: "read_chat",
      readOnly: true,
      description: "Read part of a past conversation: around a message that search_chats found, or its end.",
      input: {
        chat: z.string().max(100),
        message: z.string().max(100).optional().describe("Leave out for the end of the conversation"),
        count: z.number().int().min(1).max(60).default(16),
      },
      view: ({ chat }) => ({ name: "read_thread", summary: `Looked back at ${ops.botById(chat)?.name ?? "a chat"}` }),
      run(_bot, { chat, message, count }) {
        if (!open().some((bot) => bot.id === chat)) throw new ToolError("There is no such chat here. Use search_chats for the ids.");
        const all: Message[] = archive.read(chat, message ? 5000 : count);
        const at = message ? all.findIndex((entry) => entry.id === message) : all.length;
        if (at === -1) throw new ToolError("That message is not in that chat.");
        const from = message ? Math.max(0, at - Math.floor(count / 2)) : 0;
        const said = all.slice(from, from + count).flatMap((entry) => {
          if (entry.kind === "text") return [`${entry.createdAt.slice(0, 16)} ${sayer(ops, entry, reader.id)}: ${ends(inWords(entry), 4000)}`];
          if (entry.kind === "tool") return [`(${entry.call.summary}: ${entry.call.status}${entry.id === message ? `\n${entry.call.output ?? ""}` : ""})`];
          return entry.kind === "event" ? [`(${entry.text})`] : [];
        });
        return ends(said.join("\n\n"), MAX_READ) || "Nothing has been said yet.";
      },
    }),
  ];
}
