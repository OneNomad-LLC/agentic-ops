import { useEffect, useRef } from "react";
import type { Bot, Card, Message } from "@agentic-ops/shared";
import { BotTile } from "../common/BotTile";
import { MessageRow } from "./MessageRow";
import { ThinkingDots } from "./ThinkingDots";

interface ChatThreadProps {
  bot: Bot;
  messages: Message[];
  cards: Card[];
  bots: Bot[];
}

export function ChatThread({ bot, messages, cards, bots }: ChatThreadProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  };

  useEffect(() => {
    if (!stick.current) return;
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  });

  const last = messages[messages.length - 1];
  const streaming = last?.kind === "text" && last.streaming && last.botId === bot.id;
  const showStatus =
    (bot.state === "thinking" || bot.state === "working") && !streaming && Boolean(bot.currentAction);

  return (
    <div ref={scroller} onScroll={onScroll} data-chat-scroller className="min-h-0 flex-1 overflow-y-auto py-3">
      {messages.length === 0 && (
        <div className="grid h-full place-items-center px-6 text-center">
          <div>
            <BotTile bot={bot} size={48} className="mx-auto mb-3" />
            <p className="text-[13.5px] font-medium">Say something to {bot.name}</p>
            <p className="mt-1 text-[12px] text-ink-soft">
              {bot.title} · {bot.model}
            </p>
          </div>
        </div>
      )}
      {messages.map((message) => {
        const authorId =
          message.kind === "text" || message.kind === "tool" || message.kind === "card" ? message.botId : null;
        const author = authorId ? bots.find((a) => a.id === authorId) : undefined;
        return <MessageRow key={message.id} message={message} bot={author} cards={cards} bots={bots} />;
      })}
      {showStatus && (
        <div className="flex items-center gap-2.5 px-5 py-2">
          <BotTile bot={bot} size={26} />
          <span className="flex items-center gap-2 text-[12.5px] text-ink-soft">
            {bot.currentAction}
            <ThinkingDots />
          </span>
        </div>
      )}
    </div>
  );
}