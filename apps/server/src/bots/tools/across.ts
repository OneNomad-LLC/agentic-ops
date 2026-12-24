import type { Bot } from "@agentic-ops/shared";
import { z } from "zod";
import type { Cards } from "../../cards";
import type { Crossings } from "../../crossings";
import { nid, nowIso, short, type Ops } from "../../ops";
import type { Runtime } from "../../types";
import { defineTool, ToolError, type BotTool } from "./tool";

const request = z.string().min(1).max(8000).describe("What you need, written so that it stands on its own. Share only what the other side has to know");

/** Asking an agent, or a project from outside it. */
export function acrossTools(crossings: Crossings, bot: Bot): BotTool[] {
  const askAgent = defineTool({
    name: "ask_agent",
    description:
      "Give an agent work or ask it for something, such as figures from the finance advisor. Also use it when the owner mentions an agent as @Name. The Director carries it. An agent of your own project needs no approval. Otherwise the owner approves the first request.",
    input: { agent: z.string().max(200).describe("The agent's name, as it is listed for you"), request },
    view: ({ agent, request: text }) => ({ name: "message", summary: `Asked ${agent}`, input: text }),
    run: (from, { agent, request: text }) => crossings.askAgent(from, agent, text),
  });
  if (bot.kind !== "agent") return [askAgent];
  return [
    askAgent,
    defineTool({
      name: "ask_project",
      description: "Ask one of the owner's projects for something. The Director carries it. The owner approves the first request to each project.",
      input: { project: z.string().max(200).describe("The project's name"), request },
      view: ({ project, request: text }) => ({ name: "message", summary: `Asked ${project}`, input: text }),
      run: (from, { project, request: text }) => crossings.askProject(from, project, text),
    }),
  ];
}

/** Anyone the owner talks to can be asked for a project. It starts with no accounts, so it needs no approval. */
export const projectTool = (ops: Ops, runtime: Pick<Runtime, "deliver">, bot: Bot): BotTool =>
  defineTool({
    name: "create_project",
    description: `Set up a new project and start its first chat on the goal. ${bot.kind === "director" ? "" : "Only when the owner asks for one. "}Write the brief from what they said.`,
    input: {
      name: z.string().min(1).max(60),
      brief: z.string().min(1).max(4000),
      repo: z.string().max(500).optional().describe("A git address, if the owner gave one"),
      first_message: z.string().min(1).max(8000).describe("The goal, as an instruction to the first chat. It sees nothing of this conversation"),
    },
    view: ({ name }) => ({ name: "create_project", summary: `Created the project ${name}` }),
    run(from, { name, brief, repo, first_message }) {
      if (ops.snap().projects.some((project) => project.status !== "archived" && project.name.trim().toLowerCase() === name.trim().toLowerCase())) throw new ToolError(`There already is a project called ${name}.`);
      const project = ops.makeProject({ name, brief, repo: repo ?? null }, from.name);
      const chat = ops.makeChat({ projectId: project.id, firstMessage: first_message }, from.name);
      ops.post({ id: nid("m"), kind: "text", threadId: chat.id, author: "director", botId: from.id, text: first_message, createdAt: nowIso(), streaming: false });
      runtime.deliver(chat.id, first_message);
      ops.showCard({
        id: nid("k"),
        kind: "info",
        icon: "project",
        projectId: project.id,
        botId: from.id,
        raisedById: null,
        title: `Created project ${project.name}`,
        summary: "You can change any of it on the project page.",
        lines: [`Brief: ${short(brief, 160)}`, ...(repo ? [`Repo: ${repo}`] : []), `First chat: ${chat.name}`],
        status: "info",
        createdAt: nowIso(),
      });
      return `Created project ${project.id} and started chat ${chat.id} in it.`;
    },
  });

/** Agents stay and cost something, so the owner sees each one before it exists. They work in a project: only the Director can propose a permanent one. */
export function agentTool(ops: Ops, cards: Cards, bot: Bot): BotTool {
  const own = ops.projectById(bot.projectId);
  const director = bot.kind === "director";
  const projects = () => ops.snap().projects.filter((project) => project.status !== "archived");
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const where = own ? "Leave this out. It joins your project" : `The project's name or id.${director ? " Leave it out only when the owner asks for a permanent agent, one that is for no single project." : ""}`;
  return defineTool({
    name: "propose_agent",
    description: `Hire an agent into ${own ? "this project" : "a project"}. ${director ? "" : "Only when the owner asks for one. "}It is created once they approve, so propose each one you need. It shares the project's files, notes and accounts with everything else in that project, so one that must not see the others' work belongs in a project of its own.${director ? "" : " After that, give it work with ask_agent."}`,
    input: {
      name: z.string().min(1).max(40),
      title: z.string().min(1).max(60).describe('Its role, such as "Test engineer"'),
      project: z.string().max(200).optional().describe(where),
      instructions: z.string().min(1).max(8000).describe("What it is for and how it works. It sees nothing of this conversation"),
      reason: z.string().min(1).max(300),
    },
    view: ({ name, title }) => ({ name: "agent", summary: `Proposed an agent: ${name}, ${title}` }),
    run(asker, { name, title, project: wanted, instructions, reason }) {
      const project = own ?? projects().find((entry) => wanted && (entry.id === wanted.trim() || same(entry.name, wanted)));
      if (!project && (wanted || !director)) throw new ToolError(`${wanted ? `There is no project called ${wanted}.` : "Say which project it is for."} There is: ${projects().map((entry) => entry.name).join(", ") || "none yet. Create one first"}.`);
      if (ops.snap().bots.some((other) => (project ? other.projectAgent && other.projectId === project.id : other.kind === "agent") && !other.archivedAt && same(other.name, name))) throw new ToolError(`There already is an agent called ${name}${project ? ` in ${project.name}` : ""}.`);
      const card = `Create the agent ${name.trim()}${project ? ` in ${project.name}` : ""}`;
      if (ops.snap().cards.some((entry) => entry.status === "pending" && entry.kind === "approval" && same(entry.title, card))) throw new ToolError("The owner has already been asked for that agent and has not answered yet.");
      return cards.ask({
        kind: "approval",
        asker,
        action: "create_agent",
        title: card,
        summary: `${title}. ${reason}`,
        payload: instructions,
        risk: "low",
        effect: { kind: "create_agent", data: { name, title, projectId: project?.id ?? null, by: asker.name } },
      });
    },
  });
}

/** An agent's own routines. It may set these without asking, and tells the owner. */
export function routineTools(ops: Ops): BotTool[] {
  const mine = (agent: Bot) => ops.snap().routines.filter((routine) => routine.agentId === agent.id);
  return [
    defineTool({
      name: "list_routines",
      readOnly: true,
      description: "See your scheduled routines.",
      input: {},
      view: () => ({ name: "calendar", summary: "Looked at its routines" }),
      run: (agent) =>
        mine(agent).map((r) => `${r.id} "${r.name}", ${r.schedule}, ${r.paused ? "paused" : `next ${r.nextRunAt}`}`).join("\n") || "You have no routines.",
    }),
    defineTool({
      name: "add_routine",
      description: "Set up something you will do on a schedule. You get a message each time it is due.",
      input: {
        name: z.string().min(1).max(200).describe("What to do, as an instruction to yourself"),
        schedule: z.string().min(1).max(80).describe('In plain words, such as "Every weekday at 7:30", "Mondays at 9:00", "Every 2 hours" or "On the 1st at 8:00"'),
      },
      view: ({ name, schedule }) => ({ name: "calendar", summary: `Set up a routine: ${name} (${schedule})` }),
      run(agent, { name, schedule }) {
        try {
          const routine = ops.addRoutine({ projectId: null, agentId: agent.id, name, schedule });
          ops.record("agent", agent.name, null, agent.id, `Set up the routine ${routine.name} (${routine.schedule})`);
          return `Set up. It first runs at ${routine.nextRunAt}. Tell the owner.`;
        } catch (error) {
          throw new ToolError((error as Error).message);
        }
      },
    }),
    defineTool({
      name: "remove_routine",
      description: "Remove one of your routines. To change one, remove it and add it again.",
      input: { id: z.string().max(100) },
      view: () => ({ name: "calendar", summary: "Removed a routine" }),
      run(agent, { id }) {
        const routine = mine(agent).find((entry) => entry.id === id);
        if (!routine) throw new ToolError("You have no routine with that id.");
        ops.emit({ type: "routine_removed", id });
        ops.record("agent", agent.name, null, agent.id, `Removed the routine ${routine.name}`);
        return "Removed.";
      },
    }),
  ];
}
