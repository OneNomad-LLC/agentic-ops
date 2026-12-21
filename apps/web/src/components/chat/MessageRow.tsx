import type { Bot, Card, Message } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { fmtClock } from "../../lib/time";
import { Markdown } from "../common/Markdown";
import { BotTile } from "../common/BotTile";
import { ToolCallRow } from "./ToolCallRow";
import { CardFrame } from "./CardFrame";
import { CheckCircle2 } from "lucide-react";

interface MessageRowProps {
  message: Message;
  bot: Bot | undefined;
  cards: Card[];
  bots: Bot[];
}

function TextMessage({ message, bot }: { message: Extract<Message, { kind: "text" }>; bot: Bot | undefined }) {
  if (message.author === "user") {
    return (
      <div className="flex justify-end px-5 py-1">
        <div className="max-w-[70%] whitespace-pre-wrap [overflow-wrap:anywhere] rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-[13.5px] leading-relaxed text-white">
          {message.text}
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-2.5 px-5 py-1.5">
      {bot ? <BotTile bot={bot} size={28} className="mt-0.5" /> : <span className="w-7 shrink-0" />}
      <div className="min-w-0 max-w-[75%]">
        <div className="mb-0.5 flex items-baseline gap-2">
          <span className="text-[12.5px] font-semibold">{bot?.name ?? "Bot"}</span>
          <span className="text-[11px] text-ink-faint">{fmtClock(message.createdAt)}</span>
        </div>
        <div
          className={cn(
            "rounded-2xl rounded-tl-md border border-line bg-panel px-3.5 py-2 text-[13.5px] leading-relaxed",
            message.streaming && "stream-caret",
          )}
        >
          <Markdown>{message.text || "\u200B"}</Markdown>
        </div>
      </div>
    </div>
  );
}

function EventMessage({ message }: { message: Extract<Message, { kind: "event" }> }) {
  return (
    <div className="flex items-center justify-center gap-1.5 px-5 py-1.5">
      {message.tone === "good" && <CheckCircle2 className="h-3.5 w-3.5 text-st-done" />}
      <span
        className={cn(
          "text-[11.5px]",
          message.tone === "good" ? "text-st-done" : message.tone === "warn" ? "text-warn-ink" : "text-ink-faint",
        )}
      >
        {message.text}
      </span>
    </div>
  );
}

export function MessageRow({ message, bot, cards, bots }: MessageRowProps) {
  switch (message.kind) {
    case "text":
      return <TextMessage message={message} bot={bot} />;
    case "tool":
      return (
        <div className="px-5 py-0.5">
          <ToolCallRow call={message.call} />
        </div>
      );
    case "card": {
      const card = cards.find((c) => c.id === message.cardId);
      if (!card) return null;
      return (
        <div className="px-5 py-1" data-card={card.id}>
          <CardFrame card={card} bots={bots} />
        </div>
      );
    }
    case "event":
      return <EventMessage message={message} />;
  }
}