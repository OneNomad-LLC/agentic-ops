import type { OpsEvent } from "./events";
import type { Snapshot } from "./model";

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index === -1) return [...list, item];
  const next = list.slice();
  next[index] = item;
  return next;
}

export function applyEvents(snapshot: Snapshot, events: readonly OpsEvent[]): Snapshot {
  let s = snapshot;
  for (const ev of events) {
    switch (ev.type) {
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
      case "business_upsert":
        s = { ...s, businesses: upsert(s.businesses, ev.business) };
        break;
      case "team_upsert":
        s = { ...s, teams: upsert(s.teams, ev.team) };
        break;
      case "work_item_upsert":
        s = { ...s, workItems: upsert(s.workItems, ev.item) };
        break;
      case "card_upsert":
        s = { ...s, cards: upsert(s.cards, ev.card) };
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
        s = {
          ...s,
          director: { ...s.director, learnings: s.director.learnings.filter((l) => l.id !== ev.learningId) },
        };
        break;
      case "thread_cleared":
        s = { ...s, threads: s.threads.filter((message) => message.threadId !== ev.threadId) };
        break;
    }
  }
  return s;
}