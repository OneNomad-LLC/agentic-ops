import { useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Bell,
  Bot,
  ChevronRight,
  KanbanSquare,
  MoreHorizontal,
  Monitor,
  Moon,
  Pin,
  PinOff,
  Radar,
  Sun,
  Users,
} from "lucide-react";
import type { Agent, Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { useSnapshot } from "../../hooks/useSnapshot";
import { useUi } from "../../state/ui";
import { backend } from "../../state/backend";
import { AgentAvatar } from "../avatar/AgentAvatar";
import { StateDot } from "../common/StateBadge";

function AgentMenu({ agent }: { agent: Agent }) {
  const setView = useUi((s) => s.setView);
  const setComputerAgentId = useUi((s) => s.setComputerAgentId);
  const setTakeoverAgentId = useUi((s) => s.setTakeoverAgentId);

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        asChild
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button className="rounded-md p-1 text-ink-faint opacity-0 transition-opacity group-hover:opacity-100 hover:bg-hover hover:text-ink">
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          sideOffset={4}
          className="z-50 min-w-[160px] rounded-xl border border-line bg-panel p-1 shadow-xl"
        >
          <DropdownMenu.Item
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] outline-none hover:bg-canvas focus:bg-canvas"
            onSelect={() => setView({ kind: "chat", agentId: agent.id })}
          >
            Open chat
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] outline-none hover:bg-canvas focus:bg-canvas"
            onSelect={() => setComputerAgentId(agent.id)}
          >
            <Monitor className="h-3.5 w-3.5" /> Open computer
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] outline-none hover:bg-canvas focus:bg-canvas"
            onSelect={() => setTakeoverAgentId(agent.id)}
          >
            Take over
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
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
            {agent.hidden ? "Show in sidebar" : "Hide from sidebar"}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function AgentRow({ agent }: { agent: Agent }) {
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const active = view.kind === "chat" && view.agentId === agent.id;
  const subtitle = agent.currentAction ?? agent.title;

  return (
    <div
      className={cn(
        "group flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors",
        active ? "bg-accent-soft" : "hover:bg-hover",
      )}
    >
      <button className="flex min-w-0 flex-1 items-center gap-2.5 text-left" onClick={() => setView({ kind: "chat", agentId: agent.id })} title={subtitle}>
        <AgentAvatar agent={agent} size={28} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium leading-tight">{agent.name}</span>
          <span className={cn("block truncate text-[11px] leading-tight", agent.currentAction ? "text-ink-soft" : "text-ink-faint")}>
            {subtitle}
          </span>
        </span>
      </button>
      <StateDot state={agent.state} />
      <AgentMenu agent={agent} />
    </div>
  );
}

function SectionHeader({
  id,
  label,
  color,
  count,
}: {
  id: string;
  label: string;
  color?: string;
  count: number;
}) {
  const collapsed = useUi((s) => s.collapsedSections[id]);
  const toggleSection = useUi((s) => s.toggleSection);

  return (
    <button
      onClick={() => toggleSection(id)}
      className="flex w-full items-center gap-1.5 px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-ink-faint hover:text-ink-soft"
    >
      <ChevronRight className={cn("h-3 w-3 transition-transform", !collapsed && "rotate-90")} />
      {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
      <span className="truncate">{label}</span>
      <span className="ml-auto font-normal normal-case">{count}</span>
    </button>
  );
}

function sortAgents(agents: Agent[]) {
  return agents.slice().sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name));
}

export function Sidebar() {
  const snap = useSnapshot();
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const setSpawnTeamOpen = useUi((s) => s.setSpawnTeamOpen);
  const setBotEditorOpen = useUi((s) => s.setBotEditorOpen);
  const theme = useUi((s) => s.theme);
  const toggleTheme = useUi((s) => s.toggleTheme);
  const [showHidden, setShowHidden] = useState(false);

  if (!snap) return <aside className="w-72 shrink-0 border-r border-line bg-panel" />;

  const director = snap.agents.find((a) => a.kind === "director");
  const visible = snap.agents.filter((a) => !a.hidden && a.kind !== "director");
  const hidden = snap.agents.filter((a) => a.hidden);
  const pendingCards = snap.cards.filter((c) => c.status === "pending");
  const firstPending = pendingCards[0];
  const firstPendingAgent = firstPending ? snap.agents.find((a) => a.id === firstPending.agentId) : undefined;

  const sectionFor = (businessId: string | null) =>
    sortAgents(visible.filter((a) => a.businessId === businessId));

  const unassigned = sectionFor(null);
  const directorActive = view.kind === "director";

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-line bg-panel">
      {/* brand */}
      <div className="flex items-center gap-2 px-4 pb-2 pt-4">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-white">
          <Radar className="h-4 w-4" />
        </span>
        <span className="text-[14px] font-semibold tracking-tight">Agentic Ops</span>
        <button
          onClick={toggleTheme}
          title={theme === "dark" ? "Switch to light" : "Switch to dark"}
          className="ml-auto rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink"
        >
          {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>

      {/* waiting on you */}
      {firstPending && firstPendingAgent && (
        <button
          onClick={() => setView({ kind: "chat", agentId: firstPendingAgent.id })}
          className="mx-3 mb-1 flex items-center gap-2 rounded-lg border border-warn-line bg-warn-bg px-2.5 py-1.5 text-left text-[12px] text-warn-ink hover:brightness-95"
        >
          <Bell className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {pendingCards.length} {pendingCards.length === 1 ? "thing" : "things"} waiting on you
          </span>
          <span className="font-medium">Review</span>
        </button>
      )}

      {/* director row */}
      {director && (
        <div className="px-3 pb-1 pt-2">
          <div
            className={cn(
              "group flex items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-colors",
              directorActive ? "border-accent/40 bg-accent-soft" : "border-line bg-canvas/60 hover:border-accent/30",
            )}
          >
            <button
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              onClick={() => setView({ kind: "director" })}
              title={director.currentAction ?? "Director"}
            >
              <AgentAvatar agent={director} size={30} />
              <span className="min-w-0 flex-1">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-accent">Director</span>
                <span className="block truncate text-[13px] font-medium leading-tight">{director.name}</span>
              </span>
              <StateDot state={director.state} />
            </button>
            <AgentMenu agent={director} />
          </div>
        </div>
      )}

      {/* roster */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
        {snap.businesses.map((business) => {
          const agents = sectionFor(business.id);
          if (agents.length === 0) return null;
          return (
            <div key={business.id}>
              <SectionHeader id={business.id} label={business.name} color={business.color} count={agents.length} />
              {!useUi.getState().collapsedSections[business.id] &&
                agents.map((agent) => <AgentRow key={agent.id} agent={agent} />)}
            </div>
          );
        })}

        {unassigned.length > 0 && (
          <div>
            <SectionHeader id="__none" label="No business" count={unassigned.length} />
            {!useUi.getState().collapsedSections["__none"] &&
              unassigned.map((agent) => <AgentRow key={agent.id} agent={agent} />)}
          </div>
        )}

        {hidden.length > 0 && (
          <div>
            <button
              onClick={() => setShowHidden((v) => !v)}
              className="mt-3 flex w-full items-center gap-1.5 px-2 text-[11px] font-medium text-ink-faint hover:text-ink-soft"
            >
              <ChevronRight className={cn("h-3 w-3 transition-transform", showHidden && "rotate-90")} />
              Hidden ({hidden.length})
            </button>
            {showHidden && hidden.map((agent) => <AgentRow key={agent.id} agent={agent} />)}
          </div>
        )}
      </div>

      {/* bottom nav + actions */}
      <div className="border-t border-line p-2">
        <button
          onClick={() => setView({ kind: "teams", teamId: null })}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium",
            view.kind === "teams" ? "bg-accent-soft text-accent-ink" : "text-ink-soft hover:bg-hover hover:text-ink",
          )}
        >
          <Users className="h-4 w-4" /> Teams
          <span className="ml-auto text-[11px] font-normal text-ink-faint">{snap.teams.length}</span>
        </button>
        <button
          onClick={() => setView({ kind: "board" })}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium",
            view.kind === "board" ? "bg-accent-soft text-accent-ink" : "text-ink-soft hover:bg-hover hover:text-ink",
          )}
        >
          <KanbanSquare className="h-4 w-4" /> Work board
          <span className="ml-auto text-[11px] font-normal text-ink-faint">{snap.workItems.length}</span>
        </button>
        <div className="mt-1 flex gap-1.5 px-1 pb-1">
          <button
            onClick={() => setBotEditorOpen(true)}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent px-2 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent-hover"
          >
            <Bot className="h-3.5 w-3.5" /> New bot
          </button>
          <button
            onClick={() => setSpawnTeamOpen(true)}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-line px-2 py-1.5 text-[12.5px] font-medium text-ink-soft hover:bg-canvas hover:text-ink"
          >
            <Users className="h-3.5 w-3.5" /> New team
          </button>
        </div>
      </div>
    </aside>
  );
}