import { useMemo, useState } from "react";
import { Moon, Plus, Search, Sun, Trash2 } from "lucide-react";
import { activityKinds, teamStatuses, workStatuses, type Snapshot, type TeamStatus, type WorkItem, type WorkStatus } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { CONNECTION_ICONS } from "../../lib/icons";
import { ACTION_LABEL, WORK_STATUS_META } from "../../lib/states";
import { byRecent, teamRollup } from "../../lib/teams";
import { fmtClock, fmtRel } from "../../lib/time";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { SETTINGS_TABS, useUi, type SettingsTab } from "../../state/ui";
import { AgentTile } from "../common/AgentTile";
import { btnPrimaryCls, Chip, Empty, inputCls, PageHeader, Panel, SectionTitle } from "../common/ui";
import { CardFrame } from "../chat/CardFrame";
import { RoutineList } from "../team/TeamTabs";

const Loading = () => <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;

const Page = ({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) => (
  <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/40 p-6">
    <div className={cn("mx-auto", wide ? "max-w-5xl" : "max-w-3xl")}>{children}</div>
  </div>
);

const teamName = (snap: Snapshot, teamId: string | null) => snap.teams.find((t) => t.id === teamId)?.name ?? "Workspace";

// ---------- needs you ----------

export function InboxView() {
  const snap = useSnapshot();
  const [tab, setTab] = useState<"open" | "decided" | "rules">("open");
  if (!snap) return <Loading />;
  const decidable = snap.cards.filter((c) => c.kind !== "info");
  const open = decidable.filter((c) => c.status === "pending");
  const decided = decidable.filter((c) => c.status !== "pending").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const shown = tab === "open" ? open : decided;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Needs you" hint="Every card waiting on a decision, what you decided before, and your standing rules">
        <Chip on={tab === "open"} onClick={() => setTab("open")}>
          Open {open.length}
        </Chip>
        <Chip on={tab === "decided"} onClick={() => setTab("decided")}>
          Decided
        </Chip>
        <Chip on={tab === "rules"} onClick={() => setTab("rules")}>
          Rules {snap.rules.length}
        </Chip>
      </PageHeader>
      <Page>
        {tab !== "rules" && (
          <div className="space-y-4">
            {shown.map((card) => (
              <div key={card.id}>
                <div className="mb-1.5 text-[11.5px] text-ink-faint">
                  {teamName(snap, card.teamId)} · {fmtRel(card.createdAt)}
                </div>
                <CardFrame card={card} agents={snap.agents} wide />
              </div>
            ))}
            {shown.length === 0 && <Empty>{tab === "open" ? "Nothing is waiting on you." : "No past decisions yet."}</Empty>}
          </div>
        )}
        {tab === "rules" && (
          <>
            <p className="mb-3 text-[12.5px] text-ink-soft">
              A rule lets a kind of action through without asking. Every use is written to the activity record.
            </p>
            <Panel>
              {snap.rules.map((rule) => (
                <div key={rule.id} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{rule.label}</span>
                    <span className="block text-[11.5px] text-ink-faint">
                      {ACTION_LABEL[rule.action]} · {teamName(snap, rule.teamId)} · used {rule.uses} {rule.uses === 1 ? "time" : "times"} · set{" "}
                      {fmtRel(rule.createdAt)}
                    </span>
                  </span>
                  <button title="Remove this rule" onClick={() => backend.removeRule(rule.id)} className="rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {snap.rules.length === 0 && <Empty>No standing rules. Tick "Always allow this" on a card to make one.</Empty>}
            </Panel>
          </>
        )}
      </Page>
    </div>
  );
}

// ---------- work board ----------

function WorkCard({ snap, item }: { snap: Snapshot; item: WorkItem }) {
  const setView = useUi((s) => s.setView);
  const assignee = snap.agents.find((a) => a.id === item.assigneeAgentId);
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", item.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      className="cursor-grab rounded-lg border border-line bg-panel p-2.5 active:cursor-grabbing"
    >
      <div className="text-[12.5px] font-medium leading-snug">{item.title}</div>
      <div className="mt-2 flex items-center gap-1.5">
        {assignee && <AgentTile agent={assignee} size={16} />}
        <span className="max-w-[60%] shrink-0 truncate text-[11px] text-ink-soft">{assignee?.name ?? "Unassigned"}</span>
        <button onClick={() => setView({ kind: "team", teamId: item.teamId, tab: "work" })} className="min-w-0 flex-1 truncate text-right text-[10.5px] text-ink-faint hover:text-ink">
          {teamName(snap, item.teamId)}
        </button>
      </div>
    </div>
  );
}

export function WorkBoard() {
  const snap = useSnapshot();
  const [dragOver, setDragOver] = useState<WorkStatus | null>(null);
  const [filter, setFilter] = useState("all");
  if (!snap) return <Loading />;

  const teams = snap.teams.filter((t) => t.status === "active").sort(byRecent);
  const visible = snap.workItems.filter((w) => {
    const team = snap.teams.find((t) => t.id === w.teamId);
    if (!team || team.status !== "active") return false;
    if (filter === "all") return true;
    return filter.startsWith("p:") ? team.projectId === filter.slice(2) : team.id === filter;
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <PageHeader title="Work board" hint="Drag a card to move it. Moving one to Working wakes whoever it's assigned to.">
        <select aria-label="Filter the board" value={filter} onChange={(e) => setFilter(e.target.value)} className={cn(inputCls, "w-52 py-1.5")}>
          <option value="all">All teams</option>
          {snap.projects.map((project) => (
            <option key={project.id} value={`p:${project.id}`}>
              Project: {project.name}
            </option>
          ))}
          {teams.map((team) => (
            <option key={team.id} value={team.id}>
              {team.name}
            </option>
          ))}
        </select>
      </PageHeader>
      <div className="flex min-h-0 flex-1 gap-2.5 overflow-x-auto p-4">
        {workStatuses.map((status) => {
          const meta = WORK_STATUS_META[status];
          const items = visible.filter((w) => w.status === status);
          return (
            <div
              key={status}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(status);
              }}
              onDragLeave={() => setDragOver((prev) => (prev === status ? null : prev))}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData("text/plain");
                if (id) backend.moveWorkItem(id, status);
                setDragOver(null);
              }}
              className={cn(
                "flex min-w-[168px] flex-1 flex-col rounded-xl border transition-colors",
                dragOver === status ? "border-accent bg-accent-soft/40" : "border-line bg-panel/40",
              )}
            >
              <div className="flex items-center gap-2 px-3 pb-2 pt-2.5">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
                <span className="text-[12px] font-medium">{meta.label}</span>
                <span className="ml-auto text-[11px] tabular-nums text-ink-faint">{items.length}</span>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
                {items.map((item) => (
                  <WorkCard key={item.id} snap={snap} item={item} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------- all teams ----------

export function AllTeamsView() {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<TeamStatus | "all">("all");
  if (!snap) return <Loading />;
  const teams = snap.teams
    .filter((t) => (status === "all" || t.status === status) && t.name.toLowerCase().includes(query.toLowerCase()))
    .sort(byRecent);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="All teams" hint="Including parked and archived. A quiet team parks itself and stays here intact.">
        <Chip on={status === "all"} onClick={() => setStatus("all")}>
          All
        </Chip>
        {teamStatuses.map((s) => (
          <Chip key={s} on={status === s} onClick={() => setStatus(s)}>
            <span className="capitalize">{s}</span>
          </Chip>
        ))}
      </PageHeader>
      <Page>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a team by name" className={cn(inputCls, "mb-3")} />
        <Panel>
          {teams.map((team) => {
            const rollup = teamRollup(snap, team);
            const project = snap.projects.find((p) => p.id === team.projectId);
            return (
              <div key={team.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
                <button onClick={() => setView({ kind: "team", teamId: team.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  {rollup.members[0] && <AgentTile agent={rollup.members[0]} size={28} />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{team.name}</span>
                    <span className="block truncate text-[11.5px] text-ink-faint">
                      {rollup.members.map((m) => m.name).join(", ")}
                      {project && ` · ${project.name}`} · active {fmtRel(team.lastActivityAt)}
                    </span>
                  </span>
                </button>
                <span className="rounded-full bg-chip px-2 py-0.5 text-[11px] capitalize text-ink-soft">{team.status}</span>
                {team.status !== "active" && (
                  <button onClick={() => backend.updateTeam(team.id, { status: "active" })} className="text-[12px] font-medium text-accent-ink hover:underline">
                    Reopen
                  </button>
                )}
              </div>
            );
          })}
          {teams.length === 0 && <Empty>No teams match.</Empty>}
        </Panel>
      </Page>
    </div>
  );
}

// ---------- usage ----------

function LimitInput({ label, unit, value, onChange }: { label: string; unit: string; value: number | null; onChange: (v: number | null) => void }) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  return (
    <label className="flex items-center gap-2 text-[12.5px] text-ink-soft">
      <span className="w-36 shrink-0">{label}</span>
      <input
        type="number"
        min={0}
        value={draft}
        placeholder="No limit"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const parsed = Number(draft);
          onChange(draft.trim() === "" || !Number.isFinite(parsed) || parsed <= 0 ? null : parsed);
        }}
        className={cn(inputCls, "w-28")}
      />
      <span className="text-ink-faint">{unit}</span>
    </label>
  );
}

function UsageView() {
  const snap = useSnapshot();
  const [by, setBy] = useState<"team" | "member" | "model">("team");
  const days = useMemo(() => {
    const map = new Map<string, { usd: number; pct: number }>();
    for (const row of snap?.usage ?? []) {
      const day = map.get(row.date) ?? { usd: 0, pct: 0 };
      map.set(row.date, { usd: day.usd + row.payPerUseUsd, pct: day.pct + row.planSharePct });
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [snap?.usage]);
  if (!snap) return <Loading />;

  const groups = new Map<string, { usd: number; pct: number }>();
  for (const row of snap.usage) {
    const key =
      by === "team"
        ? teamName(snap, row.teamId)
        : by === "member"
          ? (snap.agents.find((a) => a.id === row.memberId)?.name ?? "Unknown")
          : row.model;
    const group = groups.get(key) ?? { usd: 0, pct: 0 };
    groups.set(key, { usd: group.usd + row.payPerUseUsd, pct: group.pct + row.planSharePct });
  }
  const rows = [...groups.entries()].sort(([, a], [, b]) => b.usd + b.pct - (a.usd + a.pct));
  const totalUsd = rows.reduce((sum, [, g]) => sum + g.usd, 0);
  const totalPct = rows.reduce((sum, [, g]) => sum + g.pct, 0);
  const peak = Math.max(1, ...days.map(([, d]) => d.pct));
  const ws = snap.workspace;

  return (
    <Page>
      <p className="mb-4 text-[12.5px] text-ink-soft">Last 14 days. Subscription use is tracked but never charged to money budgets.</p>
      <div className="grid grid-cols-2 gap-3">
        <Panel className="p-4">
          <div className="text-[12px] text-ink-soft">Pay-per-use</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums">${totalUsd.toFixed(2)}</div>
          <div className="text-[11.5px] text-ink-faint">{ws.budgetMonthlyUsd ? `limit is $${ws.budgetMonthlyUsd} a month` : "no overall limit"}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-[12px] text-ink-soft">Subscription plan used</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums">{totalPct.toFixed(0)}%</div>
          <div className="text-[11.5px] text-ink-faint">{ws.planShareLimitPct ? `everything pauses at ${ws.planShareLimitPct}%` : "no overall limit"}</div>
        </Panel>
      </div>

      <SectionTitle>Plan use by day</SectionTitle>
      <Panel className="p-4">
        <div className="flex h-28 items-end gap-1.5">
          {days.map(([date, day]) => (
            <div key={date} className="flex h-full flex-1 flex-col justify-end" title={`${date}: ${day.pct.toFixed(1)}% of plan, $${day.usd.toFixed(2)}`}>
              <div className="rounded-t bg-accent/70" style={{ height: `${(day.pct / peak) * 100}%` }} />
            </div>
          ))}
        </div>
        <div className="mt-2 flex justify-between text-[10.5px] text-ink-faint">
          <span>{days[0]?.[0]}</span>
          <span>{days[days.length - 1]?.[0]}</span>
        </div>
      </Panel>

      <SectionTitle
        right={
          <div className="flex gap-1.5">
            <Chip on={by === "team"} onClick={() => setBy("team")}>
              By team
            </Chip>
            <Chip on={by === "member"} onClick={() => setBy("member")}>
              By member
            </Chip>
            <Chip on={by === "model"} onClick={() => setBy("model")}>
              By model
            </Chip>
          </div>
        }
      >
        Breakdown
      </SectionTitle>
      <Panel>
        {rows.map(([name, group]) => (
          <div key={name} className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-b-0">
            <span className={cn("min-w-0 flex-1 truncate", by === "model" && "font-mono text-[12px]")}>{name}</span>
            <span className="w-24 text-right tabular-nums text-ink-soft">${group.usd.toFixed(2)}</span>
            <span className="w-24 text-right tabular-nums text-ink-soft">{group.pct.toFixed(1)}% of plan</span>
          </div>
        ))}
      </Panel>

      <SectionTitle>Limits across everything</SectionTitle>
      <Panel className="space-y-3 p-4">
        <LimitInput label="Pay-per-use" unit="dollars a month" value={ws.budgetMonthlyUsd} onChange={(budgetMonthlyUsd) => backend.updateWorkspace({ budgetMonthlyUsd })} />
        <LimitInput label="Subscription" unit="percent of the plan" value={ws.planShareLimitPct} onChange={(planShareLimitPct) => backend.updateWorkspace({ planShareLimitPct })} />
        <LimitInput
          label="Workers at once"
          unit="across every team"
          value={ws.workerCapGlobal}
          onChange={(cap) => backend.updateWorkspace({ workerCapGlobal: Math.max(1, Math.round(cap ?? 1)) })}
        />
        <p className="text-[12px] text-ink-faint">Leave a limit empty for none. Each team has its own limits on its Budget tab.</p>
      </Panel>
    </Page>
  );
}

// ---------- activity ----------

function ActivityView() {
  const snap = useSnapshot();
  const [kind, setKind] = useState<string>("all");
  if (!snap) return <Loading />;
  const entries = snap.activity.filter((e) => kind === "all" || e.kind === kind);
  return (
    <Page>
      <p className="mb-4 text-[12.5px] text-ink-soft">A permanent record of what was done, approved, allowed by rule or carried between teams</p>
      <div className="mb-3 flex flex-wrap gap-1.5">
        <Chip on={kind === "all"} onClick={() => setKind("all")}>
          All
        </Chip>
        {activityKinds.map((k) => (
          <Chip key={k} on={kind === k} onClick={() => setKind(k)}>
            <span className="capitalize">{k.replace("_", " ")}</span>
          </Chip>
        ))}
      </div>
      <Panel>
        {entries.map((entry) => (
          <div key={entry.id} className="flex items-baseline gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-b-0">
            <span className="w-28 shrink-0 text-[11.5px] text-ink-faint">
              {fmtRel(entry.at)} · {fmtClock(entry.at)}
            </span>
            <span className="w-24 shrink-0 truncate font-medium">{entry.actor}</span>
            <span className="min-w-0 flex-1 text-ink-soft">{entry.text}</span>
            <span className="shrink-0 text-[11.5px] text-ink-faint">{teamName(snap, entry.teamId)}</span>
          </div>
        ))}
        {entries.length === 0 && <Empty>Nothing of this kind yet.</Empty>}
      </Panel>
    </Page>
  );
}

// ---------- connections ----------

function ConnectionsView() {
  const snap = useSnapshot();
  if (!snap) return <Loading />;
  const teams = snap.teams.filter((t) => t.status === "active").sort(byRecent);
  return (
    <Page>
      <p className="mb-4 text-[12.5px] text-ink-soft">Connected once here, then granted to teams one by one. No team has anything by default.</p>
      <Panel>
        {snap.connections.map((connection) => {
          const Icon = CONNECTION_ICONS[connection.kind];
          const ungranted = teams.filter((t) => !connection.teamIds.includes(t.id));
          return (
            <div key={connection.id} className="border-b border-line px-4 py-3 last:border-b-0">
              <div className="flex items-center gap-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{connection.label}</span>
                  <span className="block truncate text-[11.5px] text-ink-faint">{connection.account}</span>
                </span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-medium",
                    connection.status === "connected" ? "bg-good-bg text-good-ink" : "bg-warn-bg text-warn-ink",
                  )}
                >
                  {connection.status === "connected" ? "Connected" : "Sign in again"}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-10">
                {connection.teamIds.map((teamId) => (
                  <button
                    key={teamId}
                    title="Remove this team's access"
                    onClick={() => backend.setConnectionGranted(connection.id, teamId, false)}
                    className="rounded-full bg-accent-soft px-2 py-0.5 text-[11.5px] text-accent-ink hover:line-through"
                  >
                    {teamName(snap, teamId)}
                  </button>
                ))}
                {connection.teamIds.length === 0 && <span className="text-[11.5px] text-ink-faint">No team can use this</span>}
                {ungranted.length > 0 && (
                  <select
                    aria-label={`Grant ${connection.label} to a team`}
                    value=""
                    onChange={(e) => e.target.value && backend.setConnectionGranted(connection.id, e.target.value, true)}
                    className="rounded-full bg-chip px-2 py-0.5 text-[11.5px] text-ink-soft outline-none"
                  >
                    <option value="">Grant to a team</option>
                    {ungranted.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          );
        })}
      </Panel>
    </Page>
  );
}

// ---------- settings ----------

const SETTINGS_LABEL: Record<SettingsTab, string> = {
  connections: "Connections",
  usage: "Usage",
  activity: "Activity",
  appearance: "Appearance",
};

function AppearanceView() {
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  return (
    <Page>
      <SectionTitle>Theme</SectionTitle>
      <div className="flex gap-1.5">
        <Chip on={theme === "dark"} onClick={() => setTheme("dark")}>
          <span className="flex items-center gap-1.5">
            <Moon className="h-3.5 w-3.5" /> Dark
          </span>
        </Chip>
        <Chip on={theme === "light"} onClick={() => setTheme("light")}>
          <span className="flex items-center gap-1.5">
            <Sun className="h-3.5 w-3.5" /> Light
          </span>
        </Chip>
      </div>
      <p className="mt-2 text-[12px] text-ink-faint">Saved in this browser.</p>
    </Page>
  );
}

export function SettingsView({ tab = "connections" }: { tab?: SettingsTab }) {
  const setView = useUi((s) => s.setView);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Settings" hint="Accounts, usage, the activity record and how the app looks" />
      <nav className="flex shrink-0 gap-1 border-b border-line bg-panel px-5">
        {SETTINGS_TABS.map((value) => (
          <button
            key={value}
            onClick={() => setView({ kind: "settings", tab: value })}
            className={cn(
              "border-b-2 px-3 pb-2 pt-2.5 text-[13px] font-medium",
              tab === value ? "border-accent text-accent-ink" : "border-transparent text-ink-soft hover:text-ink",
            )}
          >
            {SETTINGS_LABEL[value]}
          </button>
        ))}
      </nav>
      {tab === "connections" && <ConnectionsView />}
      {tab === "usage" && <UsageView />}
      {tab === "activity" && <ActivityView />}
      {tab === "appearance" && <AppearanceView />}
    </div>
  );
}

// ---------- routines ----------

export function RoutinesView() {
  const snap = useSnapshot();
  const setNewRoutineOpen = useUi((s) => s.setNewRoutineOpen);
  if (!snap) return <Loading />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Routines" hint="Scheduled work across every team. Members set these up and tell you, and so can you.">
        <button onClick={() => setNewRoutineOpen(true)} className={cn(btnPrimaryCls, "flex items-center gap-1.5")}>
          <Plus className="h-3.5 w-3.5" /> New routine
        </button>
      </PageHeader>
      <Page>
        <RoutineList snap={snap} />
      </Page>
    </div>
  );
}

// ---------- search ----------

interface Hit {
  key: string;
  kind: string;
  teamId: string | null;
  title: string;
  excerpt: string;
  open: () => void;
}

export function SearchView() {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const [query, setQuery] = useState("");
  if (!snap) return <Loading />;

  const q = query.trim().toLowerCase();
  const hits: Hit[] = [];
  if (q.length >= 2) {
    const has = (text: string) => text.toLowerCase().includes(q);
    for (const team of snap.teams) {
      if (has(team.name) || has(team.goal ?? "")) {
        hits.push({ key: team.id, kind: "Team", teamId: team.id, title: team.name, excerpt: team.goal ?? "", open: () => setView({ kind: "team", teamId: team.id }) });
      }
    }
    for (const message of snap.threads) {
      if (message.kind !== "text" || !has(message.text)) continue;
      const owner = snap.agents.find((a) => a.id === message.threadId);
      hits.push({
        key: message.id,
        kind: "Chat",
        teamId: owner?.teamId ?? null,
        title: `${message.author === "user" ? "You" : (owner?.name ?? "Bot")} · ${fmtRel(message.createdAt)}`,
        excerpt: message.text,
        open: () => (owner?.teamId ? setView({ kind: "team", teamId: owner.teamId, memberId: owner.id, tab: "chat" }) : setView({ kind: "director" })),
      });
    }
    for (const note of snap.notes) {
      if (has(note.title) || has(note.body)) {
        hits.push({ key: note.id, kind: "Note", teamId: note.teamId, title: note.title, excerpt: note.body, open: () => setView({ kind: "team", teamId: note.teamId, tab: "notes" }) });
      }
    }
    for (const file of snap.files) {
      if (has(file.path)) {
        hits.push({ key: file.id, kind: "File", teamId: file.teamId, title: file.path, excerpt: "", open: () => setView({ kind: "team", teamId: file.teamId, tab: "files" }) });
      }
    }
    for (const item of snap.workItems) {
      if (has(item.title)) {
        hits.push({ key: item.id, kind: "Work", teamId: item.teamId, title: item.title, excerpt: WORK_STATUS_META[item.status].label, open: () => setView({ kind: "team", teamId: item.teamId, tab: "work" }) });
      }
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Search" hint="Across every team's chats, notes, files and work. Only you can look across teams like this." />
      <Page>
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-faint" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search everything" className={cn(inputCls, "pl-9")} />
        </div>
        <Panel>
          {hits.map((hit) => (
            <button key={`${hit.kind}-${hit.key}`} onClick={hit.open} className="flex w-full items-baseline gap-3 border-b border-line px-4 py-2.5 text-left last:border-b-0 hover:bg-hover">
              <span className="w-12 shrink-0 text-[11px] font-medium text-ink-faint">{hit.kind}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{hit.title}</span>
                {hit.excerpt && <span className="block truncate text-[12px] text-ink-soft">{hit.excerpt}</span>}
              </span>
              <span className="shrink-0 text-[11.5px] text-ink-faint">{teamName(snap, hit.teamId)}</span>
            </button>
          ))}
          {hits.length === 0 && <Empty>{q.length < 2 ? "Type at least two letters." : "Nothing found."}</Empty>}
        </Panel>
      </Page>
    </div>
  );
}
