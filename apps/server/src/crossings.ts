import type { Bot } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { ToolError } from "./bots/tools/tool";
import type { Cards, Effect } from "./cards";
import { DIRECTOR_ID } from "./initial";
import { short, type Ops } from "./ops";
import type { Runtime } from "./types";

interface Crossing {
  fromId: string;
  toId: string;
  pair: string;
}

export interface Crossings {
  /** Carries a request to an agent, by name. The first one between any two sides needs the owner, and none do within a project. */
  askAgent(from: Bot, agentName: string, request: string): Promise<string>;
  /** Carries a request from an agent to a project, by name. */
  askProject(from: Bot, projectName: string, request: string): Promise<string>;
  approved: Effect;
}

const SENT = "Your request is on its way. The answer comes back as a message. If nothing else is left to do, end your turn.";
const same = (a: string, b: string) => a.trim().toLowerCase().replace(/^@/, "") === b.trim().toLowerCase();

/** Requests between projects and agents, and between agents. Code carries them, in the Director's name, so none can slip past the owner. */
export function createCrossings(ops: Ops, db: Database, cards: Cards, runtime: Runtime): Crossings {
  db.exec("CREATE TABLE IF NOT EXISTS crossings (pair TEXT PRIMARY KEY)");
  const known = db.prepare("SELECT 1 FROM crossings WHERE pair = ?");
  const remember = db.prepare("INSERT OR IGNORE INTO crossings (pair) VALUES (?)");
  const projects = () => ops.snap().projects.filter((project) => project.status !== "archived");
  const pairOf = (projectId: string | null, agentId: string) => `${projectId ?? "personal"}>${agentId}`;

  function carry(from: Bot, to: Bot, request: string) {
    ops.record("crossing", ops.directorName(), from.projectId ?? to.projectId, to.id, `Carried a request from ${from.name} to ${to.name}: ${short(request, 100)}`);
    ops.eventMessage(from.id, `${ops.directorName()} passed the request to ${to.name}`);
    runtime.relay(from.id, to.id, request);
  }

  async function cross(from: Bot, to: Bot, pair: string, request: string, names: [string, string]): Promise<string> {
    if (known.get(pair)) {
      carry(from, to, request);
      return SENT;
    }
    const director = ops.botById(DIRECTOR_ID);
    const answer = await cards.ask({
      kind: "approval",
      asker: from,
      showIn: director,
      action: "crossing",
      title: `Let ${names[0]} ask ${names[1]}`,
      summary: `${from.name} needs something from ${names[1]}. After this first approval, requests between the two are passed on and logged.`,
      payload: request,
      risk: "medium",
      effect: { kind: "crossing", data: { fromId: from.id, toId: to.id, pair } satisfies Crossing },
    });
    ops.eventMessage(from.id, `Waiting for your approval before ${names[1]} is asked`, "warn");
    return answer;
  }

  return {
    async askAgent(from, agentName, request) {
      const agents = ops.agentsFor(from);
      const exact = agents.filter(({ label }) => same(agentName, label));
      const found = exact.length > 0 ? exact : agents.filter(({ agent }) => same(agentName, agent.name));
      const names = (list: typeof agents) => list.map(({ label }) => label).join(", ");
      if (found.length > 1) throw new ToolError(`There is more than one agent called ${agentName}. Say which: ${names(found)}.`);
      const agent = found[0]?.agent;
      if (!agent) throw new ToolError(`There is no agent called ${agentName}. There is: ${names(agents) || "none yet"}.`);
      const home = ops.projectById(agent.projectId);
      if (home && home.id === from.projectId) {
        carry(from, agent, request);
        return SENT;
      }
      if (home) return cross(from, agent, pairOf(home.id, from.id), request, [from.name, home.name]);
      return cross(from, agent, pairOf(from.kind === "agent" ? from.id : from.projectId, agent.id), request, [ops.projectById(from.projectId)?.name ?? from.name, agent.name]);
    },
    async askProject(from, projectName, request) {
      const project = projects().find((entry) => same(projectName, entry.name));
      if (!project) throw new ToolError(`There is no project called ${projectName}. There is: ${projects().map((entry) => entry.name).join(", ") || "none yet"}.`);
      const chats = ops.snap().bots.filter((bot) => bot.kind === "chat" && !bot.projectAgent && bot.projectId === project.id && !bot.archivedAt);
      const chat =
        chats.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))[0] ??
        ops.makeChat({ projectId: project.id, firstMessage: `Answer ${from.name}` }, ops.directorName());
      return cross(from, chat, pairOf(project.id, from.id), request, [from.name, project.name]);
    },
    approved(request, data) {
      const { fromId, toId, pair } = data as Crossing;
      const from = ops.botById(fromId);
      const to = ops.botById(toId);
      if (!from || !to || to.archivedAt) throw new Error("One side of this request no longer exists.");
      remember.run(pair);
      carry(from, to, request);
      return SENT;
    },
  };
}
