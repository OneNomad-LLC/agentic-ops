import {
  CONNECTION_KINDS,
  withFirst,
  type Bot,
  type OpsBackend,
} from "@agentic-ops/shared";
import { createFreezer } from "./freeze";
import { DIRECTOR_ID } from "./initial";
import type { Machines } from "./machines";
import { newGoal, nid, nowIso, type Ops } from "./ops";
import type { Computers } from "./sandbox/computers";
import type { Cards } from "./cards";
import type { Director } from "./director";
import type { Runtime, Store } from "./types";
import type { Vault } from "./vault";

export function createEngine(store: Store, ops: Ops, cards: Cards, runtime: Runtime, director: Director, vault: Vault, machines: Machines, computers: Computers): OpsBackend {
  const { snap, emit, botById, projectById, directorName, family } = ops;
  const { setState, touch, record, post, eventMessage, showCard, ruleScope, settleThread, holdReason } = ops;

  const { freeze, thaw } = createFreezer(ops, runtime);

  /** Deletes a computer and its folder once nothing works there any more. */
  function erase(id: string, quiet: Promise<unknown>) {
    quiet.then(() => computers.erase(id)).catch((error) => console.error(`Could not delete the computer of ${id}:`, error));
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

    sendMessage(botId, text, goal) {
      const bot = botById(botId);
      if (!bot || bot.kind === "subchat") return;
      if (goal && bot.kind !== "director") ops.setGoal(botId, newGoal(text));
      deliver(bot, text);
    },

    setGoal(botId, action) {
      const bot = botById(botId);
      if (!bot?.goal || bot.kind === "subchat") return;
      if (action === "clear") return ops.setGoal(botId, null);
      ops.setGoal(botId, { ...bot.goal, status: "active", reason: null, rounds: 0, stalls: 0 });
      eventMessage(botId, "Goal taken up again.");
      if (!bot.archivedAt) runtime.deliver(botId, "Carry on with the goal.");
      runtime.retry();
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

    undoChanges(messageId) {
      void runtime.undo(messageId);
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
      if (changed("budgetMonthlyUsd") || changed("planShareLimitPct") || changed("priority")) runtime.recheck();
      if (changed("status")) {
        const verb = patch.status === "archived" ? "Archived" : patch.status === "parked" ? "Parked" : "Reopened";
        record("project", "You", projectId, null, `${verb} ${project.name}`);
        if (patch.status === "archived") freeze(bots(), "Archived");
        else if (project.status === "archived") thaw(bots());
      }
    },

    unlinkFolder: machines.unlink,
    renameMachine: machines.rename,
    removeMachine: machines.remove,

    removeProject(projectId) {
      const project = projectById(projectId);
      if (project?.status !== "archived") return;
      for (const secret of project.secrets) vault.remove(secret.id);
      const botIds = snap().bots.filter((bot) => bot.projectId === projectId).map((bot) => bot.id);
      const quiet = Promise.all(botIds.map(runtime.forget));
      if (project.localMachine) machines.unlink(projectId);
      emit({ type: "project_removed", projectId, botIds });
      record("project", "You", null, null, `Deleted the project ${project.name}`);
      erase(projectId, quiet);
    },

    addProjectSecret() {
      throw new Error("A secret comes in through its own route, with its value.");
    },

    removeProjectSecret(projectId, secretId) {
      const project = projectById(projectId);
      const secret = project?.secrets.find((s) => s.id === secretId);
      if (!project || !secret) return;
      vault.remove(secretId);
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
      if (patch.model || patch.priority || patch.budgetMonthlyUsd !== undefined || patch.planShareLimitPct !== undefined) runtime.recheck();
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

    removeBot(botId) {
      const bot = botById(botId);
      if (!bot?.archivedAt || (bot.kind !== "chat" && bot.kind !== "agent")) return;
      const botIds = snap().bots.filter((entry) => entry.id === botId || entry.parentId === botId).map((entry) => entry.id);
      const quiet = Promise.all(botIds.map(runtime.forget));
      for (const folder of snap().agentFolders.filter((entry) => entry.agentId === botId)) machines.unlink(folder.id);
      emit({ type: "bot_removed", botIds });
      record(bot.kind === "agent" ? "agent" : "action", "You", bot.projectId, null, `Deleted ${bot.kind === "agent" ? "the agent" : "the chat"} ${bot.name}`);
      if (bot.kind === "agent") erase(botId, quiet);
    },

    saveAgentAsTemplate(agentId, name) {
      const agent = botById(agentId);
      if (!agent) return;
      const { title, icon, instructions, model, effort } = agent;
      emit({ type: "template_upsert", template: { id: nid("tpl"), name, title, icon, instructions, model, effort } });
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
      // Anything with a password or key comes in through its own route, once it has been tried.
      if (kind !== "browser" || snap().connections.some((c) => c.kind === kind)) return;
      const { label } = CONNECTION_KINDS[kind];
      emit({ type: "connection_upsert", connection: { id: nid("cn"), kind, label, account: "built in", status: "connected", enabled: true, grantedTo: [] } });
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

    useAccountFirst(accountId) {
      const accounts = snap().aiAccounts;
      const account = accounts.find((entry) => entry.id === accountId);
      if (!account) return;
      emit({ type: "ai_accounts", accounts: withFirst(accounts, accountId) });
      record("safety", "You", null, null, `Put ${account.email ?? "an account"} first for ${account.kind === "claude" ? "Claude" : "ChatGPT"}`);
      runtime.recheck();
    },

    updateWorkspace(patch) {
      const before = snap().workspace;
      emit({ type: "workspace", workspace: { ...before, ...patch } });
      if (patch.stopped === undefined || patch.stopped === before.stopped) return runtime.recheck();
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
      runtime.recheck();
    },

    resetDirectorChat() {
      void runtime.forget(DIRECTOR_ID);
      setState(DIRECTOR_ID, "idle", null);
      emit({ type: "thread_cleared", threadId: DIRECTOR_ID });
      eventMessage(DIRECTOR_ID, "Chat reset. Memory and settings kept.");
      // Open cards stay answerable from the thread.
      for (const card of snap().cards.filter((c) => c.botId === DIRECTOR_ID && c.status === "pending")) showCard(card);
    },
  };
}
