import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Archive, BookmarkPlus, Eye, FolderClosed, Hand, MoreHorizontal, Pause, Pencil, Pin, PinOff, Play, RotateCcw, Users } from "lucide-react";
import type { Agent, Snapshot, Team } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { teamRollup } from "../../lib/teams";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { TEAM_TABS, useUi, type TeamTab } from "../../state/ui";
import { AgentTile } from "../common/AgentTile";
import { StateBadge } from "../common/StateBadge";
import { btnCls, Empty } from "../common/ui";
import { ChatThread } from "../chat/ChatThread";
import { Composer } from "../chat/Composer";
import { AccessTab, BudgetTab, FilesTab, NotesTab, RoutinesTab, WorkersTab, WorkTab } from "./TeamTabs";

const TAB_LABEL: Record<TeamTab, string> = {
  chat: "Chat",
  workers: "Workers",
  work: "Work",
  files: "Files",
  notes: "Notes",
  access: "Access",
  budget: "Budget",
  routines: "Routines",
};

const menuItem = "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-ink-soft outline-none data-[highlighted]:bg-hover data-[highlighted]:text-ink";

function TeamMenu({ team }: { team: Team }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button title="More" className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink">
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-[190px] rounded-xl border border-line bg-panel p-1 shadow-xl">
          <DropdownMenu.Item className={menuItem} onSelect={() => backend.saveTeamAsTemplate(team.id, team.name)}>
            <BookmarkPlus className="h-3.5 w-3.5" /> Save as a template
          </DropdownMenu.Item>
          {team.status === "active" && (
            <DropdownMenu.Item className={menuItem} onSelect={() => backend.updateTeam(team.id, { status: "parked", pinned: false })}>
              <FolderClosed className="h-3.5 w-3.5" /> Park
            </DropdownMenu.Item>
          )}
          {team.status !== "archived" && (
            <DropdownMenu.Item className={menuItem} onSelect={() => backend.updateTeam(team.id, { status: "archived", pinned: false })}>
              <Archive className="h-3.5 w-3.5" /> Archive
            </DropdownMenu.Item>
          )}
          {team.status !== "active" && (
            <DropdownMenu.Item className={menuItem} onSelect={() => backend.updateTeam(team.id, { status: "active" })}>
              <RotateCcw className="h-3.5 w-3.5" /> Reopen
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function ChatTab({ snap, team, member, members, readOnly }: { snap: Snapshot; team: Team; member: Agent; members: Agent[]; readOnly: boolean }) {
  const setView = useUi((s) => s.setView);
  const setComputerAgentId = useUi((s) => s.setComputerAgentId);
  const setTakeoverAgentId = useUi((s) => s.setTakeoverAgentId);
  const setEditAgentId = useUi((s) => s.setEditAgentId);
  const messages = snap.threads.filter((m) => m.threadId === member.id);

  const reason = readOnly
    ? "This team is archived. Reopen it to carry on."
    : snap.workspace.stopped
      ? "Everything is stopped. Messages wait until you resume."
      : team.paused
        ? "This team is paused. Messages wait until you resume it."
        : team.localOffline
          ? "This team's linked machine is offline. It resumes when the machine is back."
          : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2.5 border-b border-line px-5 py-2">
        {members.length > 1 ? (
          <div className="flex rounded-full bg-chip p-0.5">
            {members.map((m) => (
              <button
                key={m.id}
                onClick={() => setView({ kind: "team", teamId: team.id, memberId: m.id, tab: "chat" })}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium",
                  m.id === member.id ? "bg-chip-on text-chip-on-ink" : "text-ink-soft hover:text-ink",
                )}
              >
                {m.name}
              </button>
            ))}
          </div>
        ) : (
          <AgentTile agent={member} size={24} />
        )}
        <span className="min-w-0 truncate text-[12.5px] text-ink-soft">
          <span className="font-medium text-ink">{member.name}</span> · {member.title} ·{" "}
          <span className="font-mono text-[11.5px]">{member.model}</span>
        </span>
        <StateBadge state={member.state} />
        <div className="ml-auto flex items-center gap-1">
          <button title="Watch its computer" onClick={() => setComputerAgentId(member.id)} className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink">
            <Eye className="h-4 w-4" />
          </button>
          <button title="Take over its computer" onClick={() => setTakeoverAgentId(member.id)} className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink">
            <Hand className="h-4 w-4" />
          </button>
          <button title="Edit name, icon and colour" onClick={() => setEditAgentId(member.id)} className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink">
            <Pencil className="h-4 w-4" />
          </button>
        </div>
      </div>
      <ChatThread agent={member} messages={messages} cards={snap.cards} agents={snap.agents} />
      {readOnly ? (
        <div className="border-t border-line bg-panel px-5 py-3 text-[12.5px] text-ink-soft">{reason}</div>
      ) : (
        <Composer agent={member} teammates={members.filter((m) => m.id !== member.id)} disabledReason={reason} />
      )}
    </div>
  );
}

export function TeamView({ teamId, memberId, tab = "chat" }: { teamId: string; memberId?: string; tab?: TeamTab }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);

  if (!snap) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;
  const team = snap.teams.find((t) => t.id === teamId);
  if (!team) return <Empty>That team no longer exists.</Empty>;

  const rollup = teamRollup(snap, team);
  const member = rollup.members.find((m) => m.id === memberId) ?? rollup.members[0];
  const project = snap.projects.find((p) => p.id === team.projectId);
  const readOnly = team.status === "archived";
  const openItems = snap.workItems.filter((w) => w.teamId === team.id && w.status !== "done").length;
  const hasItems = snap.workItems.some((w) => w.teamId === team.id);
  const counts: Partial<Record<TeamTab, number>> = { workers: rollup.workers.length, work: openItems };
  const tabProps = { snap, team, readOnly };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        {rollup.members.length === 1 && member ? (
          <AgentTile agent={member} size={32} />
        ) : (
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
            <Users className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold">{team.name}</span>
            {project && (
              <button
                title="Open the project"
                onClick={() => setView({ kind: "projects", projectId: project.id })}
                className="shrink-0 rounded-full bg-chip px-2 py-0.5 text-[11px] text-ink-soft hover:text-ink"
              >
                {project.name}
              </button>
            )}
            {team.status !== "active" && (
              <span className="shrink-0 rounded-full bg-chip px-2 py-0.5 text-[11px] capitalize text-ink-soft">{team.status}</span>
            )}
            {team.paused && <span className="shrink-0 rounded-full bg-warn-bg px-2 py-0.5 text-[11px] text-warn-ink">Paused</span>}
            {team.localOffline && <span className="shrink-0 rounded-full bg-warn-bg px-2 py-0.5 text-[11px] text-warn-ink">Machine offline</span>}
          </div>
          <div className="truncate text-[12px] text-ink-soft">
            {team.goal ??
              (hasItems ? rollup.members.map((m) => `${m.name}, ${m.title.toLowerCase()}`).join(" · ") : "Just a conversation. No goal or work items yet.")}
          </div>
        </div>
        {!readOnly && (
          <>
            <button
              title={team.pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
              onClick={() => backend.updateTeam(team.id, { pinned: !team.pinned })}
              className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink"
            >
              {team.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            </button>
            <button onClick={() => backend.updateTeam(team.id, { paused: !team.paused })} className={cn(btnCls, "flex items-center gap-1.5")}>
              {team.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {team.paused ? "Resume" : "Pause"}
            </button>
          </>
        )}
        <TeamMenu team={team} />
      </header>

      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-panel px-5">
        {TEAM_TABS.map((value) => (
          <button
            key={value}
            onClick={() => setView({ kind: "team", teamId: team.id, memberId: member?.id, tab: value })}
            className={cn(
              "flex shrink-0 items-center gap-1.5 border-b-2 px-3 pb-2 pt-2.5 text-[13px] font-medium",
              tab === value ? "border-accent text-accent-ink" : "border-transparent text-ink-soft hover:text-ink",
            )}
          >
            {TAB_LABEL[value]}
            {counts[value] ? <span className="text-[11px] tabular-nums text-ink-faint">{counts[value]}</span> : null}
          </button>
        ))}
      </nav>

      {tab === "chat" &&
        (member ? (
          <ChatTab snap={snap} team={team} member={member} members={rollup.members} readOnly={readOnly} />
        ) : (
          <Empty>This team has no members.</Empty>
        ))}
      {tab === "workers" && <WorkersTab {...tabProps} />}
      {tab === "work" && <WorkTab {...tabProps} />}
      {tab === "files" && <FilesTab {...tabProps} />}
      {tab === "notes" && <NotesTab {...tabProps} />}
      {tab === "access" && <AccessTab {...tabProps} />}
      {tab === "budget" && <BudgetTab {...tabProps} />}
      {tab === "routines" && <RoutinesTab {...tabProps} />}
    </div>
  );
}
