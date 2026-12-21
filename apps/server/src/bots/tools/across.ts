import type { Bot } from "@agentic-ops/shared";
import { z } from "zod";
import type { Crossings } from "../../crossings";
import type { Ops } from "../../ops";
import { defineTool, ToolError, type BotTool } from "./tool";

const request = z.string().min(1).max(8000).describe("What you need, written so that it stands on its own. Share only what the other side has to know");

/** Asking someone on the other side of the line between projects and agents. */
export function acrossTools(crossings: Crossings, bot: Bot): BotTool[] {
  if (bot.kind === "agent") {
    return [
      defineTool({
        name: "ask_project",
        description: "Ask one of the owner's projects for something. The Director carries it. The owner approves the first request to each project.",
        input: { project: z.string().max(200).describe("The project's name"), request },
        view: ({ project, request: text }) => ({ name: "message", summary: `Asked ${project}`, input: text }),
        run: (from, { project, request: text }) => crossings.askProject(from, project, text),
      }),
    ];
  }
  return [
    defineTool({
      name: "ask_agent",
      description:
        "Ask one of the owner's permanent agents for something, such as figures from the finance advisor. Also use it when the owner mentions an agent as @Name. The Director carries it. The owner approves the first request to each agent.",
      input: { agent: z.string().max(200).describe("The agent's name"), request },
      view: ({ agent, request: text }) => ({ name: "message", summary: `Asked ${agent}`, input: text }),
      run: (from, { agent, request: text }) => crossings.askAgent(from, agent, text),
    }),
  ];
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
