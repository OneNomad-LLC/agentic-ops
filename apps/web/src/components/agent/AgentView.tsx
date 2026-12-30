import { Pencil } from "lucide-react";
import type { Bot, Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { agentMenu } from "../../lib/menus";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { AGENT_TABS, useUi, type AgentTab } from "../../state/ui";
import { CardStrip } from "../chat/CardStrip";
import { ChatThread } from "../chat/ChatThread";
import { Composer } from "../chat/Composer";
import { GoalStrip } from "../chat/GoalStrip";
import { BotTile } from "../common/BotTile";
import { ComputerButton } from "../computer/ComputerButton";
import { MoreMenu } from "../common/Menu";
import { StateBadge } from "../common/StateBadge";
import { btnCls, Empty } from "../common/ui";
import { AccessPanel, AgentFolders, BudgetPanel, FilesPanel, NotesPanel, RoutineList, WorkPanel } from "../panels";
import { ModelAndEffort, pickerCls } from "../common/ModelPicker";

const TAB_LABEL: Record<AgentTab, string> = {
  chat: "Chat",
  work: "Work",
  memory: "Memory",
  files: "Files",
  access: "Access",
  budget: "Budget",
  routines: "Routines",
};

function Conversation({ snap, agent }: { snap: Snapshot; agent: Bot }) {
  const messages = snap.threads.filter((m) => m.threadId === agent.id);
  const reason = snap.workspace.stopped
    ? "Everything is stopped. Messages wait until you resume."
    : agent.paused
      ? `${agent.name} is paused. Messages wait until you resume.`
      : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ChatThread key={`${agent.id}-thread`} bot={agent} messages={messages} cards={snap.cards} bots={snap.bots} />
      <GoalStrip bot={agent} />
      <CardStrip snap={snap} bot={agent} />
      {!agent.archivedAt && <Composer key={`${agent.id}-composer`} bot={agent} disabledReason={reason} />}
    </div>
  );
}

export function AgentView({ agentId, tab = "chat" }: { agentId: string; tab?: AgentTab }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const setEditBotId = useUi((s) => s.setEditBotId);

  if (!snap) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;
  const agent = snap.bots.find((b) => b.id === agentId && b.kind === "agent");
  if (!agent) return <div className="flex-1"><Empty>That agent no longer exists.</Empty></div>;

  const archived = Boolean(agent.archivedAt);
  const openItems = snap.workItems.filter((w) => w.assigneeId === agent.id && w.status !== "done").length;
  const scoped = { snap, readOnly: archived };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        <BotTile bot={agent} size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold">{agent.name}</span>
            {archived && <span className="shrink-0 rounded-full bg-chip px-2 py-0.5 text-[11px] text-ink-soft">Archived</span>}
            {agent.paused && <span className="shrink-0 rounded-full bg-warn-bg px-2 py-0.5 text-[11px] text-warn-ink">Paused</span>}
          </div>
          <div className="truncate text-[12px] text-ink-soft">{agent.title}</div>
        </div>
        <StateBadge state={agent.state} />
        <ModelAndEffort
          size="compact"
          align="end"
          className={pickerCls}
          value={{ model: agent.model, effort: agent.effort ?? null }}
          disabled={archived}
          onChange={(choice) => backend.updateBot(agent.id, choice)}
        />
        {!archived && (
          <button onClick={() => setEditBotId(agent.id)} className={cn(btnCls, "flex items-center gap-1.5 max-lg:hidden")}>
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
        )}
        {!archived && <ComputerButton botId={agent.id} />}
        <MoreMenu menu={() => agentMenu(agent, { here: true })} />
      </header>

      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-panel px-5">
        {AGENT_TABS.map((value) => (
          <button
            key={value}
            onClick={() => setView({ kind: "agent", agentId: agent.id, tab: value })}
            className={cn(
              "flex shrink-0 items-center gap-1.5 border-b-2 px-3 pb-2 pt-2.5 text-[13px] font-medium",
              tab === value ? "border-accent text-accent-ink" : "border-transparent text-ink-soft hover:text-ink",
            )}
          >
            {TAB_LABEL[value]}
            {value === "work" && openItems > 0 && <span className="text-[11px] tabular-nums text-ink-faint">{openItems}</span>}
          </button>
        ))}
      </nav>

      {archived && (
        <div className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5 text-[12.5px] text-ink-soft">
          <span className="flex-1">Archived and read-only</span>
          <button onClick={() => backend.setBotArchived(agent.id, false)} className={btnCls}>
            Reopen
          </button>
        </div>
      )}

      {tab === "chat" && <Conversation snap={snap} agent={agent} />}
      {tab === "work" && <WorkPanel key={agent.id} {...scoped} agentId={agent.id} />}
      {tab === "memory" && <NotesPanel key={agent.id} {...scoped} botId={agent.id} noun="memory" />}
      {tab === "files" && <FilesPanel key={agent.id} {...scoped} botId={agent.id} />}
      {tab === "access" && (
        <AccessPanel key={agent.id} {...scoped} targetId={agent.id}>
          <AgentFolders {...scoped} agent={agent} />
        </AccessPanel>
      )}
      {tab === "budget" && (
        <BudgetPanel key={agent.id} {...scoped} kind="agent" target={agent} onChange={(patch) => backend.updateBot(agent.id, patch)} />
      )}
      {tab === "routines" && <RoutineList key={agent.id} {...scoped} agentId={agent.id} />}
    </div>
  );
}
