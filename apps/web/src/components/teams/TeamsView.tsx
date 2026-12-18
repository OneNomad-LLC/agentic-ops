import { Plus, Users } from "lucide-react";
import { cn } from "../../lib/cn";
import { useSnapshot } from "../../hooks/useSnapshot";
import { useUi } from "../../state/ui";
import { AgentAvatar } from "../avatar/AgentAvatar";
import { StateBadge, WorkStatusBadge } from "../common/StateBadge";

function TeamRow({ name, active, onClick }: { name: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px]",
        active ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-soft hover:bg-canvas hover:text-ink",
      )}
    >
      <Users className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{name}</span>
    </button>
  );
}

export function TeamsView({ selectedTeamId }: { selectedTeamId: string | null }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const setSpawnTeamOpen = useUi((s) => s.setSpawnTeamOpen);

  if (!snap) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;

  const team = snap.teams.find((t) => t.id === selectedTeamId);
  const members = team ? snap.agents.filter((a) => team.memberAgentIds.includes(a.id)) : [];
  const teamWork = team ? snap.workItems.filter((w) => w.teamId === team.id) : [];

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-[260px] shrink-0 flex-col border-r border-line bg-panel">
        <div className="border-b border-line px-4 py-3">
          <button
            onClick={() => setSpawnTeamOpen(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-[12.5px] font-medium text-white hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" /> New team
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {snap.businesses.map((business) => {
            const teams = snap.teams.filter((t) => t.businessId === business.id);
            return (
              <div key={business.id} className="mb-4">
                <div className="mb-1.5 flex items-center gap-1.5 px-1">
                  <span className="h-2 w-2 rounded-full" style={{ background: business.color }} />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{business.name}</span>
                </div>
                {teams.map((t) => (
                  <TeamRow
                    key={t.id}
                    name={t.name}
                    active={t.id === selectedTeamId}
                    onClick={() => setView({ kind: "teams", teamId: t.id })}
                  />
                ))}
                {teams.length === 0 && <div className="px-2.5 py-1 text-[12px] text-ink-faint/70">No teams yet</div>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="min-w-0 flex-1 overflow-y-auto bg-canvas/40 p-6">
        {!team && (
          <div className="mx-auto mt-24 max-w-sm text-center">
            <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-accent-soft text-accent-ink">
              <Users className="h-5 w-5" />
            </div>
            <div className="text-[14px] font-semibold">Pick a team</div>
            <p className="mt-1 text-[12.5px] text-ink-soft">
              Teams are small squads of bots with one goal, a budget slice and a director keeping them honest.
            </p>
          </div>
        )}

        {team && (
          <div className="mx-auto max-w-3xl">
            <div className="rounded-xl border border-line bg-panel p-5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-accent">
                {snap.businesses.find((b) => b.id === team.businessId)?.name ?? "Team"}
              </div>
              <h1 className="mt-1 text-[18px] font-semibold">{team.name}</h1>
              <p className="mt-1 max-w-xl text-[13px] text-ink-soft">{team.goal}</p>
              <div className="mt-3 flex items-center gap-4 text-[12px] text-ink-faint">
                <span>${team.budgetSliceUsd}/day budget slice</span>
                <span>{team.memberAgentIds.length} members</span>
                <span>Director keeps it moving</span>
              </div>
            </div>

            <h2 className="mb-2 mt-6 text-[13px] font-semibold">Members</h2>
            <div className="grid grid-cols-2 gap-3">
              {members.map((member) => (
                <button
                  key={member.id}
                  onClick={() => setView({ kind: "chat", agentId: member.id })}
                  className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3 text-left hover:border-accent/40"
                >
                  <AgentAvatar agent={member} size={34} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{member.name}</span>
                    <span className="block truncate text-[11.5px] text-ink-soft">{member.title}</span>
                  </span>
                  <StateBadge state={member.state} />
                </button>
              ))}
            </div>

            <h2 className="mb-2 mt-6 text-[13px] font-semibold">Work</h2>
            <div className="overflow-hidden rounded-xl border border-line bg-panel">
              {teamWork.map((item) => (
                <div key={item.id} className="flex items-center justify-between border-b border-line px-4 py-2.5 last:border-b-0">
                  <span className="text-[13px]">{item.title}</span>
                  <WorkStatusBadge status={item.status} />
                </div>
              ))}
              {teamWork.length === 0 && (
                <div className="px-4 py-6 text-center text-[12.5px] text-ink-faint">No work items for this team yet.</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}