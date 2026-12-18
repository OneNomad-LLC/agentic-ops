import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Bell, Maximize2, MoreHorizontal, Monitor, Pin, PinOff } from "lucide-react";
import type { Agent, Card, Message } from "@agentic-ops/shared";
import { useSnapshot } from "../../hooks/useSnapshot";
import { useUi } from "../../state/ui";
import { backend } from "../../state/backend";
import { AgentAvatar } from "../avatar/AgentAvatar";
import { StateBadge } from "../common/StateBadge";
import { ChatThread } from "./ChatThread";
import { Composer } from "./Composer";

function IconBtn({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className="rounded-lg p-1.5 text-ink-soft hover:bg-canvas hover:text-ink"
    >
      {children}
    </button>
  );
}

function WaitingBar({ count, card }: { count: number; card: Card }) {
  return (
    <button
      onClick={() => {
        const scroller = document.querySelector("[data-chat-scroller]");
        scroller?.querySelector(`[data-card="${card.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }}
      className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-left text-[12.5px] text-amber-800 hover:bg-amber-100"
    >
      <Bell className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        {count} {count === 1 ? "thing" : "things"} waiting on you
      </span>
      <span className="font-medium">Review</span>
    </button>
  );
}

export function ChatView({ agentId }: { agentId: string }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const setComputerAgentId = useUi((s) => s.setComputerAgentId);
  const setTakeoverAgentId = useUi((s) => s.setTakeoverAgentId);

  const agent: Agent | undefined = snap?.agents.find((a) => a.id === agentId);
  const messages: Message[] = snap?.threads.filter((m) => m.threadId === agentId) ?? [];
  const pending: Card[] = snap?.cards.filter((c) => c.agentId === agentId && c.status === "pending") ?? [];

  if (!snap) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;
  if (!agent)
    return <div className="grid flex-1 place-items-center text-ink-soft">Pick someone from the roster.</div>;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-5 py-3">
        <button onClick={() => setView({ kind: "chat", agentId: agent.id })} title={agent.currentAction ?? undefined}>
          <AgentAvatar agent={agent} size={36} />
        </button>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold">{agent.name}</span>
            <StateBadge state={agent.state} />
          </div>
          <div className="truncate text-[12px] text-ink-soft">
            {agent.title} · <span className="font-mono text-[11px]">{agent.model}</span>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <IconBtn title="Open computer" onClick={() => setComputerAgentId(agent.id)}>
            <Monitor className="h-4 w-4" />
          </IconBtn>
          <IconBtn title="Take over" onClick={() => setTakeoverAgentId(agent.id)}>
            <Maximize2 className="h-4 w-4" />
          </IconBtn>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button className="rounded-lg p-1.5 text-ink-soft hover:bg-canvas hover:text-ink">
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                sideOffset={4}
                className="z-50 min-w-[150px] rounded-xl border border-line bg-panel p-1 shadow-xl"
              >
                <DropdownMenu.Item
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] outline-none hover:bg-canvas focus:bg-canvas"
                  onSelect={() => backend.setAgentPinned(agent.id, !agent.pinned)}
                >
                  {agent.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                  {agent.pinned ? "Unpin" : "Pin to top"}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] outline-none hover:bg-canvas focus:bg-canvas"
                  onSelect={() => backend.setAgentHidden(agent.id, !agent.hidden)}
                >
                  Hide from sidebar
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </header>

      {pending.length > 0 && pending[0] && <WaitingBar count={pending.length} card={pending[0]} />}

      <ChatThread agent={agent} messages={messages} cards={snap.cards} agents={snap.agents} />
      <Composer agent={agent} />
    </div>
  );
}