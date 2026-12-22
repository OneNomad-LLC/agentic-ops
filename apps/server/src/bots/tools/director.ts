import { priorities, workStatusSchema, type Bot } from "@agentic-ops/shared";
import { z } from "zod";
import type { Archive } from "../../archive";
import type { Cards } from "../../cards";
import { nid, nowIso, short, type Ops } from "../../ops";
import type { Runtime } from "../../types";
import { defineTool, ToolError, type BotTool } from "./tool";

const MAX_READ = 24_000;

/** The Director's hands. It has no computer: it works by starting, reading and instructing chats and agents. */
export function directorTools(ops: Ops, cards: Cards, archive: Pick<Archive, "read">, runtime: Pick<Runtime, "deliver">): BotTool[] {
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
  const line = (bot: Bot) => {
    const pending = snap().cards.filter((card) => card.status === "pending" && card.botId === bot.id).length;
    const doing = bot.paused ? "paused" : `${bot.state}${bot.currentAction ? `, ${bot.currentAction}` : ""}`;
    return `${bot.kind} ${bot.id} "${bot.name}": ${doing}${pending ? `, ${pending} waiting on the owner` : ""}, last active ${bot.lastActivityAt}`;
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
        return [...parts, `# Agents\n${agents.join("\n") || "None yet."}`, `# Chats in no project\n${loose.join("\n") || "None."}`].join("\n\n");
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
          if (message.kind === "text") return `${message.author === "user" ? "Owner" : message.author === "director" ? "Director" : bot.name}: ${message.text}`;
          if (message.kind === "tool") return `(${message.call.summary}: ${message.call.status}${message.call.status === "error" ? `, ${short(message.call.output ?? "", 300)}` : ""})`;
          if (message.kind === "file") return `(showed the owner ${message.path})`;
          return message.kind === "event" ? `(${message.text})` : "(an approval card)";
        });
        return said.join("\n").slice(-MAX_READ) || "Nothing has been said yet.";
      },
    }),
    defineTool({
      name: "message",
      description: "Tell a chat or an agent what to do next. It reads this as an instruction given for the owner. Never for a sub-chat.",
      input: {
        id: z.string().max(100),
        text: z.string().min(1).max(8000),
        kind: z.enum(["unblocked", "retried", "nudged"]).default("nudged").describe("What this does, for the log"),
        reason: z.string().min(1).max(300).describe("Why, in one sentence for the owner's log"),
      },
      view: ({ id, text }) => ({ name: "message", summary: `Told ${ops.botById(id)?.name ?? "a chat"} what to do next`, input: text }),
      run(director, { id, text, kind, reason }) {
        const bot = findBot(id);
        if (bot.kind === "subchat") throw new ToolError("Sub-chats answer only to their chat. Message the chat instead.");
        const hold = ops.holdReason(bot);
        if (hold) throw new ToolError(`It cannot run now. ${hold}`);
        ops.post({ id: nid("m"), kind: "text", threadId: bot.id, author: "director", botId: director.id, text, createdAt: nowIso(), streaming: false });
        log(bot.name, kind, reason);
        runtime.deliver(bot.id, `From the Director, for the owner:\n${text}`);
        return "Sent.";
      },
    }),
    defineTool({
      name: "create_project",
      description: "Set up a new project and start its first chat on the goal. Write the brief from what the owner said.",
      input: {
        name: z.string().min(1).max(60),
        brief: z.string().min(1).max(4000),
        repo: z.string().max(500).optional().describe("A git address, if the owner gave one"),
        first_message: z.string().min(1).max(8000).describe("The goal, as an instruction to the first chat"),
      },
      view: ({ name }) => ({ name: "create_project", summary: `Created the project ${name}` }),
      run(director, { name, brief, repo, first_message }) {
        const project = ops.makeProject({ name, brief, repo: repo ?? null }, director.name);
        const chat = ops.makeChat({ projectId: project.id, firstMessage: first_message }, director.name);
        ops.post({ id: nid("m"), kind: "text", threadId: chat.id, author: "director", botId: director.id, text: first_message, createdAt: nowIso(), streaming: false });
        runtime.deliver(chat.id, first_message);
        ops.showCard({
          id: nid("k"),
          kind: "info",
          icon: "project",
          projectId: project.id,
          botId: director.id,
          raisedById: null,
          title: `Created project ${project.name}`,
          summary: "You can change any of it on the project page.",
          lines: [`Brief: ${short(brief, 160)}`, ...(repo ? [`Repo: ${repo}`] : []), `First chat: ${chat.name}`],
          status: "info",
          createdAt: nowIso(),
        });
        return `Created project ${project.id} and started chat ${chat.id} in it.`;
      },
    }),
    defineTool({
      name: "start_chat",
      description: "Start a fresh chat on a piece of work, in a project or in none. Use it for open work nothing is on, or when a chat is stuck beyond saving.",
      input: { project_id: z.string().max(100).nullable(), first_message: z.string().min(1).max(8000), reason: z.string().min(1).max(300) },
      view: ({ project_id }) => ({ name: "thread", summary: `Started a chat${project_id ? ` in ${ops.projectById(project_id)?.name ?? "a project"}` : ""}` }),
      run(director, { project_id, first_message, reason }) {
        const project = project_id ? findProject(project_id) : null;
        if (project && (project.paused || project.status === "archived")) throw new ToolError("That project is paused or archived. Only the owner can change that.");
        const chat = ops.makeChat({ projectId: project?.id ?? null, firstMessage: first_message, goal: ops.snap().workspace.checkWork }, director.name);
        ops.post({ id: nid("m"), kind: "text", threadId: chat.id, author: "director", botId: director.id, text: first_message, createdAt: nowIso(), streaming: false });
        log(project?.name ?? chat.name, "nudged", reason);
        runtime.deliver(chat.id, first_message);
        return `Started chat ${chat.id}.`;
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
      name: "propose_agent",
      description: "Suggest a permanent agent to the owner. It is created only if they approve.",
      input: {
        name: z.string().min(1).max(40),
        title: z.string().min(1).max(60).describe('Its role, such as "Finance advisor"'),
        instructions: z.string().min(1).max(8000),
        reason: z.string().min(1).max(300),
      },
      view: ({ name, title }) => ({ name: "agent", summary: `Proposed an agent: ${name}, ${title}` }),
      run: (director, { name, title, instructions, reason }) =>
        cards.ask({
          kind: "approval",
          asker: director,
          action: "create_agent",
          title: `Create the agent ${name}`,
          summary: `${title}. ${reason}`,
          payload: instructions,
          risk: "low",
          effect: { kind: "create_agent", data: { name, title } },
        }),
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
