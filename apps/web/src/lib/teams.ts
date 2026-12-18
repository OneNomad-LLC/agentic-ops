import type { Agent, AgentState, Snapshot, Team } from "@agentic-ops/shared";

const STATE_RANK: AgentState[] = ["blocked", "waiting", "working", "thinking", "done", "idle"];

export interface TeamRollup {
  members: Agent[];
  workers: Agent[];
  pastWorkers: Agent[];
  pendingCards: number;
  /** The most urgent state across members and live workers. */
  state: AgentState;
  /** One line for the sidebar. */
  line: string;
}

export function teamRollup(snap: Snapshot, team: Team): TeamRollup {
  const bots = snap.agents.filter((a) => a.teamId === team.id);
  const members = team.memberIds.map((id) => bots.find((a) => a.id === id)).filter((a): a is Agent => Boolean(a));
  const workers = bots.filter((a) => a.kind === "worker" && !a.archivedAt);
  const pastWorkers = bots.filter((a) => a.kind === "worker" && a.archivedAt);
  const pendingCards = snap.cards.filter((c) => c.teamId === team.id && c.status === "pending").length;

  const live = [...members, ...workers];
  const state = STATE_RANK.find((s) => live.some((a) => a.state === s)) ?? "idle";

  const blocked = workers.filter((w) => w.state === "blocked").length;
  const running = workers.filter((w) => w.state === "working" || w.state === "thinking").length;

  let line: string;
  if (team.paused) line = "Paused";
  else if (team.localOffline) line = "Your machine is offline";
  else if (workers.length > 0) {
    const parts = [running ? `${running} working` : "", blocked ? `${blocked} blocked` : ""].filter(Boolean);
    line = parts.join(", ") || `${workers.length} ${workers.length === 1 ? "worker" : "workers"}`;
  } else {
    const busy = members.find((m) => m.currentAction);
    line = busy?.currentAction ?? (members.length > 1 ? members.map((m) => m.name).join(", ") : (members[0]?.title ?? ""));
  }

  return { members, workers, pastWorkers, pendingCards, state, line };
}

export const byRecent = (a: Team, b: Team) => b.lastActivityAt.localeCompare(a.lastActivityAt);
