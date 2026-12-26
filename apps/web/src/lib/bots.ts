import type { Bot, BotState, Card, Project, Snapshot } from "@agentic-ops/shared";

const STATE_RANK: BotState[] = ["blocked", "waiting", "working", "thinking", "done", "idle"];

/** The most urgent state in a list. */
export const worstState = (bots: Bot[]): BotState => STATE_RANK.find((s) => bots.some((b) => b.state === s)) ?? "idle";

export const byRecent = <T extends { lastActivityAt: string }>(a: T, b: T) => b.lastActivityAt.localeCompare(a.lastActivityAt);

export const isPending = (card: Card) => card.status === "pending";

export const directorOf = (snap: Snapshot): Bot | undefined => snap.bots.find((b) => b.kind === "director");

/** Permanent agents, not archived. */
export const activeAgents = (snap: Snapshot): Bot[] => snap.bots.filter((b) => b.kind === "agent" && !b.archivedAt);

/** Whether a chat is the one that runs its project. */
export const isLead = (snap: Snapshot, bot: Bot): boolean => bot.projectId !== null && snap.projects.some((p) => p.id === bot.projectId && p.leadId === bot.id);

/** The lead first, then the agents, then the other chats, each newest first. */
export const byPlace = (snap: Snapshot) => {
  const place = (bot: Bot) => (isLead(snap, bot) ? 0 : bot.projectAgent ? 1 : 2);
  return (a: Bot, b: Bot) => place(a) - place(b) || byRecent(a, b);
};

/** The lead and the agents of a project, not archived. */
export const agentsIn = (snap: Snapshot, projectId: string | null): Bot[] =>
  projectId === null ? [] : snap.bots.filter((b) => (b.projectAgent || isLead(snap, b)) && b.projectId === projectId && !b.archivedAt).sort(byPlace(snap));

/** Top-level chats in a project, or in no project when projectId is null. Newest first. */
export const chatsIn = (snap: Snapshot, projectId: string | null, includeArchived = false): Bot[] =>
  snap.bots
    .filter((b) => b.kind === "chat" && b.projectId === projectId && (includeArchived || !b.archivedAt))
    .sort(byRecent);

/** Chats in no project and not pinned: the sidebar's Recents. */
export const recentChats = (snap: Snapshot): Bot[] => chatsIn(snap, null).filter((b) => !b.pinned);

export const subchatsOf = (snap: Snapshot, chatId: string) => {
  const all = snap.bots.filter((b) => b.kind === "subchat" && b.parentId === chatId);
  return { live: all.filter((b) => !b.archivedAt), past: all.filter((b) => b.archivedAt) };
};

/** Open cards shown in a bot's conversation, including ones its sub-chats raised. */
export const pendingFor = (snap: Snapshot, botId: string): number =>
  snap.cards.filter((c) => isPending(c) && c.botId === botId).length;

export const pendingInProject = (snap: Snapshot, projectId: string): number =>
  snap.cards.filter((c) => isPending(c) && c.projectId === projectId).length;

export interface ChatRollup {
  live: Bot[];
  past: Bot[];
  pendingCards: number;
  /** The most urgent state across the chat and its live sub-chats. */
  state: BotState;
  /** One line for a list row. */
  line: string;
}

export function chatRollup(snap: Snapshot, chat: Bot): ChatRollup {
  const { live, past } = subchatsOf(snap, chat.id);
  const state = worstState([chat, ...live]);
  const blocked = live.filter((b) => b.state === "blocked").length;
  const running = live.filter((b) => b.state === "working" || b.state === "thinking").length;
  let line: string;
  if (chat.paused) line = "Paused";
  else if (live.length > 0) {
    const parts = [running ? `${running} working` : "", blocked ? `${blocked} blocked` : ""].filter(Boolean);
    line = parts.join(", ") || `${live.length} ${live.length === 1 ? "sub-chat" : "sub-chats"}`;
  } else line = chat.currentAction ?? chat.title;
  return { live, past, pendingCards: pendingFor(snap, chat.id), state, line };
}

export interface ProjectRollup {
  chats: Bot[];
  pendingCards: number;
  state: BotState;
  line: string;
}

export function projectRollup(snap: Snapshot, project: Project): ProjectRollup {
  const chats = chatsIn(snap, project.id);
  const running = snap.bots.filter(
    (b) => (b.kind === "chat" || b.kind === "subchat") && b.projectId === project.id && !b.archivedAt,
  );
  const state = project.status === "active" ? worstState(running) : "idle";
  let line: string;
  if (project.status !== "active") line = project.status === "parked" ? "Parked" : "Archived";
  else if (project.paused) line = "Paused";
  else if (project.localOffline) line = `${project.localMachine?.name ?? "Your computer"} is offline`;
  else {
    const busy = running.filter((b) => b.state === "working" || b.state === "thinking").length;
    const blocked = running.filter((b) => b.state === "blocked").length;
    const parts = [busy ? `${busy} working` : "", blocked ? `${blocked} blocked` : ""].filter(Boolean);
    const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
    const agents = chats.filter((chat) => chat.projectAgent).length;
    line = parts.join(", ") || [agents ? count(agents, "agent") : "", count(chats.length - agents, "chat")].filter(Boolean).join(", ");
  }
  return { chats, pendingCards: pendingInProject(snap, project.id), state, line };
}

export const projectName = (snap: Snapshot, projectId: string | null): string | null =>
  projectId ? (snap.projects.find((p) => p.id === projectId)?.name ?? null) : null;

export const botName = (snap: Snapshot, botId: string | null): string =>
  (botId && snap.bots.find((b) => b.id === botId)?.name) || "";
