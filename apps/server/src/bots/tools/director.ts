import { priorities, workStatusSchema, type Bot } from "@agentic-ops/shared";
import { z } from "zod";
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import type { Archive } from "../../archive";
import { inWords, type Attachments } from "../../attachments";
import { nid, nowIso, short, type Ops } from "../../ops";
import { restartLead } from "../../leads";
import type { Runtime } from "../../types";
import type { Computers } from "../../sandbox/computers";
import { filesInput } from "./across";
import { pagesInput, readAny, READING } from "./reader";
import { defineTool, ToolError, type BotTool } from "./tool";

const MAX_READ = 24_000;
const DAY = 24 * 60 * 60 * 1000;

/** The Director's hands. It has no computer: it works through the leads of projects and through permanent agents, and can read everything. */
export function directorTools(ops: Ops, archive: Pick<Archive, "read">, runtime: Pick<Runtime, "deliver" | "stop" | "unanswered">, attachments: Pick<Attachments, "find" | "pass">, computers: Pick<Computers, "runIn">): BotTool[] {
  const { snap, emit } = ops;
  const log = (subject: string, action: "unblocked" | "retried" | "nudged" | "escalated" | "skipped" | "checked", reason: string) =>
    emit({ type: "director_log", entry: { id: nid("dl"), at: nowIso(), subject, action, reason } });

  function findBot(id: string): Bot {
    const bot = ops.botById(id);
    if (!bot || bot.kind === "director") throw new ToolError("There is no chat or agent with that id. Use overview for the ids.");
    return bot;
  }
  function findProject(id: string) {
    const project = ops.projectById(id);
    if (!project) throw new ToolError("There is no project with that id. Use overview for the ids.");
    return project;
  }
  const attachedName = (id: string) => snap().threads.flatMap((message) => (message.kind === "text" ? (message.files ?? []) : [])).find((file) => file.id === id)?.name ?? "a file";
  const line = (bot: Bot) => {
    const pending = snap().cards.filter((card) => card.status === "pending" && card.botId === bot.id).length;
    const doing = bot.paused ? "paused" : `${bot.state}${bot.currentAction ? `, ${bot.currentAction}` : ""}`;
    return `${ops.isLead(bot) ? "lead" : bot.projectAgent ? "agent" : bot.kind} ${bot.id} "${bot.name}"${bot.projectAgent ? ` (${bot.title})` : ""}: ${doing}${pending ? `, ${pending} waiting on the owner` : ""}, last active ${bot.lastActivityAt}`;
  };

  return [
    defineTool({
      name: "overview",
      readOnly: true,
      description: "See every project, chat and agent with its id, state and open work.",
      input: { include_parked: z.boolean().default(false) },
      view: () => ({ name: "read_projects", summary: "Read the state of every project" }),
      run(_director, { include_parked }) {
        const { projects, bots, workItems } = snap();
        const shown = projects.filter((project) => project.status === "active" || (include_parked && project.status === "parked"));
        const parts = shown.map((project) => {
          const chats = bots.filter((bot) => bot.projectId === project.id && !bot.archivedAt && (bot.kind === "chat" || bot.kind === "subchat"));
          const open = workItems.filter((item) => item.projectId === project.id && item.status !== "done");
          return [
            `# project ${project.id} "${project.name}" (${project.paused ? "paused" : project.status}, ${project.priority} priority)`,
            short(project.brief.replace(/\s+/g, " "), 240),
            ...chats.map(line),
            ...open.map((item) => `work ${item.id} [${item.status}] ${item.title}`),
          ].filter(Boolean).join("\n");
        });
        const loose = bots.filter((bot) => bot.kind === "chat" && !bot.projectId && !bot.archivedAt).map(line);
        const agents = bots.filter((bot) => bot.kind === "agent" && !bot.archivedAt).map((bot) => `${line(bot)}. ${bot.title}`);
        return [...parts, `# Permanent agents\n${agents.join("\n") || "None yet."}`, `# Chats in no project\n${loose.join("\n") || "None."}`].join("\n\n");
      },
    }),
    defineTool({
      name: "read_conversation",
      readOnly: true,
      description: "Read the end of a chat's, sub-chat's or agent's conversation.",
      input: { id: z.string().max(100), messages: z.number().int().min(1).max(100).default(20) },
      view: ({ id }) => ({ name: "read_thread", summary: `Read ${ops.botById(id)?.name ?? "a conversation"}` }),
      run(_director, { id, messages }) {
        const bot = findBot(id);
        const said = archive.read(bot.id, messages).map((message) => {
          if (message.kind === "text") return `${message.author === "user" ? "Owner" : message.author === "director" ? "Director" : bot.name}: ${inWords(message)}`;
          if (message.kind === "tool") return `(${message.call.summary}: ${message.call.status}${message.call.status === "error" ? `, ${short(message.call.output ?? "", 300)}` : ""})`;
          if (message.kind === "file") return `(showed the owner ${message.path})`;
          return message.kind === "event" ? `(${message.text})` : "(an approval card)";
        });
        return said.join("\n").slice(-MAX_READ) || "Nothing has been said yet.";
      },
    }),
    defineTool({
      name: "read_attachment",
      readOnly: true,
      description: `Read a file the owner attached in this conversation. Lines come back numbered. ${READING} What cannot be read here, such as a video or an archive, can be passed on with files to someone who has a computer.`,
      input: {
        file: z.string().max(500).describe("Its id"),
        offset: z.number().int().min(1).optional().describe("First line to read"),
        limit: z.number().int().min(1).max(5000).optional(),
        pages: pagesInput,
      },
      view: ({ file }) => ({ name: "read_file", summary: `Read ${attachedName(file)}` }),
      async run(director, { file: wanted, ...part }, signal) {
        const { file, name } = attachments.find(director, wanted);
        // It has no computer, so the one that chats in no project share opens what has to be converted, and keeps nothing.
        const run = (argv: string[]) => {
          const [bash = "", flag = "", script = "", as = "", kind = "", , ...rest] = argv;
          const held = `file=$(mktemp); trap 'rm -f "$file"' EXIT; cat > "$file"; kind=$1; shift; set -- "$kind" "$file" "$@"\n(${script}\n)`;
          return computers.runIn({ projectId: null, botId: null }, [bash, flag, held, as, kind, ...rest], { input: createReadStream(file), signal });
        };
        const start = async (bytes: number) => {
          const handle = await open(file);
          try {
            const { buffer, bytesRead } = await handle.read(Buffer.alloc(bytes), 0, bytes, 0);
            return buffer.subarray(0, bytesRead);
          } finally {
            await handle.close();
          }
        };
        return readAny({ path: name, run, start }, part);
      },
    }),
    defineTool({
      name: "message",
      description: "Tell a project's lead, a permanent agent or a chat in no project what to do next. It reads this as an instruction given for the owner. In a project the lead passes on what is for the others.",
      input: {
        id: z.string().max(100),
        text: z.string().min(1).max(8000),
        files: filesInput,
        kind: z.enum(["unblocked", "retried", "nudged"]).default("nudged").describe("What this does, for the log"),
        reason: z.string().min(1).max(300).describe("Why, in one sentence for the owner's log"),
      },
      view: ({ id, text }) => ({ name: "message", summary: `Told ${ops.botById(id)?.name ?? "a chat"} what to do next`, input: text }),
      run(director, { id, text, files, kind, reason }) {
        const bot = findBot(id);
        if (bot.kind === "subchat") throw new ToolError("Sub-chats answer only to their chat. Message the chat instead.");
        if (bot.projectId && !ops.isLead(bot)) throw new ToolError(`In a project only the lead answers to you. Message ${ops.ensureLead(bot.projectId).id} instead.`);
        const hold = ops.holdReason(bot);
        if (hold) throw new ToolError(`It cannot run now. ${hold}`);
        const said = { text, files: attachments.pass(director, files)(bot) };
        ops.post({ id: nid("m"), kind: "text", threadId: bot.id, author: "director", botId: director.id, ...said, createdAt: nowIso(), streaming: false });
        log(bot.name, kind, reason);
        runtime.deliver(bot.id, `From the Director, for the owner:\n${inWords(said)}`);
        return "Sent.";
      },
    }),
    defineTool({
      name: "start_chat",
      description: "Start a chat in no project, for a one-off task. Work in a project goes to its lead instead.",
      input: { first_message: z.string().min(1).max(8000), files: filesInput, reason: z.string().min(1).max(300) },
      view: () => ({ name: "thread", summary: "Started a chat" }),
      run(director, { first_message, files, reason }) {
        const pass = attachments.pass(director, files);
        const chat = ops.makeChat({ projectId: null, firstMessage: first_message, goal: ops.snap().workspace.checkWork }, director.name);
        const said = { text: first_message, files: pass(chat) };
        ops.post({ id: nid("m"), kind: "text", threadId: chat.id, author: "director", botId: director.id, ...said, createdAt: nowIso(), streaming: false });
        log(chat.name, "nudged", reason);
        runtime.deliver(chat.id, inWords(said));
        return `Started chat ${chat.id}.`;
      },
    }),
    defineTool({
      name: "restart_lead",
      description:
        "Replace a project's lead with one that starts over, when it is stuck beyond what a message can fix, such as repeating itself. Its conversation and its running sub-chats are archived. The project's notes, files, board and agents stay. Once a day per project at most.",
      input: {
        project_id: z.string().max(100),
        first_message: z.string().min(1).max(8000).describe("Where the work stands and what to do next. It remembers nothing of the old conversation"),
        reason: z.string().min(1).max(300),
      },
      view: ({ project_id }) => ({ name: "thread", summary: `Started the lead of ${ops.projectById(project_id)?.name ?? "a project"} over` }),
      run(director, { project_id, first_message, reason }) {
        const project = findProject(project_id);
        const lead = ops.leadOf(project.id);
        if (!lead) throw new ToolError("That project has no lead, because it is archived.");
        const hold = ops.holdReason(lead);
        if (hold) throw new ToolError(`It cannot run now. ${hold}`);
        if (lead.state === "waiting" || ops.awaitsOwner(lead.id)) throw new ToolError("It is waiting on the owner, not stuck. Leave it.");
        const subject = `${project.name}, lead`;
        if (snap().directorLog.some((entry) => entry.subject === subject && entry.action === "retried" && Date.now() - Date.parse(entry.at) < DAY)) throw new ToolError("You already started this lead over in the last day. Leave it to the owner.");
        const fresh = restartLead(ops, runtime, lead, first_message, director.name);
        log(subject, "retried", reason);
        return `Started over. The lead is ${fresh.id} now.`;
      },
    }),
    defineTool({
      name: "update_project",
      description: "Change a project's name, brief, priority or place. Parking takes a quiet project out of the sidebar and keeps everything. Only the owner can pause, archive or delete one.",
      input: {
        id: z.string().max(100),
        name: z.string().min(1).max(60).optional(),
        brief: z.string().max(4000).optional(),
        priority: z.enum(priorities).optional(),
        status: z.enum(["active", "parked"]).optional(),
      },
      view: ({ id }) => ({ name: "board", summary: `Changed ${ops.projectById(id)?.name ?? "a project"}` }),
      run(director, { id, ...patch }) {
        const project = findProject(id);
        if (project.status === "archived") throw new ToolError("That project is archived. Only the owner can reopen it.");
        const given = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
        emit({ type: "project_upsert", project: { ...project, ...given } });
        ops.record("project", director.name, id, null, `Changed ${project.name}: ${Object.keys(given).join(", ")}`);
        return "Changed.";
      },
    }),
    defineTool({
      name: "add_work",
      description: "Put an item on a project's board.",
      input: { project_id: z.string().max(100), title: z.string().min(1).max(200), status: workStatusSchema.default("queued") },
      view: ({ title }) => ({ name: "board", summary: `Added "${short(title, 60)}" to the board` }),
      run: (_director, { project_id, title, status }) =>
        ops.addWorkItem({ title, status, projectId: findProject(project_id).id, assigneeId: null, addedBy: "director" }).id,
    }),
    defineTool({
      name: "update_work",
      description: "Move or rename an item on any board.",
      input: { id: z.string().max(100), status: workStatusSchema.optional(), title: z.string().min(1).max(200).optional() },
      view: ({ status }) => ({ name: "board", summary: status ? `Moved an item to ${status}` : "Renamed an item" }),
      run(_director, { id, status, title }) {
        const item = snap().workItems.find((entry) => entry.id === id);
        if (!item) throw new ToolError("There is no item with that id.");
        emit({ type: "work_item_upsert", item: { ...item, status: status ?? item.status, title: title ?? item.title, updatedAt: nowIso() } });
        return "Changed.";
      },
    }),
    defineTool({
      name: "log_decision",
      description: "Record that you looked at something and left it, or that it needs the owner. Sending a message and starting a chat are logged for you.",
      input: { subject: z.string().min(1).max(100), decision: z.enum(["checked", "skipped", "escalated"]), reason: z.string().min(1).max(300) },
      view: ({ subject, decision }) => ({ name: "log", summary: `${subject}: ${decision}` }),
      run(_director, { subject, decision, reason }) {
        log(subject, decision, reason);
        return "Logged.";
      },
    }),
  ];
}
