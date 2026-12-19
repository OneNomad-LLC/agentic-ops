import type { OpsEvent } from "./events";
import type { Snapshot } from "./model";

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index === -1) return [...list, item];
  const next = list.slice();
  next[index] = item;
  return next;
}

const without = <T extends { id: string }>(list: T[], id: string): T[] => list.filter((entry) => entry.id !== id);

export function applyEvents(snapshot: Snapshot, events: readonly OpsEvent[]): Snapshot {
  let s = snapshot;
  for (const ev of events) {
    switch (ev.type) {
      case "workspace":
        s = { ...s, workspace: ev.workspace };
        break;
      case "agent_upsert":
        s = { ...s, agents: upsert(s.agents, ev.agent) };
        break;
      case "agent_state":
        s = {
          ...s,
          agents: s.agents.map((agent) =>
            agent.id === ev.agentId ? { ...agent, state: ev.state, currentAction: ev.currentAction } : agent,
          ),
        };
        break;
      case "project_upsert":
        s = { ...s, projects: upsert(s.projects, ev.project) };
        break;
      case "team_upsert":
        s = { ...s, teams: upsert(s.teams, ev.team) };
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
        s = { ...s, threads: s.threads.filter((message) => message.threadId !== ev.threadId) };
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
      case "connection_upsert":
        s = { ...s, connections: upsert(s.connections, ev.connection) };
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
      case "learning_removed":
        s = { ...s, director: { ...s.director, learnings: without(s.director.learnings, ev.id) } };
        break;
    }
  }
  return s;
}
