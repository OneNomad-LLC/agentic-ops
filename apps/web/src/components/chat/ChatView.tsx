import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Archive, Eye, Hand, MoreHorizontal, Pause, Pin, PinOff, Play, RotateCcw } from "lucide-react";
import type { Bot, Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { activeAgents, chatRollup, subchatsOf } from "../../lib/bots";
import { MODELS } from "../../lib/states";
import { fmtRel } from "../../lib/time";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { CHAT_TABS, useUi, type ChatTab } from "../../state/ui";
import { BotTile } from "../common/BotTile";
import { StateBadge, StateDot } from "../common/StateBadge";
import { btnCls, Empty, fmtBytes, Panel, SectionTitle } from "../common/ui";
import { ChatThread } from "./ChatThread";
import { Composer } from "./Composer";

const TAB_LABEL: Record<ChatTab, string> = { chat: "Chat", subchats: "Sub-chats", files: "Files" };

const menuItem =
  "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-ink-soft outline-none data-[highlighted]:bg-hover data-[highlighted]:text-ink";

const Wrap = ({ children }: { children: React.ReactNode }) => (
  <div className="@container min-h-0 flex-1 overflow-y-auto p-6">
    <div className="mx-auto max-w-3xl">{children}</div>
  </div>
);

function ChatMenu({ chat }: { chat: Bot }) {
  const archived = Boolean(chat.archivedAt);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button title="More" className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink">
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-[170px] rounded-xl border border-line bg-panel p-1 shadow-xl">
          {!archived && (
            <DropdownMenu.Item className={menuItem} onSelect={() => backend.updateBot(chat.id, { paused: !chat.paused })}>
              {chat.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {chat.paused ? "Resume" : "Pause"}
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item className={menuItem} onSelect={() => backend.setBotArchived(chat.id, !archived)}>
            {archived ? <RotateCcw className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
            {archived ? "Reopen" : "Archive"}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function LiveStrip({ live }: { live: Bot[] }) {
  const setComputerBotId = useUi((s) => s.setComputerBotId);
  return (
    <div className="max-h-32 shrink-0 overflow-y-auto border-t border-line bg-panel px-5 py-1.5">
      {live.map((sub) => (
        <div key={sub.id} className="flex items-center gap-2 py-1 text-[12px]">
          <BotTile bot={sub} size={20} />
          <span className="shrink-0 font-medium">{sub.name}</span>
          <span className="min-w-0 flex-1 truncate text-ink-soft">{sub.currentAction ?? "Idle"}</span>
          <StateDot state={sub.state} />
          <button
            onClick={() => setComputerBotId(sub.id)}
            className="flex items-center gap-1 rounded-lg px-2 py-0.5 text-ink-soft hover:bg-hover hover:text-ink"
          >
            <Eye className="h-3.5 w-3.5" /> Watch
          </button>
        </div>
      ))}
    </div>
  );
}

function Conversation({ snap, chat, live }: { snap: Snapshot; chat: Bot; live: Bot[] }) {
  const project = snap.projects.find((p) => p.id === chat.projectId);
  const messages = snap.threads.filter((m) => m.threadId === chat.id);
  const reason = snap.workspace.stopped
    ? "Everything is stopped. Messages wait until you resume."
    : chat.paused
      ? "This chat is paused. Messages wait until you resume it."
      : project?.paused
        ? "This project is paused. Messages wait until you resume it."
        : project?.localOffline
          ? "This project's linked machine is offline. It resumes when the machine is back."
          : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ChatThread key={`${chat.id}-thread`} bot={chat} messages={messages} cards={snap.cards} bots={snap.bots} />
      {live.length > 0 && <LiveStrip live={live} />}
      {chat.archivedAt ? (
        <div className="flex items-center gap-3 border-t border-line bg-panel px-5 py-3 text-[12.5px] text-ink-soft">
          <span className="flex-1">This chat is archived and read-only. Reopen it to carry on.</span>
          <button onClick={() => backend.setBotArchived(chat.id, false)} className={btnCls}>
            Reopen
          </button>
        </div>
      ) : (
        <Composer key={`${chat.id}-composer`} bot={chat} mentionable={activeAgents(snap)} disabledReason={reason} />
      )}
    </div>
  );
}

function SubchatRow({ snap, sub }: { snap: Snapshot; sub: Bot }) {
  const setComputerBotId = useUi((s) => s.setComputerBotId);
  const setTakeoverBotId = useUi((s) => s.setTakeoverBotId);
  const workItem = snap.workItems.find((w) => w.id === sub.workItemId);
  const past = Boolean(sub.archivedAt);
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
      <BotTile bot={sub} size={30} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-medium">{sub.name}</span>
          {!past && <StateBadge state={sub.state} />}
        </div>
        <div className="truncate text-[12px] text-ink-soft">
          {sub.archivedAt ? `Finished ${fmtRel(sub.archivedAt)}` : (sub.currentAction ?? "Idle")}
          {workItem && <span className="text-ink-faint"> · {workItem.title}</span>}
        </div>
      </div>
      {!past && (
        <>
          <button onClick={() => setComputerBotId(sub.id)} title="Watch" className={cn(btnCls, "flex items-center gap-1.5")}>
            <Eye className="h-3.5 w-3.5" /> <span className="hidden @xl:inline">Watch</span>
          </button>
          <button onClick={() => setTakeoverBotId(sub.id)} title="Take over" className={cn(btnCls, "flex items-center gap-1.5")}>
            <Hand className="h-3.5 w-3.5" /> <span className="hidden @xl:inline">Take over</span>
          </button>
        </>
      )}
    </div>
  );
}

function SubchatsTab({ snap, live, past }: { snap: Snapshot; live: Bot[]; past: Bot[] }) {
  return (
    <Wrap>
      <p className="mb-4 text-[12.5px] text-ink-soft">The chat starts sub-chats itself. You can watch or take over, but not message them.</p>
      <SectionTitle>Running now</SectionTitle>
      <Panel>
        {live.map((sub) => (
          <SubchatRow key={sub.id} snap={snap} sub={sub} />
        ))}
        {live.length === 0 && <Empty>No sub-chats running.</Empty>}
      </Panel>
      <SectionTitle>Done</SectionTitle>
      <Panel>
        {past.map((sub) => (
          <SubchatRow key={sub.id} snap={snap} sub={sub} />
        ))}
        {past.length === 0 && <Empty>No finished sub-chats yet.</Empty>}
      </Panel>
    </Wrap>
  );
}

function FilesTab({ snap, chat }: { snap: Snapshot; chat: Bot }) {
  const { live, past } = subchatsOf(snap, chat.id);
  const authors = new Map([chat, ...live, ...past].map((b) => [b.id, b.name]));
  const files = snap.files
    .filter((f) => f.byId !== null && authors.has(f.byId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <Wrap>
      <SectionTitle>Files changed</SectionTitle>
      <Panel>
        {files.map((file) => (
          <div key={file.id} className="flex items-center gap-3 border-b border-line px-4 py-2 text-[12.5px] last:border-b-0">
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{file.path}</span>
            <span className="w-16 shrink-0 text-right tabular-nums text-ink-faint">{fmtBytes(file.sizeBytes)}</span>
            <span className="w-28 shrink-0 truncate text-ink-soft">{authors.get(file.byId ?? "")}</span>
            <span className="w-16 shrink-0 text-right text-ink-faint">{fmtRel(file.updatedAt)}</span>
          </div>
        ))}
        {files.length === 0 && <Empty>No files yet.</Empty>}
      </Panel>
    </Wrap>
  );
}

export function ChatView({ chatId, tab = "chat" }: { chatId: string; tab?: ChatTab }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);

  if (!snap) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;
  const chat = snap.bots.find((b) => b.id === chatId && b.kind === "chat");
  if (!chat) return <div className="flex-1"><Empty>That chat no longer exists.</Empty></div>;

  const { live, past, state } = chatRollup(snap, chat);
  const project = snap.projects.find((p) => p.id === chat.projectId);
  const archived = Boolean(chat.archivedAt);
  const models = MODELS.includes(chat.model) ? MODELS : [chat.model, ...MODELS];

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        <BotTile bot={chat} size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold">{chat.name}</span>
            {project && (
              <button
                title="Open the project"
                onClick={() => setView({ kind: "projects", projectId: project.id })}
                className="shrink-0 rounded-full bg-chip px-2 py-0.5 text-[11px] text-ink-soft hover:text-ink"
              >
                {project.name}
              </button>
            )}
            {archived && <span className="shrink-0 rounded-full bg-chip px-2 py-0.5 text-[11px] text-ink-soft">Archived</span>}
            {chat.paused && <span className="shrink-0 rounded-full bg-warn-bg px-2 py-0.5 text-[11px] text-warn-ink">Paused</span>}
          </div>
          <div className="truncate text-[12px] text-ink-soft">{chat.title}</div>
        </div>
        <StateBadge state={state} />
        <select
          aria-label="Model"
          value={chat.model}
          disabled={archived}
          onChange={(e) => backend.updateBot(chat.id, { model: e.target.value })}
          className="rounded-lg border border-line bg-canvas px-2 py-1.5 font-mono text-[11.5px] text-ink-soft outline-none focus:border-accent disabled:opacity-40"
        >
          {models.map((model) => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
        </select>
        {!archived && (
          <button
            title={chat.pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
            onClick={() => backend.updateBot(chat.id, { pinned: !chat.pinned })}
            className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink"
          >
            {chat.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
          </button>
        )}
        <ChatMenu chat={chat} />
      </header>

      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-panel px-5">
        {CHAT_TABS.map((value) => (
          <button
            key={value}
            onClick={() => setView({ kind: "chat", chatId: chat.id, tab: value })}
            className={cn(
              "flex shrink-0 items-center gap-1.5 border-b-2 px-3 pb-2 pt-2.5 text-[13px] font-medium",
              tab === value ? "border-accent text-accent-ink" : "border-transparent text-ink-soft hover:text-ink",
            )}
          >
            {TAB_LABEL[value]}
            {value === "subchats" && live.length > 0 && <span className="text-[11px] tabular-nums text-ink-faint">{live.length}</span>}
          </button>
        ))}
      </nav>

      {tab === "chat" && <Conversation snap={snap} chat={chat} live={live} />}
      {tab === "subchats" && <SubchatsTab snap={snap} live={live} past={past} />}
      {tab === "files" && <FilesTab snap={snap} chat={chat} />}
    </div>
  );
}
