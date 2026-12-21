import {
  CONNECTION_KINDS,
  type Bot,
  type Card,
  type CreateProjectInput,
  type OpsBackend,
  type Project,
  type StartChatInput,
} from "@agentic-ops/shared";
import { DIRECTOR_ID } from "./initial";
import { claimId, colorAt, iconFor, newBot, nid, nowIso, short, titleFrom, type Ops } from "./ops";
import type { Runtime, Store } from "./types";

const DAY = 24 * 3_600_000;
const CHAT_MODEL = "claude-opus-5-5";
const FREEZE_LABELS = ["Paused", "Stopped", "Archived"];

export function createEngine(store: Store, ops: Ops, runtime: Runtime): OpsBackend {
  const { snap, emit, botById, projectById, directorName, pendingOwn, family } = ops;
  const { setState, touch, record, post, eventMessage, showCard, ruleScope, settleThread, holdReason } = ops;

  function freeze(bots: Bot[], label: string) {
    runtime.freeze(bots.map((b) => b.id));
    for (const { id } of bots) {
      const bot = botById(id);
      if (!bot || (bot.state !== "thinking" && bot.state !== "working")) continue;
      settleThread(id);
      setState(id, "idle", label);
    }
  }

  function thaw(bots: Bot[]) {
    const free = bots.flatMap(({ id }) => {
      const bot = botById(id);
      return bot && !holdReason(bot) ? [bot] : [];
    });
    for (const bot of free) {
      if (bot.state === "idle" && FREEZE_LABELS.includes(bot.currentAction ?? "")) setState(bot.id, "idle", null);
    }
    runtime.thaw();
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
    if (hold) eventMessage(bot.id, hold, "warn");
    // The runtime holds on to it until the bot can run.
    if (!bot.archivedAt) runtime.deliver(bot.id, text);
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
      const bot = botById(botId);
      if (!bot) return;
      if (bot.kind === "subchat") return runtime.dismiss(botId);
      runtime.stop(botId);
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
      ops.addWorkItem({ title, projectId, assigneeId, addedBy: "owner" });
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
      runtime.forget(DIRECTOR_ID);
      setState(DIRECTOR_ID, "idle", null);
      emit({ type: "thread_cleared", threadId: DIRECTOR_ID });
      eventMessage(DIRECTOR_ID, "Chat reset. Memory and settings kept.");
      // Open cards stay answerable from the thread.
      for (const card of snap().cards.filter((c) => c.botId === DIRECTOR_ID && c.status === "pending")) showCard(card);
    },
  };
}
