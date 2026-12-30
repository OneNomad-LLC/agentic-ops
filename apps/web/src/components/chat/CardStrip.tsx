import { useState } from "react";
import { ChevronDown, ShieldCheck } from "lucide-react";
import type { Bot, Snapshot } from "@agentic-ops/shared";
import { botName, isPending, projectName } from "../../lib/bots";
import { cn } from "../../lib/cn";
import { CardFrame } from "./CardFrame";

/** Open cards, kept above the message box because the conversation scrolls them away. The Director's has everyone's. */
export function CardStrip({ snap, bot }: { snap: Snapshot; bot: Bot }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const cards = snap.cards.filter((card) => isPending(card) && (bot.kind === "director" || card.botId === bot.id));
  if (cards.length === 0) return null;
  return (
    <div role="region" aria-label="Waiting on you" className="max-h-[55vh] shrink-0 overflow-y-auto border-t border-line bg-panel px-5 py-1.5">
      {cards.map((card) => {
        const open = card.id === openId;
        const from = card.botId === bot.id ? "Needs you" : (projectName(snap, card.projectId) ?? botName(snap, card.botId));
        return (
          <div key={card.id}>
            <button
              onClick={() => setOpenId(open ? null : card.id)}
              aria-expanded={open}
              className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-hover"
            >
              <ShieldCheck className="h-4 w-4 shrink-0 text-warn-ink" />
              <span className="max-w-[40%] shrink-0 truncate font-medium">{from}</span>
              <span className="min-w-0 flex-1 truncate text-ink-soft" title={card.title}>
                {card.title}
              </span>
              <span className="flex shrink-0 items-center gap-1 font-medium text-accent-ink">
                {open ? "Close" : "Review"}
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
              </span>
            </button>
            {open && (
              <div className="pb-2 pt-1">
                <CardFrame card={card} bots={snap.bots} wide />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
