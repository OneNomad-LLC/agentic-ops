import type { Bot } from "@agentic-ops/shared";
import { DIRECTOR_ID } from "./initial";
import { newGoal, nid, nowIso, type Ops } from "./ops";
import type { Runtime } from "./types";

type Reach = Pick<Runtime, "deliver" | "stop" | "unanswered">;

/** Puts away a chat or an agent, with its sub-chats. Its conversation stays readable, and whoever waited for its answer hears that none will come. */
export function archiveBot(ops: Ops, runtime: Pick<Reach, "stop" | "unanswered">, bot: Bot, actor: string) {
  const members = ops.family(bot);
  for (const { id } of members) {
    runtime.stop(id);
    ops.settleThread(id);
    const current = ops.botById(id);
    if (current) ops.emit({ type: "bot_upsert", bot: { ...current, state: "idle", currentAction: null, archivedAt: nowIso() } });
    runtime.unanswered(id);
  }
  const ids = new Set(members.map((member) => member.id));
  for (const card of ops.snap().cards) {
    if (card.kind === "info" || card.status !== "pending") continue;
    if (ids.has(card.botId) || ids.has(card.raisedById ?? "")) ops.emit({ type: "card_upsert", card: { ...card, status: "expired" } });
  }
  ops.record(bot.kind === "agent" || bot.projectAgent ? "agent" : "action", actor, bot.projectId, bot.id, `Archived ${bot.name}`);
}

/** Gives a project a lead with an empty memory in place of one that is stuck. All that is the project's stays. */
export function restartLead(ops: Ops, runtime: Reach, old: Bot, firstMessage: string, actor: string): Bot {
  const { name, color, icon, model, effort, instructions, pinned } = old;
  const lead = ops.makeLead(old.projectId!, { name, color, icon, model, effort, instructions, pinned, goal: old.goal && old.goal.status !== "done" ? newGoal(firstMessage) : null });
  archiveBot(ops, runtime, old, actor);
  ops.post({ id: nid("m"), kind: "text", threadId: lead.id, author: "director", botId: DIRECTOR_ID, text: firstMessage, createdAt: nowIso(), streaming: false });
  runtime.deliver(lead.id, `You take over from the lead before you, whose conversation got stuck. Read the notes and the board first, and use search_chats for what was said.\n\nFrom the Director, for the owner:\n${firstMessage}`);
  return lead;
}
