import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  ChevronRight,
  Clock,
  FolderKanban,
  KanbanSquare,
  type LucideIcon,
  Play,
  Plus,
  Radar,
  Search,
  Square,
  SquarePen,
} from "lucide-react";
import type { Bot, BotState, Project, Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import {
  activeAgents,
  byRecent,
  chatRollup,
  directorOf,
  pendingFor,
  projectName,
  projectRollup,
  recentChats,
} from "../../lib/bots";
import { agentMenu, chatMenu, directorMenu, projectMenu, subchatMenu } from "../../lib/menus";
import { tint } from "../../lib/states";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi, type SidebarSection, type View } from "../../state/ui";
import { BotTile } from "../common/BotTile";
import { RightClick, type Menu } from "../common/Menu";
import { StateDot } from "../common/StateBadge";
import { ProfileMenu } from "./ProfileMenu";
import { UpdateNotice } from "./UpdateNotice";

const RECENTS_SHOWN = 10;

interface NavRowProps {
  icon: LucideIcon;
  label: string;
  active: boolean;
  onClick: () => void;
  /** Shows a + on hover that starts a new one of these. */
  onAdd?: () => void;
  addLabel?: string;
}

function AddButton({ onAdd, label }: { onAdd: () => void; label?: string }) {
  return (
    <button
      onClick={onAdd}
      title={label}
      aria-label={label}
      className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-soft opacity-0 hover:bg-chip hover:text-ink focus-visible:opacity-100 group-hover:opacity-100"
    >
      <Plus className="h-3.5 w-3.5" />
    </button>
  );
}

function NavRow({ icon: Icon, label, active, onClick, onAdd, addLabel }: NavRowProps) {
  return (
    <div className="group relative">
      <button
        onClick={onClick}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px]",
          active ? "bg-accent-soft text-accent-ink" : "text-ink-soft hover:bg-hover hover:text-ink",
        )}
      >
        <Icon className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </button>
      {onAdd && <AddButton onAdd={onAdd} label={addLabel} />}
    </div>
  );
}

function SectionLabel({
  children,
  section,
  onAdd,
  addLabel,
}: {
  children: ReactNode;
  section: SidebarSection;
  onAdd?: () => void;
  addLabel?: string;
}) {
  const open = useUi((s) => !s.closedSections.includes(section));
  const toggleSection = useUi((s) => s.toggleSection);
  return (
    <div className="group relative pt-3">
      <button
        onClick={() => toggleSection(section)}
        aria-expanded={open}
        className="flex w-full items-center gap-1 rounded-md px-2.5 py-1 text-left text-[11px] font-medium text-ink-faint hover:text-ink-soft"
      >
        {children}
        <ChevronRight
          className={cn(
            "h-3 w-3 transition-transform",
            open ? "rotate-90 opacity-0 group-hover:opacity-100" : "opacity-100",
          )}
        />
      </button>
      {onAdd && <AddButton onAdd={onAdd} label={addLabel} />}
    </div>
  );
}

interface RowProps {
  tile: ReactNode;
  name: string;
  line?: string | null;
  pending: number;
  state: BotState;
  active: boolean;
  onClick: () => void;
  /** Present when the row has something to expand. */
  open?: boolean;
  onToggle?: () => void;
  /** What the expand button shows, such as "sub-chats" or "chats". */
  childLabel?: string;
  menu: () => Menu;
}

function Row({
  tile,
  name,
  line,
  pending,
  state,
  active,
  onClick,
  open,
  onToggle,
  childLabel = "sub-chats",
  menu,
}: RowProps) {
  return (
    <RightClick menu={menu}>
      <div className={cn("flex items-center rounded-lg pr-1.5", active ? "bg-accent-soft" : "hover:bg-hover data-[state=open]:bg-hover")}>
        <button onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left">
          {tile}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight">{name}</span>
            {line && <span className="block truncate text-[11.5px] leading-tight text-ink-faint">{line}</span>}
          </span>
        </button>
        {pending > 0 && (
          <span className="mr-1 rounded-full bg-warn-bg px-1.5 text-[10.5px] font-medium tabular-nums text-warn-ink">
            {pending}
          </span>
        )}
        {onToggle && (
          <button
            title={`${open ? "Hide" : "Show"} ${childLabel}`}
            aria-label={`${open ? "Hide" : "Show"} ${childLabel}`}
            aria-expanded={open}
            onClick={onToggle}
            className="rounded-md p-1 text-ink-faint hover:text-ink"
          >
            <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90")} />
          </button>
        )}
        <StateDot state={state} className="mx-1" />
      </div>
    </RightClick>
  );
}

/** A pinned project's agents, then its chats, newest first. */
const chatsIn = (snap: Snapshot, projectId: string) =>
  snap.bots.filter((b) => b.kind === "chat" && b.projectId === projectId && !b.archivedAt).sort((a, b) => Number(b.projectAgent ?? false) - Number(a.projectAgent ?? false) || byRecent(a, b));

/** Whether a pinned project shows its chats under it: by hand if the owner chose, otherwise while it is the one open. */
function projectIsOpen(snap: Snapshot, view: View, chosen: boolean | undefined, projectId: string): boolean {
  if (chatsIn(snap, projectId).length === 0) return false;
  if (chosen !== undefined) return chosen;
  if (view.kind === "projects") return view.projectId === projectId;
  if (view.kind === "chat") return snap.bots.find((b) => b.id === view.chatId)?.projectId === projectId;
  return false;
}

function ProjectRow({ snap, project }: { snap: Snapshot; project: Project }) {
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const setProjectOpen = useUi((s) => s.setProjectOpen);
  const rollup = projectRollup(snap, project);
  const chosen = useUi((s) => s.projectOpen[project.id]);
  const chats = chatsIn(snap, project.id);
  const open = projectIsOpen(snap, view, chosen, project.id);
  return (
    <div>
      <Row
        tile={
          <span className="tint grid h-7 w-7 shrink-0 place-items-center rounded-lg" style={tint(project.color)}>
            <FolderKanban className="h-3.5 w-3.5" />
          </span>
        }
        name={project.name}
        line={rollup.line}
        pending={rollup.pendingCards}
        state={rollup.state}
        active={view.kind === "projects" && view.projectId === project.id}
        onClick={() => setView({ kind: "projects", projectId: project.id })}
        open={open}
        onToggle={chats.length > 0 ? () => setProjectOpen(project.id, !open) : undefined}
        childLabel="chats"
        menu={() => projectMenu(project)}
      />
      {open && (
        <div className="scroll-slim ml-4 max-h-[236px] overflow-y-auto">
          {chats.map((chat) => (
            <ChatRow key={chat.id} snap={snap} chat={chat} nested />
          ))}
        </div>
      )}
    </div>
  );
}

function ChatRow({ snap, chat, nested = false }: { snap: Snapshot; chat: Bot; nested?: boolean }) {
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const computerBotId = useUi((s) => s.computerBotId);
  const setComputerBotId = useUi((s) => s.setComputerBotId);
  const collapsed = useUi((s) => s.collapsed);
  const toggleCollapsed = useUi((s) => s.toggleCollapsed);
  const rollup = chatRollup(snap, chat);
  const expandable = rollup.live.length > 0;
  const open = expandable && !collapsed[chat.id];
  const current = view.kind === "chat" && view.chatId === chat.id;
  const openSub = current && view.tab === "subchats" ? rollup.live.find((b) => b.id === computerBotId) : undefined;
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (nested && current) row.current?.scrollIntoView({ block: "nearest" });
  }, [nested, current]);

  return (
    <div ref={row}>
      <Row
        tile={<BotTile bot={chat} size={28} />}
        name={chat.name}
        line={nested ? rollup.line : projectName(snap, chat.projectId)}
        pending={rollup.pendingCards}
        state={rollup.state}
        active={current && !(open && openSub)}
        onClick={() => setView({ kind: "chat", chatId: chat.id })}
        open={open}
        onToggle={expandable ? () => toggleCollapsed(chat.id) : undefined}
        menu={() => chatMenu(chat)}
      />
      {open &&
        rollup.live.map((sub) => (
          <RightClick key={sub.id} menu={() => subchatMenu(sub)}>
            <button
              onClick={() => {
                setView({ kind: "chat", chatId: chat.id, tab: "subchats" });
                setComputerBotId(sub.id);
              }}
              className={cn(
                "ml-4 flex w-[calc(100%-1rem)] items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left",
                openSub?.id === sub.id ? "bg-accent-soft" : "hover:bg-hover data-[state=open]:bg-hover",
              )}
            >
              <BotTile bot={sub} size={22} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium leading-tight">{sub.name}</span>
                <span className="block truncate text-[11px] leading-tight text-ink-faint">
                  {sub.currentAction ?? sub.title}
                </span>
              </span>
              <StateDot state={sub.state} className="mr-1" />
            </button>
          </RightClick>
        ))}
    </div>
  );
}

export function Sidebar() {
  const snap = useSnapshot();
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const setNewProjectOpen = useUi((s) => s.setNewProjectOpen);
  const setNewAgentOpen = useUi((s) => s.setNewAgentOpen);
  const setNewRoutineOpen = useUi((s) => s.setNewRoutineOpen);
  const projectOpen = useUi((s) => s.projectOpen);
  const closedSections = useUi((s) => s.closedSections);
  const shows = (section: SidebarSection) => !closedSections.includes(section);
  const [allRecents, setAllRecents] = useState(false);

  if (!snap) return <aside className="w-[272px] shrink-0 border-r border-line bg-panel" />;

  const director = directorOf(snap);
  const pinnedProjects = snap.projects.filter((p) => p.pinned && p.status === "active").sort(byRecent);
  // A pinned chat whose pinned project is showing its chats appears there, not twice.
  const nestedUnder = new Set(
    pinnedProjects.filter((p) => projectIsOpen(snap, view, projectOpen[p.id], p.id)).map((p) => p.id),
  );
  const pinnedChats = snap.bots
    .filter((b) => b.kind === "chat" && b.pinned && !b.archivedAt && !(b.projectId && nestedUnder.has(b.projectId)))
    .sort(byRecent);
  const recents = recentChats(snap);

  // A project's chat that isn't pinned is reached through Projects.
  const openChat = view.kind === "chat" ? snap.bots.find((b) => b.id === view.chatId) : undefined;
  const viaProjects = Boolean(
    openChat?.projectId &&
    !(openChat.pinned && !openChat.archivedAt) &&
    !pinnedProjects.some((p) => p.id === openChat.projectId),
  );
  const projectsActive =
    viaProjects || (view.kind === "projects" && !pinnedProjects.some((p) => p.id === view.projectId));

  const pending = snap.cards.filter((c) => c.status === "pending");
  const stopped = snap.workspace.stopped;

  return (
    <aside className="flex w-[272px] shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex items-center gap-2 px-4 pb-2 pt-3.5">
        <span className="grid h-6 w-6 place-items-center rounded-md bg-accent text-white">
          <Radar className="h-3.5 w-3.5" />
        </span>
        <span className="text-[13.5px] font-semibold tracking-tight">Agentic Ops</span>
        <button
          onClick={() => backend.updateWorkspace({ stopped: !stopped })}
          title={stopped ? "Resume everything" : "Stop everything"}
          className={cn(
            "ml-auto rounded-lg p-1.5",
            stopped ? "text-st-done hover:bg-good-bg" : "text-st-blocked hover:bg-bad-bg",
          )}
        >
          {stopped ? <Play className="h-4 w-4 fill-current" /> : <Square className="h-4 w-4 fill-current" />}
        </button>
        <button
          onClick={() => setView({ kind: "inbox" })}
          title={pending.length ? `Needs you: ${pending.length} waiting` : "Needs you"}
          className={cn(
            "relative rounded-lg p-1.5",
            view.kind === "inbox" ? "bg-accent-soft text-accent-ink" : "text-ink-faint hover:bg-hover hover:text-ink",
          )}
        >
          <Bell className="h-4 w-4" />
          {pending.length > 0 && (
            <span className="absolute -right-1 -top-1 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-warn-bg px-0.5 text-[9.5px] font-semibold tabular-nums text-warn-ink">
              {pending.length}
            </span>
          )}
        </button>
      </div>

      {stopped && (
        <div className="mx-3 mb-1 rounded-lg bg-bad-bg px-2.5 py-1.5 text-[12px] text-bad-ink">
          Everything is stopped
        </div>
      )}

      <div className="px-3">
        <button
          onClick={() => setView({ kind: "search" })}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-left text-[12.5px]",
            view.kind === "search" ? "border-accent/50 text-ink" : "text-ink-faint hover:text-ink-soft",
          )}
        >
          <Search className="h-3.5 w-3.5" /> Search everything
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <div className="pt-2">
          <NavRow
            icon={SquarePen}
            label="New chat"
            active={view.kind === "new-chat"}
            onClick={() => setView({ kind: "new-chat" })}
          />
          <NavRow
            icon={FolderKanban}
            label="Projects"
            active={projectsActive}
            onClick={() => setView({ kind: "projects" })}
            onAdd={() => setNewProjectOpen(true)}
            addLabel="New project"
          />
          <NavRow
            icon={KanbanSquare}
            label="Work board"
            active={view.kind === "board"}
            onClick={() => setView({ kind: "board" })}
          />
          <NavRow
            icon={Clock}
            label="Routines"
            active={view.kind === "routines"}
            onClick={() => setView({ kind: "routines" })}
            onAdd={() => setNewRoutineOpen(true)}
            addLabel="New routine"
          />
        </div>

        <SectionLabel section="agents" onAdd={() => setNewAgentOpen(true)} addLabel="New agent">
          Agents
        </SectionLabel>
        {shows("agents") && (
          <>
            {director && (
              <Row
                tile={<BotTile bot={director} size={28} />}
                name={director.name}
                line={snap.director.settings.enabled ? (director.currentAction ?? "On") : "Off"}
                pending={pendingFor(snap, director.id)}
                state={director.state}
                active={view.kind === "director"}
                onClick={() => setView({ kind: "director" })}
                menu={() => directorMenu(snap, director)}
              />
            )}
            {activeAgents(snap).map((agent) => (
              <Row
                key={agent.id}
                tile={<BotTile bot={agent} size={28} />}
                name={agent.name}
                line={agent.currentAction ?? agent.title}
                pending={pendingFor(snap, agent.id)}
                state={agent.state}
                active={view.kind === "agent" && view.agentId === agent.id}
                onClick={() => setView({ kind: "agent", agentId: agent.id })}
                menu={() => agentMenu(agent)}
              />
            ))}
          </>
        )}

        {pinnedProjects.length + pinnedChats.length > 0 && <SectionLabel section="pinned">Pinned</SectionLabel>}
        {shows("pinned") && (
          <>
            {pinnedProjects.map((project) => (
              <ProjectRow key={project.id} snap={snap} project={project} />
            ))}
            {pinnedChats.map((chat) => (
              <ChatRow key={chat.id} snap={snap} chat={chat} />
            ))}
          </>
        )}

        {recents.length > 0 && <SectionLabel section="recents">Recents</SectionLabel>}
        {shows("recents") && (
          <>
            {(allRecents ? recents : recents.slice(0, RECENTS_SHOWN)).map((chat) => (
              <ChatRow key={chat.id} snap={snap} chat={chat} />
            ))}
            {recents.length > RECENTS_SHOWN && (
              <button
                onClick={() => setAllRecents(!allRecents)}
                className="w-full rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ink-faint hover:bg-hover hover:text-ink"
              >
                {allRecents ? "Show less" : "Show more"}
              </button>
            )}
          </>
        )}
      </div>

      <div className="border-t border-line px-2 py-2">
        <UpdateNotice />
        <ProfileMenu />
      </div>
    </aside>
  );
}
