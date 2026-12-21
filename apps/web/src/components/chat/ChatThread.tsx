import { useEffect, useLayoutEffect, useRef } from "react";
import type { Bot, Card, Message } from "@agentic-ops/shared";
import { useEarlier } from "../../hooks/useEarlier";
import { BotTile } from "../common/BotTile";
import { btnCls } from "../common/ui";
import { MessageRow } from "./MessageRow";
import { ThinkingDots } from "./ThinkingDots";

interface ChatThreadProps {
  bot: Bot;
  messages: Message[];
  cards: Card[];
  bots: Bot[];
}

export function ChatThread({ bot, messages: latest, cards, bots }: ChatThreadProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const earlier = useEarlier<Message>(bot.id, latest.length === 0);
  const messages = [...earlier.entries, ...latest];
  const height = useRef(0);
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

  // What the owner is reading stays where it is when earlier messages come in above it.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && !stick.current) el.scrollTop += el.scrollHeight - height.current;
  }, [earlier.entries.length]);
  useEffect(() => {
    height.current = scroller.current?.scrollHeight ?? 0;
  });

  const last = messages[messages.length - 1];
  const streaming = last?.kind === "text" && last.streaming && last.botId === bot.id;
  const showStatus =
    (bot.state === "thinking" || bot.state === "working") && !streaming && Boolean(bot.currentAction);

  return (
    <div ref={scroller} onScroll={onScroll} data-chat-scroller className="min-h-0 flex-1 overflow-y-auto py-3">
      {earlier.left > 0 && (
        <div className="flex justify-center px-5 py-2">
          <button disabled={earlier.loading} onClick={earlier.more} className={btnCls}>
            {earlier.loading ? "Loading" : `Show earlier messages (${earlier.left})`}
          </button>
        </div>
      )}
      {messages.length === 0 && earlier.left === 0 && (
        <div className="grid h-full place-items-center px-6 text-center">
          <div>
            <BotTile bot={bot} size={48} className="mx-auto mb-3" />
            <p className="text-[13.5px] font-medium">Say something to {bot.name}</p>
            <p className="mt-1 text-[12px] text-ink-soft">
              {bot.title}
              {bot.kind !== "director" && ` · ${bot.model}`}
            </p>
          </div>
        </div>
      )}
      {messages.map((message) => {
        const authorId =
          message.kind === "text" || message.kind === "tool" || message.kind === "card" ? message.botId : null;
        const author = authorId ? bots.find((a) => a.id === authorId) : undefined;
        return <MessageRow key={message.id} message={message} bot={message.kind === "event" ? bot : author} cards={cards} bots={bots} />;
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