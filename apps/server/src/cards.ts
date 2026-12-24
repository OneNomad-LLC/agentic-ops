import type { Bot, Card, CardAction, DecideCardOptions } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { DIRECTOR_ID } from "./initial";
import { nid, nowIso, type Ops } from "./ops";

const DAY = 24 * 3_600_000;

export type EffectKind = "create_agent" | "crossing" | "grant_account" | "send_email" | "call_service" | "use_server_tool" | "call_with_secret";

/** Does what a card asks for, on the server. Gets the text the owner approved, and says what happened, for the bot. */
export type Effect = (approved: string, data: never, card: Exclude<Card, { kind: "info" }>) => Promise<string> | string;

interface AskBase {
  /** Who is asking. A sub-chat's card shows in its chat. */
  asker: Bot;
  /** Whose conversation shows it, when that is not the asker's. */
  showIn?: Bot;
  action: CardAction;
  title: string;
  summary: string;
  effect: { kind: EffectKind; data: unknown };
}

export type Ask = AskBase &
  ({ kind: "approval"; payload: string; risk: "low" | "medium" | "high" } | { kind: "draft_email"; from: string; to: string; subject: string; body: string });

export interface Cards {
  /** Asks the owner, or goes ahead under a standing rule. Returns what to tell the bot. */
  ask(ask: Ask): Promise<string>;
  decide(cardId: string, decision: "approved" | "rejected", options?: DecideCardOptions): void;
  /** Closes cards nobody answered in time. */
  expire(now: Date): void;
  /** Sets what each kind of card does, and how to reach the bot that asked. */
  connect(effects: Record<EffectKind, Effect>, tell: (botId: string, text: string) => void): void;
}

export const ASKED = "The owner has been asked. You will get a message with the answer. If nothing else is left to do, end your turn.";

/** Approval cards. Bots only propose: what runs is the text on the card, and the server runs it. */
export function createCards(ops: Ops, db: Database): Cards {
  db.exec("CREATE TABLE IF NOT EXISTS card_effects (card_id TEXT PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL)");
  const save = db.prepare("INSERT INTO card_effects (card_id, kind, data) VALUES (?, ?, ?)");
  const find = db.prepare("SELECT kind, data FROM card_effects WHERE card_id = ?");
  const drop = db.prepare("DELETE FROM card_effects WHERE card_id = ?");
  let effects: Record<EffectKind, Effect> | null = null;
  let tell: (botId: string, text: string) => void = () => {};

  const textOf = (card: Exclude<Card, { kind: "info" }>) => (card.kind === "draft_email" ? card.body : card.payload);

  async function perform(card: Exclude<Card, { kind: "info" }>, kind: EffectKind, data: unknown): Promise<{ ok: boolean; result: string }> {
    try {
      if (!effects) throw new Error("Cards are not connected.");
      return { ok: true, result: await effects[kind](textOf(card), data as never, card) };
    } catch (error) {
      console.error(`The card ${card.id} (${kind}) failed:`, error);
      return { ok: false, result: (error as Error).message };
    }
  }

  return {
    connect(given, reach) {
      effects = given;
      tell = reach;
    },

    async ask({ asker, showIn, effect, ...ask }) {
      const holder = showIn ?? ops.botById(asker.parentId) ?? asker;
      const scope = ops.ruleScope(asker.kind === "subchat" ? holder.id : asker.id, asker.projectId);
      const card = {
        ...ask,
        id: nid("k"),
        projectId: asker.projectId,
        botId: holder.id,
        raisedById: holder.id === asker.id ? null : asker.id,
        status: "pending",
        edited: false,
        createdAt: nowIso(),
        expiresAt: new Date(Date.now() + ops.snap().workspace.cardExpiryDays * DAY).toISOString(),
        decidedAt: null,
        note: null,
      } as Exclude<Card, { kind: "info" }>;

      const rule = ops.snap().rules.find((r) => r.action === card.action && r.label === card.title && r.projectId === scope.projectId && r.agentId === scope.agentId);
      if (rule) {
        ops.emit({ type: "rule_upsert", rule: { ...rule, uses: rule.uses + 1 } });
        const { ok, result } = await perform(card, effect.kind, effect.data);
        ops.eventMessage(holder.id, ok ? `Allowed by your rule: ${rule.label}` : `Allowed by your rule, but it failed: ${result}`, ok ? "good" : "warn");
        ops.record("rule", asker.name, card.projectId, holder.id, `${card.title} ran under the rule ${rule.label}`);
        return ok ? `Allowed by a standing rule of the owner's. ${result}` : `A standing rule allowed it, but it failed: ${result}`;
      }
      save.run(card.id, effect.kind, JSON.stringify(effect.data));
      ops.showCard(card);
      ops.record("approval", asker.name, card.projectId, holder.id, `Asked: ${card.title}`);
      return ASKED;
    },

    decide(cardId, decision, options = {}) {
      const card = ops.snap().cards.find((c) => c.id === cardId);
      if (!card || card.kind === "info" || card.status !== "pending") return;
      const approved = decision === "approved";
      const text = options.editedPayload?.trim() ? options.editedPayload : null;
      const edited = approved && text !== null;
      const always = approved && Boolean(options.always) && card.action !== "crossing" && card.action !== "access";
      const common = { status: decision, decidedAt: nowIso(), note: options.note ?? null, edited };
      const updated =
        card.kind === "approval"
          ? { ...card, ...common, payload: (approved && text) || card.payload }
          : { ...card, ...common, body: (approved && text) || card.body };
      ops.emit({ type: "card_upsert", card: updated });
      ops.record("approval", "You", card.projectId, card.botId, `${approved ? (edited ? "Edited and approved" : "Approved") : "Rejected"}: ${card.title}`);

      if (always) {
        const holder = card.botId;
        ops.emit({
          type: "rule_upsert",
          rule: { id: nid("r"), ...ops.ruleScope(holder, card.projectId), action: card.action, label: card.title, uses: 0, createdAt: nowIso() },
        });
        ops.record("rule", "You", card.projectId, holder, `Set a standing rule: always allow "${card.title}"`);
      }

      const asker = card.raisedById ?? card.botId;
      const said = approved
        ? `Approved${edited ? " with your edits" : ""}${always ? ", and always allowed from now on" : ""}.`
        : `Rejected${options.note ? `: "${options.note}"` : "."}`;
      ops.eventMessage(card.botId, said, approved ? "good" : "warn");
      const effect = find.get(cardId) as { kind: EffectKind; data: string } | undefined;
      drop.run(cardId);
      if (!approved) {
        const why = options.note ? ` They said: "${options.note}"` : "";
        return tell(asker, `The owner rejected "${card.title}".${why} Do not ask for the same thing again unless something changes.`);
      }
      if (!effect) return;
      void perform(updated, effect.kind, JSON.parse(effect.data)).then(({ ok, result }) => {
        if (!ok) ops.eventMessage(card.botId, `${card.title} did not go through: ${result}`, "warn");
        const edit = edited ? ` They changed it first. What ran was:\n${textOf(updated)}\n` : "";
        // Nobody needs waking for a request that is on its way to someone else.
        if (effect.kind === "crossing" && ok) return;
        tell(asker, `The owner approved "${card.title}".${edit} ${ok ? result : `It failed: ${result}`}`);
      });
    },

    expire(now) {
      for (const card of ops.snap().cards) {
        if (card.kind === "info" || card.status !== "pending" || new Date(card.expiresAt) > now) continue;
        ops.emit({ type: "card_upsert", card: { ...card, status: "expired" } });
        drop.run(card.id);
        ops.eventMessage(card.botId, `Expired without an answer: ${card.title}`, "warn");
        const asker = card.raisedById ?? card.botId;
        if (asker !== DIRECTOR_ID) tell(asker, `Nobody answered "${card.title}" in time, so it has expired and did not run.`);
      }
    },
  };
}
