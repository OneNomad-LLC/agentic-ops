import { useEffect, useRef } from "react";
import type { Agent, Card, Message } from "@agentic-ops/shared";
import { AgentAvatar } from "../avatar/AgentAvatar";
import { MessageRow } from "./MessageRow";
import { ThinkingDots } from "./ThinkingDots";

interface ChatThreadProps {
  agent: Agent;
  messages: Message[];
  cards: Card[];
  agents: Agent[];
}

export function ChatThread({ agent, messages, cards, agents }: ChatThreadProps) {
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
  const streaming = last?.kind === "text" && last.streaming && last.agentId === agent.id;
  const showStatus =
    (agent.state === "thinking" || agent.state === "working") && !streaming && Boolean(agent.currentAction);

  return (
    <div ref={scroller} onScroll={onScroll} data-chat-scroller className="min-h-0 flex-1 overflow-y-auto py-3">
      {messages.length === 0 && (
        <div className="grid h-full place-items-center px-6 text-center">
          <div>
            <AgentAvatar agent={agent} size={48} className="mx-auto mb-3" />
            <p className="text-[13.5px] font-medium">Say something to {agent.name}</p>
            <p className="mt-1 text-[12px] text-ink-soft">
              {agent.title} · {agent.tools.join(", ")}
            </p>
          </div>
        </div>
      )}
      {messages.map((message) => {
        const authorId =
          message.kind === "text" || message.kind === "tool" || message.kind === "card" ? message.agentId : null;
        const author = authorId ? agents.find((a) => a.id === authorId) : undefined;
        return <MessageRow key={message.id} message={message} agent={author} cards={cards} agents={agents} />;
      })}
      {showStatus && (
        <div className="flex items-center gap-2.5 px-5 py-2">
          <AgentAvatar agent={agent} size={26} />
          <span className="flex items-center gap-2 text-[12.5px] text-ink-soft">
            {agent.currentAction}
            <ThinkingDots />
          </span>
        </div>
      )}
    </div>
  );
}