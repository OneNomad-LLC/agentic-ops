import { useState } from "react";
import { ChevronLeft, FolderKanban, Pin, PinOff, Plus } from "lucide-react";
import type { Project, Snapshot, Team } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { tint } from "../../lib/states";
import { byRecent, teamRollup } from "../../lib/teams";
import { fmtRel } from "../../lib/time";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { AgentTile } from "../common/AgentTile";
import { StateDot } from "../common/StateBadge";
import { btnCls, btnPrimaryCls, Empty, inputCls, PageHeader, Panel, SectionTitle } from "../common/ui";

const teamsOf = (snap: Snapshot, project: Project) => snap.teams.filter((t) => t.projectId === project.id).sort(byRecent);

const pendingIn = (snap: Snapshot, teams: Team[]) =>
  snap.cards.filter((c) => c.status === "pending" && teams.some((t) => t.id === c.teamId)).length;

function ProjectTile({ project, size = 36 }: { project: Project; size?: number }) {
  return (
    <span
      className="tint grid shrink-0 place-items-center rounded-lg"
      style={{ ...tint(project.color), width: size, height: size }}
    >
      <FolderKanban style={{ width: size * 0.5, height: size * 0.5 }} />
    </span>
  );
}

function PendingBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span
      title={`${count} waiting on you`}
      className="shrink-0 rounded-full bg-warn-bg px-1.5 text-[10.5px] font-medium tabular-nums text-warn-ink"
    >
      {count}
    </span>
  );
}

function NewProject() {
  const setView = useUi((s) => s.setView);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");

  const create = () => {
    if (!name.trim()) return;
    const project = backend.createProject(name.trim());
    setName("");
    setOpen(false);
    setView({ kind: "projects", projectId: project.id });
  };

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className={`${btnPrimaryCls} flex items-center gap-1.5`}>
        <Plus className="h-3.5 w-3.5" /> New project
      </button>
    );
  }
  return (
    <>
      <input
        autoFocus
        aria-label="Project name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") create();
          if (e.key === "Escape") setOpen(false);
        }}
        placeholder="Project name"
        className={`${inputCls} w-52 py-1.5`}
      />
      <button onClick={() => setOpen(false)} className={btnCls}>
        Cancel
      </button>
      <button onClick={create} disabled={!name.trim()} className={btnPrimaryCls}>
        Create
      </button>
    </>
  );
}

function ProjectGrid({ snap }: { snap: Snapshot }) {
  const setView = useUi((s) => s.setView);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Projects" hint="A project groups teams that belong together. Nothing is shared between them.">
        <NewProject />
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/40 p-6">
        <div className="mx-auto grid max-w-4xl grid-cols-2 gap-3">
          {snap.projects.map((project) => {
            const teams = teamsOf(snap, project);
            const latest = teams[0];
            return (
              <button
                key={project.id}
                onClick={() => setView({ kind: "projects", projectId: project.id })}
                className="rounded-xl border border-line bg-panel p-4 text-left transition-colors hover:border-accent/50"
              >
                <div className="flex items-center gap-3">
                  <ProjectTile project={project} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{project.name}</span>
                    <span className="block truncate text-[12px] text-ink-faint">
                      {teams.length} {teams.length === 1 ? "team" : "teams"}
                      {latest && ` · active ${fmtRel(latest.lastActivityAt)}`}
                    </span>
                  </span>
                  <PendingBadge count={pendingIn(snap, teams)} />
                </div>
                <div className="mt-3 space-y-1.5">
                  {teams.slice(0, 3).map((team) => {
                    const rollup = teamRollup(snap, team);
                    return (
                      <div key={team.id} className="flex items-center gap-2 text-[12.5px]">
                        <StateDot state={rollup.state} />
                        <span className="min-w-0 truncate font-medium">{team.name}</span>
                        <span className="min-w-0 flex-1 truncate text-ink-faint">
                          {team.status === "active" ? rollup.line : team.status}
                        </span>
                      </div>
                    );
                  })}
                  {teams.length > 3 && <div className="text-[12px] text-ink-faint">and {teams.length - 3} more</div>}
                  {teams.length === 0 && <div className="text-[12.5px] text-ink-faint">No teams yet.</div>}
                </div>
              </button>
            );
          })}
        </div>
        {snap.projects.length === 0 && <Empty>No projects yet. Create one to group teams that belong together.</Empty>}
      </div>
    </div>
  );
}

function ProjectPage({ snap, project }: { snap: Snapshot; project: Project }) {
  const setView = useUi((s) => s.setView);
  const setNewTeamOpen = useUi((s) => s.setNewTeamOpen);
  const teams = teamsOf(snap, project);
  const loose = snap.teams.filter((t) => !t.projectId && t.status === "active").sort(byRecent);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex min-h-[52px] shrink-0 items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        <button
          onClick={() => setView({ kind: "projects" })}
          className="flex items-center gap-1 rounded-lg py-1 pl-1 pr-2 text-[12.5px] text-ink-soft hover:bg-hover hover:text-ink"
        >
          <ChevronLeft className="h-4 w-4" /> Projects
        </button>
        <ProjectTile project={project} size={28} />
        <span className="min-w-0 truncate text-[14px] font-semibold">{project.name}</span>
        <div className="ml-auto">
          <button onClick={() => setNewTeamOpen(true, project.id)} className={`${btnPrimaryCls} flex items-center gap-1.5`}>
            <Plus className="h-3.5 w-3.5" /> New team
          </button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/40 p-6">
        <div className="mx-auto max-w-3xl">
          <SectionTitle
            right={
              loose.length > 0 && (
                <select
                  aria-label={`Add an existing team to ${project.name}`}
                  value=""
                  onChange={(e) => e.target.value && backend.updateTeam(e.target.value, { projectId: project.id })}
                  className="rounded-full bg-chip px-2.5 py-1 text-[12px] text-ink-soft outline-none"
                >
                  <option value="">Add an existing team</option>
                  {loose.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </select>
              )
            }
          >
            Teams
          </SectionTitle>
          <Panel>
            {teams.map((team) => {
              const rollup = teamRollup(snap, team);
              const lead = rollup.members[0];
              return (
                <div key={team.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
                  <button onClick={() => setView({ kind: "team", teamId: team.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    {lead && <AgentTile agent={lead} size={30} />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{team.name}</span>
                      <span className="block truncate text-[11.5px] text-ink-faint">
                        {team.status === "active" ? rollup.line : team.status} · active {fmtRel(team.lastActivityAt)}
                      </span>
                    </span>
                  </button>
                  <PendingBadge count={rollup.pendingCards} />
                  <StateDot state={rollup.state} />
                  {team.status === "active" && (
                    <button
                      title={team.pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
                      aria-pressed={team.pinned}
                      onClick={() => backend.updateTeam(team.id, { pinned: !team.pinned })}
                      className={cn(
                        "rounded-lg p-1.5 hover:bg-hover",
                        team.pinned ? "text-accent-ink" : "text-ink-faint hover:text-ink",
                      )}
                    >
                      {team.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                    </button>
                  )}
                  <button
                    onClick={() => backend.updateTeam(team.id, { projectId: null })}
                    className="text-[12px] text-ink-faint hover:text-ink"
                  >
                    Remove
                  </button>
                </div>
              );
            })}
            {teams.length === 0 && <Empty>No teams in this project yet. Start one, or add an existing team.</Empty>}
          </Panel>
          <p className="mt-2 text-[12px] text-ink-faint">
            A team in a project only shows in the sidebar while it is pinned. Removing a team takes it out of the project and
            nothing else changes.
          </p>
        </div>
      </div>
    </div>
  );
}

export function ProjectsView({ projectId }: { projectId?: string }) {
  const snap = useSnapshot();
  if (!snap) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;
  const project = projectId ? snap.projects.find((p) => p.id === projectId) : undefined;
  return project ? <ProjectPage snap={snap} project={project} /> : <ProjectGrid snap={snap} />;
}
