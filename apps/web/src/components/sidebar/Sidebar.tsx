import type { ReactNode } from "react";
import {
  Bell,
  ChevronRight,
  Clock,
  KanbanSquare,
  Layers,
  type LucideIcon,
  Pin,
  Play,
  Plus,
  Radar,
  Search,
  Settings,
  Square,
  Users,
} from "lucide-react";
import type { Snapshot, Team } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { byRecent, teamRollup } from "../../lib/teams";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi, type View } from "../../state/ui";
import { AgentTile } from "../common/AgentTile";
import { StateDot } from "../common/StateBadge";

function NavRow({ icon: Icon, label, count, view }: { icon: LucideIcon; label: string; count?: number; view: View }) {
  const current = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const active = current.kind === view.kind;
  return (
    <button
      onClick={() => setView(view)}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px]",
        active ? "bg-accent-soft text-accent-ink" : "text-ink-soft hover:bg-hover hover:text-ink",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && count > 0 && <span className="text-[11px] tabular-nums text-ink-faint">{count}</span>}
    </button>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pb-1 pt-4 text-[11px] font-medium text-ink-faint">{children}</div>;
}

function TeamRow({ snap, team }: { snap: Snapshot; team: Team }) {
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const collapsed = useUi((s) => s.collapsed);
  const toggleCollapsed = useUi((s) => s.toggleCollapsed);
  const rollup = teamRollup(snap, team);
  const lead = rollup.members[0];
  const multi = rollup.members.length > 1;
  const open = multi && !collapsed[team.id];
  const active = view.kind === "team" && view.teamId === team.id;

  return (
    <div>
      <div
        className={cn(
          "group flex items-center rounded-lg pr-1.5",
          active && !multi ? "bg-accent-soft" : "hover:bg-hover",
          active && multi && !open && "bg-accent-soft",
        )}
      >
        <button
          className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left"
          onClick={() => setView({ kind: "team", teamId: team.id })}
        >
          {multi || !lead ? (
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
              <Users className="h-3.5 w-3.5" />
            </span>
          ) : (
            <AgentTile agent={lead} size={28} />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-medium leading-tight">{team.name}</span>
              {team.pinned && <Pin className="h-3 w-3 shrink-0 text-ink-faint" />}
            </span>
            <span className="block truncate text-[11.5px] leading-tight text-ink-faint">{rollup.line}</span>
          </span>
        </button>
        {rollup.pendingCards > 0 && (
          <span className="mr-1 rounded-full bg-warn-bg px-1.5 text-[10.5px] font-medium tabular-nums text-warn-ink">
            {rollup.pendingCards}
          </span>
        )}
        {multi ? (
          <button
            title={open ? "Hide members" : "Show members"}
            onClick={() => toggleCollapsed(team.id)}
            className="rounded-md p-1 text-ink-faint hover:text-ink"
          >
            <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90")} />
          </button>
        ) : (
          <StateDot state={rollup.state} className="mr-1.5" />
        )}
      </div>

      {open &&
        rollup.members.map((member) => {
          const memberActive = active && view.kind === "team" && (view.memberId ?? lead?.id) === member.id;
          return (
            <button
              key={member.id}
              onClick={() => setView({ kind: "team", teamId: team.id, memberId: member.id, tab: "chat" })}
              className={cn(
                "ml-4 flex w-[calc(100%-1rem)] items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left",
                memberActive ? "bg-accent-soft" : "hover:bg-hover",
              )}
            >
              <AgentTile agent={member} size={24} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium leading-tight">{member.name}</span>
                <span className="block truncate text-[11px] leading-tight text-ink-faint">
                  {member.currentAction ?? member.title}
                </span>
              </span>
              <StateDot state={member.state} className="mr-1" />
            </button>
          );
        })}
    </div>
  );
}

export function Sidebar() {
  const snap = useSnapshot();
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const setNewTeamOpen = useUi((s) => s.setNewTeamOpen);
  const collapsed = useUi((s) => s.collapsed);
  const toggleCollapsed = useUi((s) => s.toggleCollapsed);

  if (!snap) return <aside className="w-[272px] shrink-0 border-r border-line bg-panel" />;

  const director = snap.agents.find((a) => a.kind === "director");
  const active = snap.teams.filter((t) => t.status === "active");
  const pinned = active.filter((t) => t.pinned).sort(byRecent);
  const rest = active.filter((t) => !t.pinned);
  const loose = rest.filter((t) => !t.folderId).sort(byRecent);
  const folders = snap.folders
    .map((folder) => ({ folder, teams: rest.filter((t) => t.folderId === folder.id).sort(byRecent) }))
    .filter((group) => group.teams.length > 0);

  const pending = snap.cards.filter((c) => c.status === "pending");
  const needsYou = [...new Set(pending.map((c) => c.teamId))].map((teamId) => ({
    teamId,
    team: snap.teams.find((t) => t.id === teamId),
    cards: pending.filter((c) => c.teamId === teamId),
  }));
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
          Everything is stopped. No team or worker is running.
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
          <Search className="h-3.5 w-3.5" /> Search every team
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {director && (
          <div className="pt-2">
            <button
              onClick={() => setView({ kind: "director" })}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left",
                view.kind === "director" ? "bg-accent-soft" : "hover:bg-hover",
              )}
            >
              <AgentTile agent={director} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium leading-tight">{director.name}</span>
                <span className="block truncate text-[11.5px] capitalize leading-tight text-ink-faint">
                  {director.currentAction ?? snap.director.settings.mode}
                </span>
              </span>
              <StateDot state={director.state} className="mr-1.5" />
            </button>
          </div>
        )}

        {needsYou.length > 0 && (
          <>
            <SectionLabel>Needs you</SectionLabel>
            {needsYou.map(({ teamId, team, cards }) => {
              const first = cards[0];
              return (
                <button
                  key={teamId ?? "workspace"}
                  onClick={() =>
                    team && first
                      ? setView({ kind: "team", teamId: team.id, memberId: first.agentId, tab: "chat" })
                      : setView({ kind: "director" })
                  }
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-hover"
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-warn-bg text-warn-ink">
                    <Bell className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium leading-tight">{team?.name ?? "Director"}</span>
                    <span className="block truncate text-[11.5px] leading-tight text-ink-faint">
                      {cards.length === 1 ? first?.title : `${cards.length} cards`}
                    </span>
                  </span>
                </button>
              );
            })}
          </>
        )}

        <SectionLabel>Teams</SectionLabel>
        {pinned.map((team) => (
          <TeamRow key={team.id} snap={snap} team={team} />
        ))}
        {loose.map((team) => (
          <TeamRow key={team.id} snap={snap} team={team} />
        ))}

        {folders.map(({ folder, teams }) => {
          const open = !collapsed[folder.id];
          return (
            <div key={folder.id}>
              <button
                onClick={() => toggleCollapsed(folder.id)}
                className="flex w-full items-center gap-1.5 px-2.5 pb-1 pt-4 text-left text-[11px] font-medium text-ink-faint hover:text-ink-soft"
              >
                <ChevronRight className={cn("h-3 w-3 transition-transform", open && "rotate-90")} />
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: folder.color }} />
                <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                <span className="tabular-nums">{teams.length}</span>
              </button>
              {open && teams.map((team) => <TeamRow key={team.id} snap={snap} team={team} />)}
            </div>
          );
        })}
      </div>

      <div className="border-t border-line px-2 py-2">
        <NavRow icon={KanbanSquare} label="Work board" view={{ kind: "board" }} />
        <NavRow icon={Layers} label="All teams" count={snap.teams.length} view={{ kind: "teams" }} />
        <NavRow icon={Clock} label="Routines" view={{ kind: "routines" }} />
        <div className="mt-2 flex gap-1.5">
          <button
            onClick={() => setNewTeamOpen(true)}
            className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent px-2 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" /> New team
          </button>
          <button
            onClick={() => setView({ kind: "settings" })}
            title="Settings"
            aria-label="Settings"
            className={cn(
              "shrink-0 rounded-lg border border-line px-2 py-1.5",
              view.kind === "settings" ? "border-accent/50 bg-accent-soft text-accent-ink" : "text-ink-soft hover:bg-hover hover:text-ink",
            )}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
