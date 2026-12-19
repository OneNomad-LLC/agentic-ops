import { randomUUID } from "node:crypto";
import {
  CONNECTION_KINDS,
  type ActivityEntry,
  type Bot,
  type BotIcon,
  type BotState,
  type Card,
  type CreateProjectInput,
  type Message,
  type OpsBackend,
  type OpsEvent,
  type Project,
  type StartChatInput,
} from "@agentic-ops/shared";
import { DIRECTOR_ID, PALETTE } from "./initial";
import type { Runtime, Store } from "./types";

const DAY = 24 * 3_600_000;
const CHAT_MODEL = "claude-opus-5-5";
const FREEZE_LABELS = ["Paused", "Stopped", "Archived"];

const nid = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const claimId = (prefix: string, wanted: string | undefined, taken: { id: string }[]) =>
  wanted && !taken.some((entry) => entry.id === wanted) ? wanted : nid(prefix);
const nowIso = () => new Date().toISOString();

const colorAt = (index: number) => PALETTE[index % PALETTE.length] ?? "#7c83f5";

const TRAILING = new Set(["a", "an", "the", "for", "with", "to", "of", "and", "in", "on", "at", "my", "our", "that", "from"]);

function titleFrom(message: string): string {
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

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function iconFor(role: string): BotIcon {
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

function newBot(base: Pick<Bot, "id" | "kind" | "name" | "title" | "projectId" | "color" | "icon" | "model" | "instructions">): Bot {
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

export function createEngine(store: Store, runtime: Runtime): OpsBackend {
  /** Messages held while a bot can't run. */
  const queued = new Map<string, string[]>();
  /** What each bot was doing when it was paused or stopped, so resuming puts it back. */
  const frozen = new Map<string, { state: BotState; currentAction: string | null }>();

  const snap = () => store.snapshot();
  const emit = (...events: OpsEvent[]) => store.emit(...events);

  const botById = (id: string | null | undefined) => (id ? snap().bots.find((b) => b.id === id) : undefined);
  const projectById = (id: string | null | undefined) => (id ? snap().projects.find((p) => p.id === id) : undefined);
  const directorName = () => botById(DIRECTOR_ID)?.name ?? "Director";
  const liveSubchats = (chatId: string) =>
    snap().bots.filter((b) => b.kind === "subchat" && !b.archivedAt && b.parentId === chatId);
  const pendingOwn = (botId: string) =>
    snap().cards.some((c) => c.status === "pending" && c.botId === botId && !c.raisedById);
  /** A chat and its live sub-chats, or just the bot. */
  const family = (bot: Bot) => [bot, ...(bot.kind === "chat" ? liveSubchats(bot.id) : [])];

  function setState(botId: string, state: BotState, currentAction: string | null) {
    emit({ type: "bot_state", botId, state, currentAction });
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
    if (bot.paused) return "This is paused. It will pick this up when you resume it.";
    if (project?.paused) return "This project is paused. It will pick this up when you resume it.";
    if (project?.localOffline) return "Your machine is offline. This waits until it is back.";
    return null;
  }

  function freeze(bots: Bot[], label: string) {
    runtime.freeze(bots.map((b) => b.id));
    for (const { id } of bots) {
      const bot = botById(id);
      if (!bot || (bot.state !== "thinking" && bot.state !== "working")) continue;
      settleThread(id);
      if (!frozen.has(id)) frozen.set(id, { state: bot.state, currentAction: bot.currentAction });
      setState(id, "idle", label);
    }
  }

  function thaw(bots: Bot[]) {
    const free = bots.flatMap(({ id }) => {
      const bot = botById(id);
      return bot && !holdReason(bot) ? [bot] : [];
    });
    for (const bot of free) {
      const before = frozen.get(bot.id);
      frozen.delete(bot.id);
      // A turn was cut off, so only a sub-chat goes back to what it was doing.
      if (before && bot.kind === "subchat") setState(bot.id, before.state, before.currentAction);
      else if (before || (bot.state === "idle" && FREEZE_LABELS.includes(bot.currentAction ?? ""))) setState(bot.id, "idle", null);
    }
    runtime.thaw(free.map((b) => b.id));
    for (const { id } of free) drain(id);
  }

  function drain(botId: string) {
    const texts = queued.get(botId) ?? [];
    queued.delete(botId);
    for (const text of texts) runtime.deliver(botId, text);
  }

  /** The owner's words in a thread: queue them or run them. */
  function deliver(bot: Bot, text: string) {
    post({
      id: nid("m"),
      kind: "text",
      threadId: bot.id,
      author: "user",
      botId: null,
      text,
      createdAt: nowIso(),
      streaming: false,
    });
    touch(bot.id);
    const hold = holdReason(bot);
    if (!hold) {
      runtime.deliver(bot.id, text);
      return;
    }
    if (!bot.archivedAt) queued.set(bot.id, [...(queued.get(bot.id) ?? []), text]);
    eventMessage(bot.id, hold, "warn");
  }

  function makeProject(input: CreateProjectInput): Project {
    const repo = input.repo?.trim() || null;
    const project: Project = {
      id: claimId("p", input.id, snap().projects),
      name: input.name.trim() || "New project",
      color: colorAt(snap().projects.length * 3),
      brief: input.brief?.trim() ?? "",
      repo,
      localFolder: repo && /^[~/]/.test(repo) ? repo : null,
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
    record("project", "You", project.id, null, `Created project ${project.name}`);
    return project;
  }

  function openChat(input: StartChatInput): Bot {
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
      model: input.model ?? CHAT_MODEL,
      instructions: "",
    });
    emit({ type: "bot_upsert", bot: chat });
    record("action", "You", chat.projectId, chat.id, `Started the chat ${chat.name}`);
    deliver(chat, input.firstMessage);
    return chat;
  }

  function logDirectorNotReady() {
    if (snap().workspace.stopped) return;
    emit({
      type: "director_log",
      entry: {
        id: nid("dl"),
        at: nowIso(),
        subject: directorName(),
        action: "skipped",
        reason: "The Director starts working in Phase 2.",
      },
    });
  }

  return {
    snapshot: snap,

    subscribe(listener) {
      return store.subscribe((events) => listener(events));
    },

    sendMessage(botId, text) {
      const bot = botById(botId);
      if (!bot || bot.kind === "subchat") return;
      deliver(bot, text);
    },

    stopTurn(botId) {
      if (!botById(botId)) return;
      runtime.stop(botId);
      queued.delete(botId);
      frozen.delete(botId);
      settleThread(botId);
      setState(botId, "idle", null);
      eventMessage(botId, "Stopped by you.", "warn");
    },

    decideCard(cardId, decision, options = {}) {
      const card = snap().cards.find((c) => c.id === cardId);
      if (!card || card.kind === "info" || card.status !== "pending") return;
      const bot = botById(card.botId);
      const approved = decision === "approved";
      const edited = approved && options.editedPayload !== undefined;
      const always = approved && Boolean(options.always) && card.action !== "crossing";
      const common = { status: decision, decidedAt: nowIso(), note: options.note ?? null, edited };
      const updated: Card =
        card.kind === "approval"
          ? { ...card, ...common, payload: edited ? (options.editedPayload ?? card.payload) : card.payload }
          : { ...card, ...common, body: edited ? (options.editedPayload ?? card.body) : card.body };
      emit({ type: "card_upsert", card: updated });
      record("approval", "You", card.projectId, card.botId, `${approved ? (edited ? "Edited and approved" : "Approved") : "Rejected"}: ${card.title}`);

      if (always) {
        const rule = {
          id: nid("r"),
          ...ruleScope(card.botId, card.projectId),
          action: card.action,
          label: card.title,
          uses: 0,
          createdAt: nowIso(),
        };
        emit({ type: "rule_upsert", rule });
        record("rule", "You", card.projectId, card.botId, `Set a standing rule: always allow "${card.title}"`);
      }

      if (!bot) return;
      const label = approved
        ? `Approved${edited ? " with your edits" : ""}${always ? ", and always allowed from now on" : ""}.`
        : `Rejected${options.note ? `: "${options.note}"` : "."}`;
      eventMessage(bot.id, label, approved ? "good" : "warn");
      if (approved) eventMessage(bot.id, "The action will run once that part is built.");
      if (bot.state === "waiting" && !pendingOwn(bot.id)) setState(bot.id, "idle", null);
    },

    removeRule(ruleId) {
      const rule = snap().rules.find((r) => r.id === ruleId);
      emit({ type: "rule_removed", id: ruleId });
      if (rule) record("rule", "You", rule.projectId, rule.agentId, `Removed the rule ${rule.label}`);
    },

    createProject(input) {
      return { id: makeProject(input).id };
    },

    updateProject(projectId, patch) {
      const project = projectById(projectId);
      if (!project) return;
      emit({ type: "project_upsert", project: { ...project, ...patch } });
      const changed = <K extends keyof typeof patch>(key: K) => patch[key] !== undefined && patch[key] !== project[key];
      const bots = () =>
        snap().bots.filter((b) => b.projectId === projectId && (b.kind === "chat" || b.kind === "subchat") && !b.archivedAt);
      if (changed("pinned")) record("project", "You", projectId, null, `${patch.pinned ? "Pinned" : "Unpinned"} ${project.name}`);
      if (changed("paused")) {
        record("safety", "You", projectId, null, `${patch.paused ? "Paused" : "Resumed"} ${project.name}`);
        if (patch.paused) freeze(bots(), "Paused");
        else thaw(bots());
      }
      if (changed("status")) {
        const verb = patch.status === "archived" ? "Archived" : patch.status === "parked" ? "Parked" : "Reopened";
        record("project", "You", projectId, null, `${verb} ${project.name}`);
        if (patch.status === "archived") freeze(bots(), "Archived");
        else if (project.status === "archived") thaw(bots());
      }
    },

    addProjectSecret(projectId, service, label) {
      const project = projectById(projectId);
      if (!project) return;
      const secret = { id: nid("sec"), service, label, addedAt: nowIso() };
      emit({ type: "project_upsert", project: { ...project, secrets: [...project.secrets, secret] } });
      record("safety", "You", projectId, null, `Added the ${service} secret ${label} to ${project.name}`);
    },

    removeProjectSecret(projectId, secretId) {
      const project = projectById(projectId);
      const secret = project?.secrets.find((s) => s.id === secretId);
      if (!project || !secret) return;
      emit({ type: "project_upsert", project: { ...project, secrets: project.secrets.filter((s) => s.id !== secretId) } });
      record("safety", "You", projectId, null, `Removed the ${secret.service} secret ${secret.label} from ${project.name}`);
    },

    startChat(input) {
      return { id: openChat(input).id };
    },

    createAgent(input) {
      const template = snap().templates.find((t) => t.id === input.templateId);
      const title = input.title.trim() || template?.title || "Agent";
      const agent = newBot({
        id: claimId("b", input.id, snap().bots),
        kind: "agent",
        name: input.name.trim() || template?.name || "New agent",
        title,
        projectId: null,
        color: input.color ?? colorAt(snap().bots.filter((b) => b.kind === "agent").length * 3 + 2),
        icon: input.icon ?? template?.icon ?? iconFor(title),
        model: input.model ?? template?.model ?? CHAT_MODEL,
        instructions: input.instructions ?? template?.instructions ?? "",
      });
      emit({ type: "bot_upsert", bot: agent });
      record("agent", "You", null, agent.id, `Created the agent ${agent.name}`);
      return { id: agent.id };
    },

    updateBot(botId, patch) {
      const bot = botById(botId);
      if (!bot) return;
      emit({ type: "bot_upsert", bot: { ...bot, ...patch } });
      if (patch.paused !== undefined && patch.paused !== bot.paused) {
        record("safety", "You", bot.projectId, botId, `${patch.paused ? "Paused" : "Resumed"} ${bot.name}`);
        if (patch.paused) freeze(family(bot), "Paused");
        else thaw(family(bot));
      }
    },

    setBotArchived(botId, archived) {
      const bot = botById(botId);
      if (!bot || bot.kind === "director" || Boolean(bot.archivedAt) === archived) return;
      const kind = bot.kind === "agent" ? "agent" : "action";
      if (!archived) {
        emit({ type: "bot_upsert", bot: { ...bot, archivedAt: null, state: "idle", currentAction: null } });
        record(kind, "You", bot.projectId, botId, `Reopened ${bot.name}`);
        return;
      }
      const members = family(bot);
      for (const member of members) {
        runtime.stop(member.id);
        queued.delete(member.id);
        frozen.delete(member.id);
        settleThread(member.id);
        const current = botById(member.id);
        if (current) emit({ type: "bot_upsert", bot: { ...current, state: "idle", currentAction: null, archivedAt: nowIso() } });
      }
      const ids = new Set(members.map((m) => m.id));
      for (const card of snap().cards) {
        if (card.kind === "info" || card.status !== "pending") continue;
        if (ids.has(card.botId) || ids.has(card.raisedById ?? "")) {
          emit({ type: "card_upsert", card: { ...card, status: "expired" } });
        }
      }
      record(kind, "You", bot.projectId, botId, `Archived ${bot.name}`);
    },

    saveAgentAsTemplate(agentId, name) {
      const agent = botById(agentId);
      if (!agent) return;
      const { title, icon, instructions, model } = agent;
      emit({ type: "template_upsert", template: { id: nid("tpl"), name, title, icon, instructions, model } });
    },

    addWorkItem({ projectId, assigneeId, title }) {
      emit({
        type: "work_item_upsert",
        item: {
          id: nid("w"),
          title,
          projectId,
          assigneeId,
          addedBy: "owner",
          status: "queued",
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
      });
      touch(assigneeId, projectId);
    },

    moveWorkItem(itemId, status) {
      const item = snap().workItems.find((w) => w.id === itemId);
      if (!item || item.status === status) return;
      emit({ type: "work_item_upsert", item: { ...item, status, updatedAt: nowIso() } });
      touch(item.assigneeId, item.projectId);
    },

    createRoutine(input) {
      const agent = botById(input.agentId);
      const project = projectById(input.projectId);
      if (Boolean(agent) === Boolean(project) || (agent && agent.kind !== "agent" && agent.kind !== "director")) return;
      const name = input.name.trim() || "New routine";
      const schedule = input.schedule.trim() || "Every day at 9:00";
      emit({
        type: "routine_upsert",
        routine: {
          id: nid("rt"),
          projectId: project?.id ?? null,
          agentId: agent?.id ?? null,
          name,
          schedule,
          paused: false,
          lastRunAt: null,
          nextRunAt: new Date(Date.now() + DAY).toISOString(),
        },
      });
      if (agent) eventMessage(agent.id, `You set up a routine: ${name} (${schedule})`);
      record(agent ? "agent" : "project", "You", project?.id ?? null, agent?.id ?? null, `Set up the routine ${name} for ${agent?.name ?? project?.name}`);
    },

    setRoutinePaused(routineId, paused) {
      const routine = snap().routines.find((r) => r.id === routineId);
      if (!routine) return;
      emit({
        type: "routine_upsert",
        routine: { ...routine, paused, nextRunAt: paused ? null : new Date(Date.now() + DAY).toISOString() },
      });
    },

    removeRoutine(routineId) {
      emit({ type: "routine_removed", id: routineId });
    },

    saveNote(note) {
      const existing = note.id ? snap().notes.find((n) => n.id === note.id) : undefined;
      emit({
        type: "note_upsert",
        note: {
          id: existing?.id ?? nid("n"),
          projectId: note.projectId,
          botId: note.botId,
          title: note.title,
          body: note.body,
          authorId: existing?.authorId ?? null,
          updatedAt: nowIso(),
        },
      });
    },

    removeNote(noteId) {
      emit({ type: "note_removed", id: noteId });
    },

    addConnection(kind) {
      const { label } = CONNECTION_KINDS[kind];
      // Real sign-in to connected accounts is a later phase, so a new one waits on it.
      const signedIn = kind === "browser";
      emit({
        type: "connection_upsert",
        connection: {
          id: nid("cn"),
          kind,
          label,
          account: signedIn ? "built in" : "Not signed in yet",
          status: signedIn ? "connected" : "needs_sign_in",
          enabled: true,
          grantedTo: [],
        },
      });
      record("safety", "You", null, null, `Added ${label}`);
    },

    setConnectionEnabled(connectionId, enabled) {
      const connection = snap().connections.find((c) => c.id === connectionId);
      if (!connection || connection.enabled === enabled) return;
      emit({ type: "connection_upsert", connection: { ...connection, enabled } });
      record("safety", "You", null, null, `${enabled ? "Switched on" : "Switched off"} ${connection.label}`);
    },

    setConnectionGranted(connectionId, targetId, granted) {
      const connection = snap().connections.find((c) => c.id === connectionId);
      const project = projectById(targetId);
      const agent = botById(targetId);
      const name = project?.name ?? agent?.name;
      if (!connection || !name) return;
      const grantedTo = granted
        ? [...new Set([...connection.grantedTo, targetId])]
        : connection.grantedTo.filter((id) => id !== targetId);
      emit({ type: "connection_upsert", connection: { ...connection, grantedTo } });
      record(
        "safety",
        "You",
        project?.id ?? null,
        agent?.id ?? null,
        `${granted ? "Granted" : "Removed"} ${connection.label} ${granted ? "to" : "from"} ${name}`,
      );
    },

    updateWorkspace(patch) {
      const before = snap().workspace;
      emit({ type: "workspace", workspace: { ...before, ...patch } });
      if (patch.stopped === undefined || patch.stopped === before.stopped) return;
      record("safety", "You", null, null, patch.stopped ? "Stopped everything" : "Resumed everything");
      const bots = snap().bots.filter((b) => !b.archivedAt);
      if (patch.stopped) freeze(bots, "Stopped");
      else thaw(bots);
    },

    runDirectorScan: logDirectorNotReady,
    pingDirector: logDirectorNotReady,

    updateDirectorSettings(patch) {
      const prev = snap().director.settings;
      const settings = { ...prev, ...patch };
      emit({ type: "director_settings", settings });
      if (settings.enabled !== prev.enabled) {
        record("director", "You", null, DIRECTOR_ID, `Turned ${directorName()} ${settings.enabled ? "on" : "off"}`);
      }
    },

    resetDirectorChat() {
      runtime.stop(DIRECTOR_ID);
      queued.delete(DIRECTOR_ID);
      frozen.delete(DIRECTOR_ID);
      setState(DIRECTOR_ID, "idle", null);
      emit({ type: "thread_cleared", threadId: DIRECTOR_ID });
      eventMessage(DIRECTOR_ID, "Chat reset. Memory and settings kept.");
      // Open cards stay answerable from the thread.
      for (const card of snap().cards.filter((c) => c.botId === DIRECTOR_ID && c.status === "pending")) showCard(card);
    },
  };
}
