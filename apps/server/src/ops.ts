import { randomUUID } from "node:crypto";
import {
  newestClaude,
  nextRun,
  parseSchedule,
  type ActivityEntry,
  type Bot,
  type BotIcon,
  type BotState,
  type Card,
  type CreateAgentInput,
  type CreateProjectInput,
  type CreateRoutineInput,
  type Message,
  type OpsEvent,
  type Project,
  type Routine,
  type Goal,
  type StartChatInput,
  type WorkItem,
} from "@agentic-ops/shared";
import { DIRECTOR_ID, PALETTE } from "./initial";
import type { Store } from "./types";

export const nid = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
export const claimId = (prefix: string, wanted: string | undefined, taken: { id: string }[]) =>
  wanted && !taken.some((entry) => entry.id === wanted) ? wanted : nid(prefix);
export const nowIso = () => new Date().toISOString();

export const colorAt = (index: number) => PALETTE[index % PALETTE.length] ?? "#7c83f5";

const TRAILING = new Set(["a", "an", "the", "for", "with", "to", "of", "and", "in", "on", "at", "my", "our", "that", "from"]);

export function titleFrom(message: string): string {
  const words = message
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);
  // Don't end a name on a dangling "for" or "the".
  while (words.length > 1 && TRAILING.has((words[words.length - 1] ?? "").toLowerCase())) words.pop();
  const joined = words.join(" ");
  return joined ? joined.charAt(0).toUpperCase() + joined.slice(1) : "New chat";
}

export const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

export function iconFor(role: string): BotIcon {
  const r = role.toLowerCase();
  if (/financ|money|book|tax/.test(r)) return "wallet";
  if (/assist|calendar|schedul/.test(r)) return "calendar";
  if (/writ|editor|newsletter|design/.test(r)) return "pen";
  if (/market|campaign|social/.test(r)) return "megaphone";
  if (/research|scien/.test(r)) return "search";
  if (/travel|trip/.test(r)) return "plane";
  if (/engineer|develop|code/.test(r)) return "code-xml";
  if (/secur/.test(r)) return "shield-check";
  return "sparkles";
}

/** Cuts the middle out, because what matters in long output is usually at its start or end. */
export function ends(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  return `${text.slice(0, half)}\n[${text.length - 2 * half} characters left out]\n${text.slice(-half)}`;
}

export const newGoal = (objective: string): Goal => ({ objective: short(objective.trim(), 20_000), status: "active", reason: null, rounds: 0, stalls: 0, since: nowIso() });

export function newBot(base: Pick<Bot, "id" | "kind" | "name" | "title" | "projectId" | "color" | "icon" | "model" | "effort" | "instructions">): Bot {
  return {
    ...base,
    parentId: null,
    workItemId: null,
    state: "idle",
    currentAction: null,
    pinned: false,
    paused: false,
    priority: "normal",
    budgetMonthlyUsd: null,
    planShareLimitPct: null,
    spentMonthUsd: 0,
    planShareUsedPct: 0,
    lastActivityAt: nowIso(),
    createdAt: nowIso(),
    archivedAt: null,
  };
}

export const LEAD_TITLE = "Project lead";

/** Reads and writes that both the owner's commands and the bots' own work go through. */
export function createOps(store: Store) {
  const snap = () => store.snapshot();
  const emit = (...events: OpsEvent[]) => store.emit(...events);

  const botById = (id: string | null | undefined) => (id ? snap().bots.find((b) => b.id === id) : undefined);
  const projectById = (id: string | null | undefined) => (id ? snap().projects.find((p) => p.id === id) : undefined);
  /** The chat that runs a project. */
  function leadOf(projectId: string | null | undefined): Bot | undefined {
    const lead = botById(projectById(projectId)?.leadId);
    return lead?.archivedAt ? undefined : lead;
  }
  const isLead = (bot: Bot) => projectById(bot.projectId)?.leadId === bot.id;
  const directorName = () => botById(DIRECTOR_ID)?.name ?? "Director";
  const liveSubchats = (chatId: string) =>
    snap().bots.filter((b) => b.kind === "subchat" && !b.archivedAt && b.parentId === chatId);
  /** Whether the bot is waiting for the owner to answer a card it raised. */
  const awaitsOwner = (botId: string) => snap().cards.some((c) => c.status === "pending" && (c.raisedById ?? c.botId) === botId);
  /** A chat and its live sub-chats, or just the bot. */
  const family = (bot: Bot) => [bot, ...(bot.kind === "chat" ? liveSubchats(bot.id) : [])];

  function setState(botId: string, state: BotState, currentAction: string | null) {
    emit({ type: "bot_state", botId, state, currentAction });
  }

  function setGoal(botId: string, goal: Goal | null) {
    const bot = botById(botId);
    if (bot) emit({ type: "bot_upsert", bot: { ...bot, goal } });
  }

  function touch(botId: string | null, projectId: string | null = botById(botId)?.projectId ?? null) {
    const at = nowIso();
    const bot = botById(botId);
    if (bot) emit({ type: "bot_upsert", bot: { ...bot, lastActivityAt: at } });
    const parent = botById(bot?.parentId);
    if (parent) emit({ type: "bot_upsert", bot: { ...parent, lastActivityAt: at } });
    const project = projectById(projectId);
    if (project) emit({ type: "project_upsert", project: { ...project, lastActivityAt: at } });
  }

  function record(kind: ActivityEntry["kind"], actor: string, projectId: string | null, botId: string | null, text: string) {
    emit({ type: "activity", entry: { id: nid("ac"), at: nowIso(), kind, actor, projectId, botId, text } });
  }

  function post(message: Message) {
    emit({ type: "message_upsert", message });
  }

  function eventMessage(threadId: string, text: string, tone: "muted" | "good" | "warn" = "muted") {
    post({ id: nid("m"), kind: "event", threadId, text, tone, createdAt: nowIso() });
  }

  function showCard(card: Card) {
    emit({ type: "card_upsert", card });
    post({ id: nid("m"), kind: "card", threadId: card.botId, botId: card.botId, cardId: card.id, createdAt: nowIso() });
  }

  /** An agent's card belongs to the agent; anything else belongs to its project. */
  function ruleScope(botId: string, projectId: string | null) {
    return botById(botId)?.kind === "agent" ? { projectId: null, agentId: botId } : { projectId, agentId: null };
  }

  /** Lets a project or an agent use an account, or takes that away. Only ever on the owner's word. */
  function setGranted(connectionId: string, targetId: string, granted: boolean) {
    const connection = snap().connections.find((c) => c.id === connectionId);
    const project = projectById(targetId);
    const agent = botById(targetId);
    const name = project?.name ?? agent?.name;
    if (!connection || !name) return;
    const grantedTo = granted ? [...new Set([...connection.grantedTo, targetId])] : connection.grantedTo.filter((id) => id !== targetId);
    emit({ type: "connection_upsert", connection: { ...connection, grantedTo } });
    record("safety", "You", project?.id ?? null, agent?.id ?? null, `${granted ? "Granted" : "Removed"} ${connection.label} ${granted ? "to" : "from"} ${name}`);
  }

  /** Close off whatever a cut-off turn left half done. */
  function settleThread(botId: string) {
    for (const message of snap().threads.filter((m) => m.threadId === botId)) {
      if (message.kind === "text" && message.streaming) post({ ...message, streaming: false });
      if (message.kind === "tool" && message.call.status === "running") {
        post({ ...message, call: { ...message.call, status: "error", output: "Cut off" } });
      }
    }
  }

  /** Why a bot can't run right now, or null when it can. */
  function holdReason(bot: Bot): string | null {
    const project = projectById(bot.projectId);
    if (bot.archivedAt || project?.status === "archived") return "This is archived and read-only. Reopen it to carry on.";
    if (snap().workspace.stopped) return "Everything is stopped. This will be picked up when you resume.";
    if (bot.paused || botById(bot.parentId)?.paused) return "This is paused. It will pick this up when you resume it.";
    if (project?.paused) return "This project is paused. It will pick this up when you resume it.";
    if (project?.localOffline) return `${project.localMachine?.name ?? "Your computer"} is offline. This waits until it is back.`;
    return null;
  }

  function addWorkItem(input: Pick<WorkItem, "title" | "projectId" | "assigneeId" | "addedBy"> & Partial<WorkItem>): WorkItem {
    const item: WorkItem = { id: nid("w"), status: "queued", createdAt: nowIso(), updatedAt: nowIso(), ...input };
    emit({ type: "work_item_upsert", item });
    return item;
  }

  function makeProject(input: CreateProjectInput, actor: string): Project {
    const repo = input.repo?.trim() || null;
    const project: Project = {
      id: claimId("p", input.id, snap().projects),
      name: input.name.trim() || "New project",
      color: colorAt(snap().projects.length * 3),
      leadId: null,
      brief: input.brief?.trim() ?? "",
      repo,
      localFolder: null,
      localMachine: null,
      localOffline: false,
      status: "active",
      paused: false,
      pinned: false,
      priority: "normal",
      secrets: [],
      budgetMonthlyUsd: null,
      planShareLimitPct: null,
      spentMonthUsd: 0,
      planShareUsedPct: 0,
      lastActivityAt: nowIso(),
      createdAt: nowIso(),
    };
    emit({ type: "project_upsert", project });
    record("project", actor, project.id, null, `Created project ${project.name}`);
    makeLead(project.id);
    return projectById(project.id)!;
  }

  /** Puts a new chat in charge of a project. */
  function makeLead(projectId: string, like: Partial<Bot> = {}): Bot {
    const project = projectById(projectId)!;
    const base = newBot({
      id: nid("c"),
      kind: "chat",
      name: "Lead",
      title: LEAD_TITLE,
      projectId,
      color: project.color,
      icon: "flag",
      model: newestClaude(snap().claudeModels, "opus"),
      effort: null,
      instructions: "",
    });
    const lead = { ...base, ...like };
    emit({ type: "bot_upsert", bot: lead }, { type: "project_upsert", project: { ...project, leadId: lead.id } });
    return lead;
  }

  /** The project's lead. One from before projects had leads gets its oldest open chat. */
  function ensureLead(projectId: string): Bot {
    const lead = leadOf(projectId);
    if (lead) return lead;
    const [oldest] = snap().bots.filter((bot) => bot.kind === "chat" && !bot.projectAgent && !bot.archivedAt && bot.projectId === projectId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (!oldest) return makeLead(projectId);
    emit({ type: "project_upsert", project: { ...projectById(projectId)!, leadId: oldest.id } });
    return oldest;
  }

  /** Makes the chat. The caller hands it its first message. */
  function makeChat(input: StartChatInput, actor: string): Bot {
    const project = projectById(input.projectId);
    if (project?.status === "parked") emit({ type: "project_upsert", project: { ...project, status: "active" } });
    const chat = newBot({
      id: claimId("c", input.id, snap().bots),
      kind: "chat",
      name: titleFrom(input.firstMessage),
      title: short(input.firstMessage.replace(/\s+/g, " ").trim(), 90),
      projectId: project?.id ?? null,
      color: project?.color ?? colorAt(snap().bots.length),
      icon: "message-square",
      model: input.model ?? newestClaude(snap().claudeModels, "opus"),
      effort: input.effort ?? null,
      instructions: "",
    });
    if (input.goal) chat.goal = newGoal(input.firstMessage);
    emit({ type: "bot_upsert", bot: chat });
    record("action", actor, chat.projectId, chat.id, `Started the chat ${chat.name}`);
    return chat;
  }

  function makeAgent(input: CreateAgentInput, actor: string): Bot {
    const project = projectById(input.projectId ?? null);
    if (input.projectId && (!project || project.status === "archived")) throw new Error("That project is gone or archived.");
    if (project?.status === "parked") emit({ type: "project_upsert", project: { ...project, status: "active" } });
    const template = snap().templates.find((t) => t.id === input.templateId);
    const title = input.title.trim() || template?.title || "Agent";
    const agent = newBot({
      id: claimId("b", input.id, snap().bots),
      ...(project ? { kind: "chat", projectAgent: true } : { kind: "agent" }),
      name: input.name.trim() || template?.name || "New agent",
      title,
      projectId: project?.id ?? null,
      color: input.color ?? colorAt(snap().bots.filter((b) => b.kind === "agent" || b.projectAgent).length * 3 + 2),
      icon: input.icon ?? template?.icon ?? iconFor(title),
      model: input.model ?? template?.model ?? newestClaude(snap().claudeModels, "opus"),
      effort: input.effort === undefined ? template?.effort : input.effort,
      instructions: input.instructions ?? template?.instructions ?? "",
    });
    emit({ type: "bot_upsert", bot: agent });
    record("agent", actor, agent.projectId, agent.id, `Created the agent ${agent.name}${project ? ` in ${project.name}` : ""}`);
    return agent;
  }

  /** Who a bot can ask by name: the lead and the agents of its own project first, then the permanent agents. */
  function agentsFor(from: Bot): Bot[] {
    const others = snap().bots.filter((bot) => !bot.archivedAt && bot.id !== from.id);
    const own = from.projectId ? others.filter((bot) => bot.projectId === from.projectId && (bot.projectAgent || isLead(bot))) : [];
    return [...own, ...others.filter((bot) => bot.kind === "agent")];
  }

  /** When a schedule in plain words next comes round. Throws, in words for the owner, when it can't be read. */
  function nextRunOf(words: string): string {
    const schedule = parseSchedule(words);
    if (!schedule) throw new Error(`"${words}" is not a schedule this understands. Try "Every weekday at 7:30" or "Mondays at 9:00".`);
    return nextRun(schedule, new Date(), snap().workspace.profile.timeZone).toISOString();
  }

  function addRoutine(input: CreateRoutineInput): Routine {
    const schedule = input.schedule.trim();
    const routine: Routine = {
      id: nid("rt"),
      projectId: input.projectId,
      agentId: input.agentId,
      name: input.name.trim() || "New routine",
      schedule,
      paused: false,
      lastRunAt: null,
      nextRunAt: nextRunOf(schedule),
    };
    emit({ type: "routine_upsert", routine });
    return routine;
  }

  return {
    makeProject,
    makeChat,
    makeLead,
    ensureLead,
    leadOf,
    isLead,
    makeAgent,
    agentsFor,
    nextRunOf,
    addRoutine,
    snap,
    emit,
    /** Tells of every event after it has been applied. */
    watch: (listener: (events: OpsEvent[]) => void) => store.subscribe((events) => listener(events)),
    botById,
    projectById,
    directorName,
    liveSubchats,
    awaitsOwner,
    family,
    setState,
    setGoal,
    touch,
    record,
    post,
    eventMessage,
    showCard,
    ruleScope,
    setGranted,
    settleThread,
    holdReason,
    addWorkItem,
  };
}
export type Ops = ReturnType<typeof createOps>;
