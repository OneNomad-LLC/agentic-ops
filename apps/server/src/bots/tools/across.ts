import type { Bot } from "@agentic-ops/shared";
import { z } from "zod";
import { inWords, type Attachments } from "../../attachments";
import type { Cards } from "../../cards";
import type { Crossings } from "../../crossings";
import { nid, nowIso, short, type Ops } from "../../ops";
import type { Runtime } from "../../types";
import { defineTool, ToolError, type BotTool } from "./tool";

const request = z.string().min(1).max(8000).describe("What you need, written so that it stands on its own. Share only what the other side has to know");

export const filesInput = z.array(z.string().max(500)).max(50).default([]).describe("Files the owner attached in this conversation to pass on, by id or by path");

/** Asking an agent, and for whoever speaks for itself or for a project, asking another project. */
export function acrossTools(ops: Ops, crossings: Crossings, bot: Bot): BotTool[] {
  const askAgent = defineTool({
    name: "ask_agent",
    description: `Give an agent work or ask it for something, such as figures from the finance advisor. Also use it when the owner mentions an agent as @Name. ${bot.projectId ? "Your project's lead and agents need no approval. For a permanent agent the" : "The"} owner approves the first request.`,
    input: { agent: z.string().max(200).describe("The agent's name, as it is listed for you"), request },
    view: ({ agent, request: text }) => ({ name: "message", summary: `Asked ${agent}`, input: text }),
    run: (from, { agent, request: text }) => crossings.askAgent(from, agent, text),
  });
  if (bot.kind === "subchat" || (bot.projectId && !ops.isLead(bot))) return [askAgent];
  const tellDirector = defineTool({
    name: "tell_director",
    description: "Reach the owner through the Director. A question is anything you need from them: a decision, a go-ahead, a preference or a fact only they know. The Director answers what they have already settled, asks them the rest and sends you the answer. An update is news they would want now: a milestone, a first result, a problem or a change of plan.",
    input: {
      kind: z.enum(["question", "update"]),
      text: z.string().min(1).max(8000).describe("Written so that it stands on its own. For a question, add what you recommend, what waits on it and what you do meanwhile. For an update, a few lines, and which files you showed in your chat"),
    },
    view: ({ kind, text }) => ({ name: "message", summary: `${kind === "question" ? "Asked" : "Updated"} ${ops.directorName()}`, input: text }),
    run: (lead, { kind, text }) => crossings.tellDirector(lead, kind, text),
  });
  return [
    askAgent,
    ...(bot.projectId ? [tellDirector] : []),
    defineTool({
      name: "ask_project",
      description: `Ask ${bot.projectId ? "another" : "one"} of the owner's projects for something. It goes to the project's lead, who speaks for it, gives its agents their work and hires new ones. The owner approves the first request to each project.`,
      input: { project: z.string().max(200).describe("The project's name"), request },
      view: ({ project, request: text }) => ({ name: "message", summary: `Asked ${project}`, input: text }),
      run: (from, { project, request: text }) => crossings.askProject(from, project, text),
    }),
  ];
}

/** Anyone the owner talks to can be asked for a project. It starts with no accounts, so it needs no approval. */
export const projectTool = (ops: Ops, runtime: Pick<Runtime, "deliver">, attachments: Pick<Attachments, "pass">, bot: Bot): BotTool =>
  defineTool({
    name: "create_project",
    description: `Set up a new project and start its lead on the goal. The lead splits the work and hires agents for it. ${bot.kind === "director" ? "" : "Only when the owner asks for one. "}Write the brief from what they said.`,
    input: {
      name: z.string().min(1).max(60),
      brief: z.string().min(1).max(4000),
      repo: z.string().max(500).optional().describe("A git address, if the owner gave one"),
      first_message: z.string().min(1).max(8000).describe("The goal, as an instruction to the lead. It sees nothing of this conversation"),
      files: filesInput,
    },
    view: ({ name }) => ({ name: "create_project", summary: `Created the project ${name}` }),
    run(from, { name, brief, repo, first_message, files }) {
      if (ops.snap().projects.some((project) => project.status !== "archived" && project.name.trim().toLowerCase() === name.trim().toLowerCase())) throw new ToolError(`There already is a project called ${name}.`);
      const pass = attachments.pass(from, files);
      const project = ops.makeProject({ name, brief, repo: repo ?? null }, from.name);
      const lead = ops.ensureLead(project.id);
      const said = { text: first_message, files: pass(lead) };
      ops.post({ id: nid("m"), kind: "text", threadId: lead.id, author: "director", botId: from.id, ...said, createdAt: nowIso(), streaming: false });
      runtime.deliver(lead.id, inWords(said));
      ops.showCard({
        id: nid("k"),
        kind: "info",
        icon: "project",
        projectId: project.id,
        botId: from.id,
        raisedById: null,
        title: `Created project ${project.name}`,
        summary: "You can change any of it on the project page.",
        lines: [`Brief: ${short(brief, 160)}`, ...(repo ? [`Repo: ${repo}`] : [])],
        status: "info",
        createdAt: nowIso(),
      });
      return `Created project ${project.id} and started its lead, ${lead.id}.`;
    },
  });

/** Agents stay and cost something, so the owner sees each one before it exists. A project hires for itself, and the Director only proposes permanent ones. */
export function agentTool(ops: Ops, cards: Cards, bot: Bot): BotTool {
  const project = ops.projectById(bot.projectId);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return defineTool({
    name: "propose_agent",
    description: project
      ? `Hire an agent into this project. ${ops.isLead(bot) ? "Do so when the owner asks, or when the work needs a role of its own for longer than a sub-chat would last." : "Only when the owner asks for one."} It is created once they approve, so propose each one you need. It shares the project's files, notes and accounts with everyone in it, so one that must not see the others' work belongs in a project of its own. After that, give it work with ask_agent.`
      : "Propose a permanent agent, one that is for no single project. Only when the owner asks for a permanent one. To have an agent hired in a project, tell that project's lead.",
    input: {
      name: z.string().min(1).max(40),
      title: z.string().min(1).max(60).describe('Its role, such as "Test engineer"'),
      instructions: z.string().min(1).max(8000).describe("What it is for and how it works. It sees nothing of this conversation"),
      reason: z.string().min(1).max(300),
    },
    view: ({ name, title }) => ({ name: "agent", summary: `Proposed an agent: ${name}, ${title}` }),
    run(asker, { name, title, instructions, reason }) {
      if (ops.snap().bots.some((other) => (project ? other.kind === "chat" && other.projectId === project.id && (other.projectAgent || ops.isLead(other)) : other.kind === "agent") && !other.archivedAt && same(other.name, name))) throw new ToolError(`There already is an agent called ${name}${project ? ` in ${project.name}` : ""}.`);
      const card = `Create the ${project ? "" : "permanent "}agent ${name.trim()}${project ? ` in ${project.name}` : ""}`;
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
