import type { Bot } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { ToolError } from "./bots/tools/tool";
import type { Cards, Effect } from "./cards";
import { DIRECTOR_ID } from "./initial";
import { nid, nowIso, short, type Ops } from "./ops";
import type { Runtime } from "./types";

interface Crossing {
  fromId: string;
  toId: string;
  pair: string;
}

export interface Crossings {
  /** Carries a request to an agent, by name. The first one between any two sides needs the owner, and none do within a project. */
  askAgent(from: Bot, agentName: string, request: string): Promise<string>;
  /** Carries a request from outside a project to its lead, by the project's name. */
  askProject(from: Bot, projectName: string, request: string): Promise<string>;
  /** Puts a lead's question or update for the owner in the Director's conversation and wakes it. */
  tellDirector(lead: Bot, kind: "question" | "update", said: string): string;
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
  /** Two projects that may talk may do so both ways. */
  const pairWith = (projectId: string, from: Bot) => (from.projectId ? [from.projectId, projectId].sort().join(">") : from.kind === "agent" ? pairOf(projectId, from.id) : pairOf(null, projectId));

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
      const agent = agents.find((bot) => same(agentName, bot.name));
      if (!agent) throw new ToolError(`There is no agent called ${agentName}. There is: ${agents.map((bot) => bot.name).join(", ") || "none yet"}.${from.projectId ? "" : " An agent inside a project is reached through the project's lead, with ask_project."}`);
      if (agent.kind !== "agent") {
        carry(from, agent, request);
        return SENT;
      }
      return cross(from, agent, pairOf(from.kind === "agent" ? from.id : from.projectId, agent.id), request, [ops.projectById(from.projectId)?.name ?? from.name, agent.name]);
    },
    async askProject(from, projectName, request) {
      const others = projects().filter((entry) => entry.id !== from.projectId);
      const project = others.find((entry) => same(projectName, entry.name));
      if (!project) throw new ToolError(`There is no other project called ${projectName}. There is: ${others.map((entry) => entry.name).join(", ") || "none yet"}.`);
      return cross(from, ops.ensureLead(project.id), pairWith(project.id, from), request, [ops.projectById(from.projectId)?.name ?? from.name, project.name]);
    },
    tellDirector(lead, kind, said) {
      const director = ops.botById(DIRECTOR_ID);
      if (!director || ops.holdReason(director)) throw new ToolError(`${ops.directorName()} cannot run now. Tell the owner in your last message instead.`);
      const text = `From ${lead.name} in ${ops.projectById(lead.projectId)?.name}: ${said}`;
      ops.record("crossing", lead.name, lead.projectId, DIRECTOR_ID, `${kind === "question" ? "Asked" : "Updated"} ${director.name}: ${short(said, 100)}`);
      ops.post({ id: nid("m"), kind: "text", threadId: DIRECTOR_ID, author: "bot", botId: lead.id, text, createdAt: nowIso(), streaming: false });
      // Not a relay: the Director's last message is for the owner, so the answer comes back through its message tool.
      runtime.deliver(DIRECTOR_ID, `<from-lead id="${lead.id}" kind="${kind}">\n${text}\n</from-lead>`);
      return `Sent. ${kind === "question" ? "The answer comes as a message. Carry on with what does not depend on it." : "Carry on."} If nothing else is left to do, end your turn.`;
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
