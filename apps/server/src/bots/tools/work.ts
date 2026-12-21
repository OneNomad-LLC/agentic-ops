import { workStatusSchema, type Bot } from "@agentic-ops/shared";
import { z } from "zod";
import { nid, nowIso, short, type Ops } from "../../ops";
import { defineTool, ToolError, type BotTool } from "./tool";

export interface SubchatPart {
  name: string;
  task: string;
  model?: string;
}

/** What tools may ask of the runtime. */
export interface Crew {
  /** Starts a sub-chat per part, or queues it when the caps are full. Returns how many are waiting. */
  startSubchats(chat: Bot, parts: SubchatPart[]): number;
  /** Gives a finished sub-chat more to do, in the conversation it had. */
  followUp(chat: Bot, subchat: string, message: string): string;
  handOver(bot: Bot, reason: string): void;
}

const MODELS = { opus: "claude-opus-5-5", sonnet: "claude-sonnet-5-5", haiku: "claude-haiku-5-5" };

/** A project's notes for anything in a project, and an agent's own memory for the agent. */
const shelfOf = (bot: Bot) => (bot.projectId ? { projectId: bot.projectId, botId: null } : { projectId: null, botId: bot.id });

export function workTools(ops: Ops, crew: Crew, bot: Bot): BotTool[] {
  const { snap, emit } = ops;
  const notesOf = (owner: Bot) => {
    const shelf = shelfOf(owner);
    return snap().notes.filter((note) => note.projectId === shelf.projectId && note.botId === shelf.botId);
  };
  const itemsOf = (owner: Bot) =>
    snap().workItems.filter((item) => (owner.projectId ? item.projectId === owner.projectId : !item.projectId && item.assigneeId === owner.id));

  const notes = [
    defineTool({
      name: "read_notes",
      readOnly: true,
      description: "Read the saved notes: the project's, or your own memory if you are an agent or the Director. Give words to search for, or leave query out for all of them.",
      input: { query: z.string().max(200).optional() },
      view: ({ query }) => ({ name: "search_notes", summary: query ? `Searched the notes for "${short(query, 60)}"` : "Read the notes" }),
      run(owner, { query }) {
        const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
        const found = notesOf(owner).filter((note) => words.every((word) => `${note.title} ${note.body}`.toLowerCase().includes(word)));
        return found.map((note) => `## ${note.title}\n${note.body}`).join("\n\n") || (words.length ? "No note matches." : "There are no notes yet.");
      },
    }),
    defineTool({
      name: "save_note",
      description: "Save something worth keeping. Saving under a title that exists replaces that note, so include what should stay.",
      input: { title: z.string().min(1).max(120), body: z.string().min(1).max(20_000) },
      view: ({ title }) => ({ name: "save_note", summary: `Saved the note "${short(title, 60)}"` }),
      run(owner, { title, body }) {
        const existing = notesOf(owner).find((note) => note.title.toLowerCase() === title.trim().toLowerCase());
        emit({
          type: "note_upsert",
          note: { id: existing?.id ?? nid("n"), ...shelfOf(owner), title: title.trim(), body, authorId: owner.id, updatedAt: nowIso() },
        });
        return existing ? "Replaced the note." : "Saved.";
      },
    }),
    defineTool({
      name: "remove_note",
      description: "Delete a note that is wrong or no longer needed.",
      input: { title: z.string().min(1).max(120) },
      view: ({ title }) => ({ name: "remove_note", summary: `Removed the note "${short(title, 60)}"` }),
      run(owner, { title }) {
        const note = notesOf(owner).find((entry) => entry.title.toLowerCase() === title.trim().toLowerCase());
        if (!note) throw new ToolError("There is no note with that title.");
        emit({ type: "note_removed", id: note.id });
        return "Removed.";
      },
    }),
  ];

  const board = [
    defineTool({
      name: "list_work",
      readOnly: true,
      description: "See the work board: what is planned, moving, stuck and done here.",
      input: {},
      view: () => ({ name: "board", summary: "Looked at the board" }),
      run(owner) {
        const lines = itemsOf(owner).map((item) => `${item.id} [${item.status}] ${item.title}${item.assigneeId ? ` (${ops.botById(item.assigneeId)?.name ?? "gone"})` : ""}`);
        return lines.join("\n") || "The board is empty.";
      },
    }),
    defineTool({
      name: "add_work",
      description: "Put items on the work board. Use idea for a suggestion the owner has not asked for.",
      input: {
        items: z.array(z.object({ title: z.string().min(1).max(200), status: workStatusSchema.default("queued") })).min(1).max(20),
      },
      view: ({ items }) => ({
        name: "board",
        summary: items.length === 1 ? `Added "${short(items[0]?.title ?? "", 60)}" to the board` : `Added ${items.length} items to the board`,
      }),
      run(owner, { items }) {
        const added = items.map(({ title, status }) =>
          ops.addWorkItem({ title, status, projectId: owner.projectId, assigneeId: owner.id, addedBy: owner.kind === "agent" ? "agent" : "chat" }),
        );
        return added.map((item) => `${item.id} ${item.title}`).join("\n");
      },
    }),
    defineTool({
      name: "update_work",
      description: "Change an item on the work board.",
      input: { id: z.string(), status: workStatusSchema.optional(), title: z.string().min(1).max(200).optional() },
      view: ({ status }) => ({ name: "board", summary: status ? `Moved an item to ${status}` : "Changed an item on the board" }),
      run(owner, { id, status, title }) {
        const item = itemsOf(owner).find((entry) => entry.id === id);
        if (!item) throw new ToolError("There is no item with that id here.");
        emit({ type: "work_item_upsert", item: { ...item, status: status ?? item.status, title: title ?? item.title, updatedAt: nowIso() } });
        return "Updated.";
      },
    }),
  ];

  const handOver = defineTool({
    name: "hand_over_screen",
    description:
      "Ask the owner to do one step on your screen that you cannot do, such as signing in. Leave the page ready for them, then end your turn. You get a message when they hand the screen back.",
    input: { reason: z.string().min(1).max(300).describe("What the owner should do, in one sentence") },
    view: ({ reason }) => ({ name: "hand_over", summary: `Asked you to take over: ${reason}` }),
    run(owner, { reason }) {
      crew.handOver(owner, reason);
      return "The owner has been asked. End your turn now. You will get a message when they are done.";
    },
  });

  const subchats = defineTool({
    name: "start_subchats",
    description: "Start sub-chats to do parts of your work at the same time. Write each task so that it stands on its own.",
    input: {
      parts: z
        .array(
          z.object({
            name: z.string().min(1).max(40).describe("Two to four words"),
            task: z.string().min(1).max(20_000).describe("Everything it needs to know, and how to tell it is done"),
            model: z.enum(["opus", "sonnet", "haiku"]).default("sonnet").describe("opus for the hardest parts, haiku for simple lookups"),
          }),
        )
        .min(1)
        .max(12),
    },
    view: ({ parts }) => ({
      name: "thread",
      summary: `Started ${parts.length === 1 ? "a sub-chat" : `${parts.length} sub-chats`}: ${parts.map((part) => part.name).join(", ")}`,
      input: parts.map((part) => `${part.name}: ${part.task}`).join("\n\n"),
    }),
    run(chat, { parts }) {
      const waiting = crew.startSubchats(chat, parts.map((part) => ({ ...part, model: MODELS[part.model] })));
      return `Started ${parts.length - waiting}.${waiting ? ` ${waiting} will start when there is room.` : ""} End your turn now. Their reports arrive together when all have finished.`;
    },
  });

  const followUp = defineTool({
    name: "follow_up_subchat",
    description: "Send a finished sub-chat back to work, such as to fix something in what it made. It still knows all it did, so this beats starting a new one for the same part.",
    input: {
      subchat: z.string().min(1).max(100).describe("Its id or name, from its report"),
      message: z.string().min(1).max(20_000).describe("What to change or do next, and how to tell it is done"),
    },
    view: ({ subchat, message }) => ({ name: "thread", summary: `Sent ${ops.botById(subchat)?.name ?? short(subchat, 40)} back to work`, input: message }),
    run: (chat, { subchat, message }) => `${crew.followUp(chat, subchat, message)} is back at work. End your turn now. You get its report when it has finished.`,
  });

  // A chat in no project has nowhere of its own to keep notes.
  const keeps = bot.projectId || bot.kind === "agent" || bot.kind === "director";
  if (bot.kind === "director") return notes;
  return [...(keeps ? notes : []), ...(bot.kind === "subchat" ? [] : board), handOver, ...(bot.kind === "chat" ? [subchats, followUp] : [])];
}
