import {
  CONNECTION_KINDS,
  type Bot,
  type OpsBackend,
} from "@agentic-ops/shared";
import { DIRECTOR_ID } from "./initial";
import { nid, nowIso, type Ops } from "./ops";
import type { Cards } from "./cards";
import type { Director } from "./director";
import type { Runtime, Store } from "./types";

const FREEZE_LABELS = ["Paused", "Stopped", "Archived"];

export function createEngine(store: Store, ops: Ops, cards: Cards, runtime: Runtime, director: Director): OpsBackend {
  const { snap, emit, botById, projectById, directorName, family } = ops;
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
    runtime.retry();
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

    decideCard: cards.decide,

    removeRule(ruleId) {
      const rule = snap().rules.find((r) => r.id === ruleId);
      emit({ type: "rule_removed", id: ruleId });
      if (rule) record("rule", "You", rule.projectId, rule.agentId, `Removed the rule ${rule.label}`);
    },

    createProject(input) {
      return { id: ops.makeProject(input, "You").id };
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
      const chat = ops.makeChat(input, "You");
      deliver(chat, input.firstMessage);
      return { id: chat.id };
    },

    createAgent(input) {
      return { id: ops.makeAgent(input, "You").id };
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
      const routine = ops.addRoutine({ projectId: project?.id ?? null, agentId: agent?.id ?? null, name: input.name, schedule: input.schedule });
      if (agent) eventMessage(agent.id, `You set up a routine: ${routine.name} (${routine.schedule})`);
      record(agent ? "agent" : "project", "You", routine.projectId, routine.agentId, `Set up the routine ${routine.name} for ${agent?.name ?? project?.name}`);
    },

    setRoutinePaused(routineId, paused) {
      const routine = snap().routines.find((r) => r.id === routineId);
      if (!routine) return;
      emit({
        type: "routine_upsert",
        routine: { ...routine, paused, nextRunAt: paused ? null : ops.nextRunOf(routine.schedule) },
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
      director.reschedule();
    },

    runDirectorScan: director.scan,
    pingDirector: () => director.wake("ping"),

    updateDirectorSettings(patch) {
      const prev = snap().director.settings;
      const settings = { ...prev, ...patch };
      emit({ type: "director_settings", settings });
      if (settings.enabled !== prev.enabled) {
        record("director", "You", null, DIRECTOR_ID, `Turned ${directorName()} ${settings.enabled ? "on" : "off"}`);
      }
      director.reschedule();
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
