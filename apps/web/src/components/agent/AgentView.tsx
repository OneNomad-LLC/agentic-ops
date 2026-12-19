import { useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Archive, BookmarkPlus, MoreHorizontal, Pause, Pencil, Play, RotateCcw } from "lucide-react";
import type { Bot, Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { MODELS } from "../../lib/states";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { AGENT_TABS, useUi, type AgentTab } from "../../state/ui";
import { ChatThread } from "../chat/ChatThread";
import { Composer } from "../chat/Composer";
import { BotTile } from "../common/BotTile";
import { Modal } from "../common/Modal";
import { StateBadge } from "../common/StateBadge";
import { btnCls, btnPrimaryCls, Empty, inputCls } from "../common/ui";
import { AccessPanel, BudgetPanel, FilesPanel, NotesPanel, RoutineList, WorkPanel } from "../panels";

const TAB_LABEL: Record<AgentTab, string> = {
  chat: "Chat",
  work: "Work",
  memory: "Memory",
  files: "Files",
  access: "Access",
  budget: "Budget",
  routines: "Routines",
};

const menuItem =
  "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-ink-soft outline-none data-[highlighted]:bg-hover data-[highlighted]:text-ink";

function TemplateForm({ agent, onDone }: { agent: Bot; onDone: () => void }) {
  const [name, setName] = useState(agent.title || agent.name);
  return (
    <form
      className="space-y-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        backend.saveAgentAsTemplate(agent.id, name.trim());
        onDone();
      }}
    >
      <label className="block text-[12px] font-medium text-ink-soft">
        Template name
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} className={cn(inputCls, "mt-1.5 font-normal")} />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button type="submit" disabled={!name.trim()} className={btnPrimaryCls}>
          Save template
        </button>
      </div>
    </form>
  );
}

function AgentMenu({ agent }: { agent: Bot }) {
  const [naming, setNaming] = useState(false);
  const archived = Boolean(agent.archivedAt);
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button title="More" className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink">
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-[190px] rounded-xl border border-line bg-panel p-1 shadow-xl">
            {!archived && (
              <DropdownMenu.Item className={menuItem} onSelect={() => backend.updateBot(agent.id, { paused: !agent.paused })}>
                {agent.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {agent.paused ? "Resume" : "Pause"}
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item className={menuItem} onSelect={() => setNaming(true)}>
              <BookmarkPlus className="h-3.5 w-3.5" /> Save as template
            </DropdownMenu.Item>
            <DropdownMenu.Item className={menuItem} onSelect={() => backend.setBotArchived(agent.id, !archived)}>
              {archived ? <RotateCcw className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
              {archived ? "Reopen" : "Archive"}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Modal open={naming} onOpenChange={setNaming} title="Save as template">
        {naming && <TemplateForm agent={agent} onDone={() => setNaming(false)} />}
      </Modal>
    </>
  );
}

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
  const models = MODELS.includes(agent.model) ? MODELS : [agent.model, ...MODELS];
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
        <select
          aria-label="Model"
          value={agent.model}
          disabled={archived}
          onChange={(e) => backend.updateBot(agent.id, { model: e.target.value })}
          className="rounded-lg border border-line bg-canvas px-2 py-1.5 font-mono text-[11.5px] text-ink-soft outline-none focus:border-accent disabled:opacity-40"
        >
          {models.map((model) => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
        </select>
        {!archived && (
          <button onClick={() => setEditBotId(agent.id)} className={cn(btnCls, "flex items-center gap-1.5")}>
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
        )}
        <AgentMenu key={agent.id} agent={agent} />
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
          <span className="flex-1">This agent is archived and read-only. Reopen it to carry on.</span>
          <button onClick={() => backend.setBotArchived(agent.id, false)} className={btnCls}>
            Reopen
          </button>
        </div>
      )}

      {tab === "chat" && <Conversation snap={snap} agent={agent} />}
      {tab === "work" && <WorkPanel key={agent.id} {...scoped} agentId={agent.id} />}
      {tab === "memory" && <NotesPanel key={agent.id} {...scoped} botId={agent.id} noun="memory" />}
      {tab === "files" && <FilesPanel key={agent.id} {...scoped} botId={agent.id} />}
      {tab === "access" && <AccessPanel key={agent.id} {...scoped} targetId={agent.id} />}
      {tab === "budget" && (
        <BudgetPanel key={agent.id} {...scoped} kind="agent" target={agent} onChange={(patch) => backend.updateBot(agent.id, patch)} />
      )}
      {tab === "routines" && <RoutineList key={agent.id} {...scoped} agentId={agent.id} />}
    </div>
  );
}
