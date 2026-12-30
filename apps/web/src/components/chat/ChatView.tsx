import { ArrowLeft, Eye, Hand, Pin, PinOff } from "lucide-react";
import { fmtBytes, type Bot, type Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { activeAgents, agentsIn, chatRollup, isLead, subchatsOf } from "../../lib/bots";
import { chatMenu, fileMenu, subchatMenu } from "../../lib/menus";
import { fmtRel } from "../../lib/time";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { CHAT_TABS, useUi, type ChatTab } from "../../state/ui";
import { BotTile } from "../common/BotTile";
import { DeleteButton } from "../common/DeleteButton";
import { FileName } from "../common/FileName";
import { MoreMenu, RightClick } from "../common/Menu";
import { ComputerButton } from "../computer/ComputerButton";
import { StateBadge, StateDot } from "../common/StateBadge";
import { btnCls, Empty, LeadBadge, Panel, SectionTitle } from "../common/ui";
import { CardStrip } from "./CardStrip";
import { ChatThread } from "./ChatThread";
import { Composer } from "./Composer";
import { GoalStrip } from "./GoalStrip";
import { ModelAndEffort, pickerCls } from "../common/ModelPicker";

const TAB_LABEL: Record<ChatTab, string> = { chat: "Chat", subchats: "Sub-chats", files: "Files" };

const Wrap = ({ children }: { children: React.ReactNode }) => (
  <div className="@container min-h-0 flex-1 overflow-y-auto p-6">
    <div className="mx-auto max-w-3xl">{children}</div>
  </div>
);

const openSubchat = (sub: Bot) =>
  sub.parentId && useUi.getState().setView({ kind: "chat", chatId: sub.parentId, tab: "subchats", subchatId: sub.id });

function LiveStrip({ live }: { live: Bot[] }) {
  const setComputerBotId = useUi((s) => s.setComputerBotId);
  return (
    <div className="max-h-32 shrink-0 overflow-y-auto border-t border-line bg-panel px-5 py-1.5">
      {live.map((sub) => (
        <RightClick key={sub.id} menu={() => subchatMenu(sub)}>
          <div className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1 text-[12px] data-[state=open]:bg-hover">
            <BotTile bot={sub} size={20} />
            <button onClick={() => openSubchat(sub)} className="shrink-0 font-medium hover:underline">
              {sub.name}
            </button>
            <span className="min-w-0 flex-1 truncate text-ink-soft">{sub.currentAction ?? "Idle"}</span>
            <StateDot state={sub.state} />
            <button
              onClick={() => setComputerBotId(sub.id)}
              className="flex items-center gap-1 rounded-lg px-2 py-0.5 text-ink-soft hover:bg-hover hover:text-ink"
            >
              <Eye className="h-3.5 w-3.5" /> Watch
            </button>
          </div>
        </RightClick>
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
          ? `${project.localMachine?.name ?? "Your computer"} is offline. Work resumes when it is back.`
          : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ChatThread key={`${chat.id}-thread`} bot={chat} messages={messages} cards={snap.cards} bots={snap.bots} />
      {live.length > 0 && <LiveStrip live={live} />}
      <GoalStrip bot={chat} />
      <CardStrip snap={snap} bot={chat} />
      {chat.archivedAt ? (
        <div className="flex items-center gap-3 border-t border-line bg-panel px-5 py-3 text-[12.5px] text-ink-soft">
          <span className="flex-1">Archived and read-only</span>
          <button onClick={() => backend.setBotArchived(chat.id, false)} className={btnCls}>
            Reopen
          </button>
          <DeleteButton
            name={chat.name}
            loses="The conversation and its sub-chats go with it. Files stay in the project's folder."
            onDelete={() => {
              useUi.getState().setView(chat.projectId ? { kind: "projects", projectId: chat.projectId } : { kind: "new-chat" });
              backend.removeBot(chat.id);
            }}
          />
        </div>
      ) : (
        <Composer key={`${chat.id}-composer`} bot={chat} mentionable={[...agentsIn(snap, chat.projectId).filter(({ id }) => id !== chat.id), ...activeAgents(snap)]} disabledReason={reason} />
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
    <RightClick menu={() => subchatMenu(sub)}>
      <div className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0 data-[state=open]:bg-hover">
        <BotTile bot={sub} size={30} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <button onClick={() => openSubchat(sub)} className="truncate text-[13px] font-medium hover:underline">
              {sub.name}
            </button>
            {!past && <StateBadge state={sub.state} />}
          </div>
          <div className="truncate text-[12px] text-ink-soft">
            {sub.archivedAt ? `Finished ${fmtRel(sub.archivedAt)}` : (sub.currentAction ?? "Idle")}
            {workItem && workItem.title !== sub.name && <span className="text-ink-faint"> · {workItem.title}</span>}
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
    </RightClick>
  );
}

/** A sub-chat's own conversation, to read but not to answer. */
function SubchatThread({ snap, sub }: { snap: Snapshot; sub: Bot }) {
  const setComputerBotId = useUi((s) => s.setComputerBotId);
  const busy = sub.state === "thinking" || sub.state === "working";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-5 py-2 text-[12.5px]">
        <button
          onClick={() => useUi.getState().setView({ kind: "chat", chatId: sub.parentId ?? "", tab: "subchats" })}
          className="flex items-center gap-1 rounded-lg px-1.5 py-1 text-ink-soft hover:bg-hover hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All sub-chats
        </button>
        <span className="min-w-0 flex-1 truncate font-medium">{sub.name}</span>
        {sub.archivedAt ? <span className="text-ink-faint">Finished {fmtRel(sub.archivedAt)}</span> : <StateBadge state={sub.state} />}
        {!sub.archivedAt && (
          <button onClick={() => setComputerBotId(sub.id)} className={cn(btnCls, "flex items-center gap-1.5")}>
            <Eye className="h-3.5 w-3.5" /> Watch
          </button>
        )}
        {busy && (
          <button onClick={() => backend.stopTurn(sub.id)} className={btnCls}>
            Stop
          </button>
        )}
      </div>
      <ChatThread key={sub.id} bot={sub} messages={snap.threads.filter((m) => m.threadId === sub.id)} cards={snap.cards} bots={snap.bots} />
    </div>
  );
}

function SubchatsTab({ snap, live, past, openId }: { snap: Snapshot; live: Bot[]; past: Bot[]; openId?: string }) {
  const open = [...live, ...past].find((sub) => sub.id === openId);
  if (open) return <SubchatThread key={open.id} snap={snap} sub={open} />;
  return (
    <Wrap>
      <SectionTitle>Running</SectionTitle>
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
          <RightClick key={file.id} menu={() => fileMenu(snap, file)}>
            <div className="flex items-center gap-3 border-b border-line px-4 py-2 text-[12.5px] last:border-b-0 data-[state=open]:bg-hover">
              <FileName file={file} />
              <span className="w-16 shrink-0 text-right tabular-nums text-ink-faint">{fmtBytes(file.sizeBytes)}</span>
              <span className="w-28 shrink-0 truncate text-ink-soft">{authors.get(file.byId ?? "")}</span>
              <span className="w-16 shrink-0 text-right text-ink-faint">{fmtRel(file.updatedAt)}</span>
            </div>
          </RightClick>
        ))}
        {files.length === 0 && <Empty>No files yet.</Empty>}
      </Panel>
    </Wrap>
  );
}

export function ChatView({ chatId, tab = "chat", subchatId }: { chatId: string; tab?: ChatTab; subchatId?: string }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);

  if (!snap) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;
  const chat = snap.bots.find((b) => b.id === chatId && b.kind === "chat");
  if (!chat) return <div className="flex-1"><Empty>That chat no longer exists.</Empty></div>;

  const { live, past, state } = chatRollup(snap, chat);
  const project = snap.projects.find((p) => p.id === chat.projectId);
  const archived = Boolean(chat.archivedAt);
  const lead = isLead(snap, chat);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        <BotTile bot={chat} size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold">{chat.name}</span>
            {project && (
              <button
                title="Open project"
                onClick={() => setView({ kind: "projects", projectId: project.id })}
                className="shrink-0 rounded-full bg-chip px-2 py-0.5 text-[11px] text-ink-soft hover:text-ink"
              >
                {project.name}
              </button>
            )}
            {lead && chat.name !== "Lead" && <LeadBadge />}
            {archived && <span className="shrink-0 rounded-full bg-chip px-2 py-0.5 text-[11px] text-ink-soft">Archived</span>}
            {chat.paused && <span className="shrink-0 rounded-full bg-warn-bg px-2 py-0.5 text-[11px] text-warn-ink">Paused</span>}
          </div>
          <div className="truncate text-[12px] text-ink-soft">{chat.title}</div>
        </div>
        <StateBadge state={state} />
        <ModelAndEffort
          size="compact"
          align="end"
          className={pickerCls}
          value={{ model: chat.model, effort: chat.effort ?? null }}
          disabled={archived}
          onChange={(choice) => backend.updateBot(chat.id, choice)}
        />
        {!archived && (
          <button
            title={chat.pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
            onClick={() => backend.updateBot(chat.id, { pinned: !chat.pinned })}
            className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink"
          >
            {chat.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
          </button>
        )}
        {!archived && <ComputerButton botId={chat.id} />}
        <MoreMenu menu={() => chatMenu(chat, { here: true, lead })} />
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
      {tab === "subchats" && <SubchatsTab snap={snap} live={live} past={past} openId={subchatId} />}
      {tab === "files" && <FilesTab snap={snap} chat={chat} />}
    </div>
  );
}
