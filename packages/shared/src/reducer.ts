import type { OpsEvent } from "./events";
import { ACTIVITY, DIRECTOR_LOG, type Snapshot, type UsageRow } from "./model";

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index === -1) return [...list, item];
  const next = list.slice();
  next[index] = item;
  return next;
}

const without = <T extends { id: string }>(list: T[], id: string): T[] => list.filter((entry) => entry.id !== id);

const sameUse = (a: UsageRow, b: UsageRow) => a.date === b.date && a.botId === b.botId && a.projectId === b.projectId && a.model === b.model;

const forget = (earlier: Snapshot["earlier"], lists: string[]) => Object.fromEntries(Object.entries(earlier).filter(([list]) => !lists.includes(list)));

function trim(s: Snapshot, { list, upTo, count }: { list: string; upTo: string; count: number }): Snapshot {
  const earlier = { ...s.earlier, [list]: (s.earlier[list] ?? 0) + count };
  // These two are kept newest first.
  const rest = <T extends { id: string }>(entries: T[]) => entries.slice(0, entries.findIndex((entry) => entry.id === upTo));
  if (list === ACTIVITY) return { ...s, earlier, activity: rest(s.activity) };
  if (list === DIRECTOR_LOG) return { ...s, earlier, directorLog: rest(s.directorLog) };
  const end = s.threads.findIndex((message) => message.id === upTo);
  return { ...s, earlier, threads: s.threads.filter((message, i) => message.threadId !== list || i > end) };
}

const revoke = (s: Snapshot, ids: Set<string>): Snapshot["connections"] =>
  s.connections.map((entry) => (entry.grantedTo.some((id) => ids.has(id)) ? { ...entry, grantedTo: entry.grantedTo.filter((id) => !ids.has(id)) } : entry));

function removeBots(s: Snapshot, botIds: string[]): Snapshot {
  const ids = new Set(botIds);
  const other = (id: string | null | undefined) => !id || !ids.has(id);
  return {
    ...s,
    bots: s.bots.filter((bot) => other(bot.id)),
    agentFolders: s.agentFolders.filter((folder) => other(folder.agentId)),
    threads: s.threads.filter((message) => other(message.threadId)),
    earlier: forget(s.earlier, botIds),
    notes: s.notes.filter((note) => other(note.botId)),
    files: s.files.filter((file) => other(file.botId)),
    routines: s.routines.filter((routine) => other(routine.agentId)),
    rules: s.rules.filter((rule) => other(rule.agentId)),
    cards: s.cards.filter((card) => other(card.botId) && other(card.raisedById)),
    // The project still has the work, only nobody is on it.
    workItems: s.workItems.flatMap((item) => (other(item.assigneeId) ? [item] : item.projectId ? [{ ...item, assigneeId: null }] : [])),
    connections: revoke(s, ids),
  };
}

function removeProject(s: Snapshot, projectId: string): Snapshot {
  const other = (entry: { projectId: string | null }) => entry.projectId !== projectId;
  return {
    ...s,
    projects: s.projects.filter((project) => project.id !== projectId),
    notes: s.notes.filter(other),
    files: s.files.filter(other),
    routines: s.routines.filter(other),
    rules: s.rules.filter(other),
    cards: s.cards.filter(other),
    workItems: s.workItems.filter(other),
    connections: revoke(s, new Set([projectId])),
  };
}

export function applyEvents(snapshot: Snapshot, events: readonly OpsEvent[]): Snapshot {
  let s = snapshot;
  for (const ev of events) {
    switch (ev.type) {
      case "workspace":
        s = { ...s, workspace: ev.workspace };
        break;
      case "bot_upsert":
        s = { ...s, bots: upsert(s.bots, ev.bot) };
        break;
      case "bot_state":
        s = {
          ...s,
          bots: s.bots.map((bot) => (bot.id === ev.botId ? { ...bot, state: ev.state, currentAction: ev.currentAction } : bot)),
        };
        break;
      case "project_upsert":
        s = { ...s, projects: upsert(s.projects, ev.project) };
        break;
      case "machine_upsert":
        s = { ...s, machines: upsert(s.machines, ev.machine) };
        break;
      case "machine_removed":
        s = { ...s, machines: without(s.machines, ev.id) };
        break;
      case "agent_folder_upsert":
        s = { ...s, agentFolders: upsert(s.agentFolders, ev.folder) };
        break;
      case "agent_folder_removed":
        s = { ...s, agentFolders: without(s.agentFolders, ev.id) };
        break;
      case "template_upsert":
        s = { ...s, templates: upsert(s.templates, ev.template) };
        break;
      case "work_item_upsert":
        s = { ...s, workItems: upsert(s.workItems, ev.item) };
        break;
      case "routine_upsert":
        s = { ...s, routines: upsert(s.routines, ev.routine) };
        break;
      case "routine_removed":
        s = { ...s, routines: without(s.routines, ev.id) };
        break;
      case "card_upsert":
        s = { ...s, cards: upsert(s.cards, ev.card) };
        break;
      case "rule_upsert":
        s = { ...s, rules: upsert(s.rules, ev.rule) };
        break;
      case "rule_removed":
        s = { ...s, rules: without(s.rules, ev.id) };
        break;
      case "message_upsert":
        s = { ...s, threads: upsert(s.threads, ev.message) };
        break;
      case "text_delta":
        s = {
          ...s,
          threads: s.threads.map((message) =>
            message.id === ev.messageId && message.kind === "text" ? { ...message, text: message.text + ev.text } : message,
          ),
        };
        break;
      case "thread_cleared":
        s = { ...s, threads: s.threads.filter((message) => message.threadId !== ev.threadId), earlier: forget(s.earlier, [ev.threadId]) };
        break;
      case "trimmed":
        s = trim(s, ev);
        break;
      case "bot_removed":
        s = removeBots(s, ev.botIds);
        break;
      case "project_removed":
        s = removeProject(removeBots(s, ev.botIds), ev.projectId);
        break;
      case "note_upsert":
        s = { ...s, notes: upsert(s.notes, ev.note) };
        break;
      case "note_removed":
        s = { ...s, notes: without(s.notes, ev.id) };
        break;
      case "file_upsert":
        s = { ...s, files: upsert(s.files, ev.file) };
        break;
      case "file_removed":
        s = { ...s, files: without(s.files, ev.id) };
        break;
      case "connection_upsert":
        s = { ...s, connections: upsert(s.connections, ev.connection) };
        break;
      case "connection_removed":
        s = { ...s, connections: without(s.connections, ev.id) };
        break;
      case "claude_models":
        s = { ...s, claudeModels: ev.models, claudeEfforts: ev.efforts };
        break;
      case "ai_provider_upsert":
        s = { ...s, aiProviders: upsert(s.aiProviders, ev.provider) };
        break;
      case "ai_provider_removed":
        s = { ...s, aiProviders: without(s.aiProviders, ev.id) };
        break;
      case "ai_accounts":
        s = { ...s, aiAccounts: ev.accounts };
        break;
      case "plan_status":
        s = { ...s, plan: ev.plan };
        break;
      case "usage_upsert":
        s = { ...s, usage: [...s.usage.filter((row) => !sameUse(row, ev.row)), ev.row] };
        break;
      case "activity":
        s = { ...s, activity: [ev.entry, ...s.activity] };
        break;
      case "director_log":
        s = { ...s, directorLog: [ev.entry, ...s.directorLog] };
        break;
      case "director_settings":
        s = { ...s, director: { ...s.director, settings: ev.settings } };
        break;
      case "director_status":
        s = { ...s, director: { ...s.director, status: ev.status } };
        break;
    }
  }
  return s;
}
