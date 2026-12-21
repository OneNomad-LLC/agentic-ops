import { useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpRight, Bot as BotIcon, Gauge, History, type LucideIcon, Moon, Palette, Plug, Plus, Search, Shield, Sun, Trash2, X } from "lucide-react";
import { activityKinds, CONNECTION_KINDS, connectionKinds, workStatuses, type Bot, type Snapshot, type WorkItem, type WorkStatus } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { CONNECTION_ICONS } from "../../lib/icons";
import { activeAgents, botName, byRecent, projectName } from "../../lib/bots";
import { ACTION_LABEL, WORK_STATUS_META } from "../../lib/states";
import { fmtClock, fmtRel } from "../../lib/time";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { SETTINGS_TABS, useUi, type SettingsTab, type View } from "../../state/ui";
import { BotTile } from "../common/BotTile";
import { btnCls, btnPrimaryCls, Chip, Empty, inputCls, PageHeader, Panel, SectionTitle, Toggle } from "../common/ui";
import { CardFrame } from "../chat/CardFrame";
import { RoutineList } from "../panels";
import { ClaudeAccountPanel } from "./ClaudeAccountPanel";
import { SecuritySettings } from "../../auth/SecuritySettings";
import { Dot, Select } from "../common/Select";

const Loading = () => <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;

const Page = ({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) => (
  <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/40 p-6">
    <div className={cn("mx-auto", wide ? "max-w-5xl" : "max-w-3xl")}>{children}</div>
  </div>
);

/** Where a bot's conversation lives. A sub-chat is watched from its chat. */
function conversationOf(bot: Bot): View {
  if (bot.kind === "director") return { kind: "director" };
  if (bot.kind === "agent") return { kind: "agent", agentId: bot.id };
  if (bot.kind === "subchat" && bot.parentId) return { kind: "chat", chatId: bot.parentId, tab: "subchats", subchatId: bot.id };
  return { kind: "chat", chatId: bot.id };
}

/** Project and bot names, whichever apply. */
const originOf = (snap: Snapshot, projectId: string | null, botId: string | null) =>
  [projectName(snap, projectId), botName(snap, botId)].filter(Boolean).join(" · ");

// ---------- needs you ----------

export function InboxView() {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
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
            {shown.map((card) => {
              const bot = snap.bots.find((b) => b.id === card.botId);
              return (
                <div key={card.id}>
                  <div className="mb-1.5 flex items-center gap-2 text-[11.5px] text-ink-faint">
                    <span className="min-w-0 truncate">
                      {originOf(snap, card.projectId, card.botId)} · {fmtRel(card.createdAt)}
                    </span>
                    {bot && (
                      <button onClick={() => setView(conversationOf(bot))} className="ml-auto flex shrink-0 items-center gap-0.5 text-accent-ink hover:underline">
                        Open conversation <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <CardFrame card={card} bots={snap.bots} wide />
                </div>
              );
            })}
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
                      {ACTION_LABEL[rule.action]} · {projectName(snap, rule.projectId) ?? (botName(snap, rule.agentId) || "Chats with no project")} · used {rule.uses} {rule.uses === 1 ? "time" : "times"} · set{" "}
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
  const assignee = snap.bots.find((b) => b.id === item.assigneeId);
  // An agent's own item has no project.
  const agent = !item.projectId && assignee?.kind === "agent" ? assignee : undefined;
  const origin = projectName(snap, item.projectId) ?? agent?.name;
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
        {assignee && <BotTile bot={assignee} size={16} />}
        <span className="max-w-[60%] shrink-0 truncate text-[11px] text-ink-soft">{assignee?.name ?? "Unassigned"}</span>
        {origin && (
          <button
            onClick={() =>
              setView(item.projectId ? { kind: "projects", projectId: item.projectId, tab: "work" } : { kind: "agent", agentId: agent!.id, tab: "work" })
            }
            className="min-w-0 flex-1 truncate text-right text-[10.5px] text-ink-faint hover:text-ink"
          >
            {origin}
          </button>
        )}
      </div>
    </div>
  );
}

export function WorkBoard() {
  const snap = useSnapshot();
  const [dragOver, setDragOver] = useState<WorkStatus | null>(null);
  const [filter, setFilter] = useState("all");
  if (!snap) return <Loading />;

  const projects = snap.projects.filter((p) => p.status === "active").sort(byRecent);
  const agents = activeAgents(snap);
  const visible = snap.workItems.filter((w) => {
    const live = w.projectId ? projects.some((p) => p.id === w.projectId) : !snap.bots.find((b) => b.id === w.assigneeId)?.archivedAt;
    if (!live) return false;
    if (filter === "all") return true;
    return filter.startsWith("p:") ? w.projectId === filter.slice(2) : w.assigneeId === filter.slice(2);
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <PageHeader title="Work board" hint="Drag a card to move it. Moving one to Working wakes whoever it's assigned to.">
        <Select
          ariaLabel="Filter the board"
          size="compact"
          align="end"
          value={filter}
          onChange={setFilter}
          className="w-56"
          groups={[
            { label: "Everything", options: [{ value: "all", label: "All work" }] },
            {
              label: "Projects",
              options: projects.map((project) => ({ value: `p:${project.id}`, label: project.name, icon: <Dot color={project.color} /> })),
            },
            {
              label: "Agents",
              options: agents.map((agent) => ({ value: `a:${agent.id}`, label: agent.name, icon: <BotTile bot={agent} size={16} /> })),
            },
          ]}
        />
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

/** A setting that always has a value: anything invalid puts the old one back. */
function CountInput({ label, unit, value, onChange }: { label: string; unit: string; value: number; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  return (
    <label className="flex items-center gap-2 text-[12.5px] text-ink-soft">
      <span className="w-36 shrink-0">{label}</span>
      <input
        type="number"
        min={1}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const parsed = Math.round(Number(draft));
          if (parsed >= 1) {
            setDraft(String(parsed));
            onChange(parsed);
          } else setDraft(String(value));
        }}
        className={cn(inputCls, "w-28")}
      />
      <span className="text-ink-faint">{unit}</span>
    </label>
  );
}

function UsageView() {
  const snap = useSnapshot();
  const [by, setBy] = useState<"project" | "agent" | "model">("project");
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
    const bot = snap.bots.find((b) => b.id === row.botId);
    const agent = bot?.kind === "agent" || bot?.kind === "director" ? bot.name : null;
    const key =
      by === "model"
        ? row.model
        : by === "agent"
          ? (agent ?? "Chats")
          : (projectName(snap, row.projectId) ?? (agent ? "Agents" : "Chats with no project"));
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
            <Chip on={by === "project"} onClick={() => setBy("project")}>
              By project
            </Chip>
            <Chip on={by === "agent"} onClick={() => setBy("agent")}>
              By agent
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
        <CountInput label="Sub-chats" unit="at once in one chat" value={ws.subchatCapPerChat} onChange={(subchatCapPerChat) => backend.updateWorkspace({ subchatCapPerChat })} />
        <CountInput label="Running at once" unit="across everything" value={ws.runningCapGlobal} onChange={(runningCapGlobal) => backend.updateWorkspace({ runningCapGlobal })} />
        <CountInput label="Park projects after" unit="idle days" value={ws.parkAfterIdleDays} onChange={(parkAfterIdleDays) => backend.updateWorkspace({ parkAfterIdleDays })} />
        <CountInput label="Cards expire after" unit="days" value={ws.cardExpiryDays} onChange={(cardExpiryDays) => backend.updateWorkspace({ cardExpiryDays })} />
        <p className="text-[12px] text-ink-faint">Leave a money or plan limit empty for none. Projects and agents have their own limits on their Budget tab.</p>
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
      <p className="mb-4 text-[12.5px] text-ink-soft">A permanent record of what was done, approved, allowed by rule or carried between projects and agents</p>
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
            <span className="shrink-0 text-[11.5px] text-ink-faint">{originOf(snap, entry.projectId, entry.botId)}</span>
          </div>
        ))}
        {entries.length === 0 && <Empty>Nothing of this kind yet.</Empty>}
      </Panel>
    </Page>
  );
}

// ---------- connections ----------

function usedBy(snap: Snapshot, grantedTo: string[]): string {
  const projects = snap.projects.filter((p) => grantedTo.includes(p.id) && p.status !== "archived").length;
  const agents = activeAgents(snap).filter((a) => grantedTo.includes(a.id)).length;
  const parts = [
    projects ? `${projects} ${projects === 1 ? "project" : "projects"}` : "",
    agents ? `${agents} ${agents === 1 ? "agent" : "agents"}` : "",
  ].filter(Boolean);
  return parts.length ? `Used by ${parts.join(" and ")}` : "Not used by any project or agent";
}

function ConnectionsView() {
  const snap = useSnapshot();
  if (!snap) return <Loading />;
  const available = connectionKinds.filter((kind) => !snap.connections.some((c) => c.kind === kind));
  return (
    <Page>
      <ClaudeAccountPanel />
      <SectionTitle>Accounts</SectionTitle>
      <p className="mb-4 text-[12.5px] text-ink-soft">
        Accounts are connected once here. Each project and agent switches on what it may use from its own Access tab. Chats with
        no project can use any account that is on.
      </p>
      {snap.connections.length > 0 && <Panel>
        {snap.connections.map((connection) => {
          const Icon = CONNECTION_ICONS[connection.kind];
          return (
            <div key={connection.id} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
                <Icon className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">
                  {connection.label} <span className="font-normal text-ink-faint">· {connection.account}</span>
                </span>
                <span className="block truncate text-[11.5px] text-ink-faint">
                  {connection.enabled ? usedBy(snap, connection.grantedTo) : "Off. Nothing can use it."}
                </span>
              </span>
              <span
                className={cn(
                  "w-[88px] shrink-0 rounded-full px-2 py-0.5 text-center text-[11px] font-medium",
                  connection.status === "connected" ? "bg-good-bg text-good-ink" : "bg-warn-bg text-warn-ink",
                )}
              >
                {connection.status === "connected" ? "Connected" : "Sign in again"}
              </span>
              <Toggle
                on={connection.enabled}
                label={`${connection.label} enabled`}
                onToggle={() => backend.setConnectionEnabled(connection.id, !connection.enabled)}
              />
            </div>
          );
        })}
      </Panel>}
      {available.length > 0 && (
        <>
          <SectionTitle>Not connected</SectionTitle>
          <Panel>
            {available.map((kind) => {
              const Icon = CONNECTION_ICONS[kind];
              const { label, description } = CONNECTION_KINDS[kind];
              return (
                <div key={kind} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-faint">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-ink-soft">{label}</span>
                    <span className="block truncate text-[11.5px] text-ink-faint">{description}</span>
                  </span>
                  <button onClick={() => backend.addConnection(kind)} className={cn(btnCls, "inline-flex shrink-0 items-center gap-1.5")}>
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              );
            })}
          </Panel>
        </>
      )}
    </Page>
  );
}

// ---------- agents ----------

function AgentsView() {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  if (!snap) return <Loading />;
  const archived = snap.bots.filter((b) => b.kind === "agent" && b.archivedAt).sort(byRecent);
  return (
    <Page>
      <SectionTitle>Archived agents</SectionTitle>
      <Panel>
        {archived.map((agent) => (
          <div key={agent.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
            <button onClick={() => setView({ kind: "agent", agentId: agent.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <BotTile bot={agent} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{agent.name}</span>
                <span className="block truncate text-[11.5px] text-ink-faint">
                  {agent.title} · archived {fmtRel(agent.archivedAt!)}
                </span>
              </span>
            </button>
            <button onClick={() => backend.setBotArchived(agent.id, false)} className={btnCls}>
              Reopen
            </button>
          </div>
        ))}
        {archived.length === 0 && <Empty>No archived agents.</Empty>}
      </Panel>

      <SectionTitle>Templates</SectionTitle>
      <Panel>
        {snap.templates.map((template) => (
          <div key={template.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
            <BotTile bot={{ icon: template.icon, color: "#8b8b9a" }} size={28} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{template.name}</span>
              <span className="block truncate text-[11.5px] text-ink-faint">{template.title}</span>
            </span>
            <span className="shrink-0 font-mono text-[11.5px] text-ink-faint">{template.model}</span>
          </div>
        ))}
        {snap.templates.length === 0 && <Empty>No templates yet.</Empty>}
      </Panel>
    </Page>
  );
}

// ---------- settings ----------

const SETTINGS_LABEL: Record<SettingsTab, { label: string; icon: LucideIcon }> = {
  agents: { label: "Agents", icon: BotIcon },
  connections: { label: "Connections", icon: Plug },
  security: { label: "Security", icon: Shield },
  usage: { label: "Usage", icon: Gauge },
  activity: { label: "Activity", icon: History },
  appearance: { label: "Appearance", icon: Palette },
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

export function SettingsModal() {
  const tab = useUi((s) => s.settingsTab);
  const setTab = useUi((s) => s.setSettingsTab);
  return (
    <Dialog.Root open={tab !== null} onOpenChange={(open) => !open && setTab(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          className="fixed left-1/2 top-1/2 z-50 flex h-[min(760px,calc(100vh-48px))] w-[min(1040px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl outline-none"
        >
          <nav className="flex w-[200px] shrink-0 flex-col gap-0.5 border-r border-line p-2">
            <Dialog.Title className="px-2.5 pb-2 pt-2 text-[14px] font-semibold">Settings</Dialog.Title>
            {SETTINGS_TABS.map((value) => {
              const { label, icon: Icon } = SETTINGS_LABEL[value];
              return (
                <button
                  key={value}
                  onClick={() => setTab(value)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px]",
                    tab === value ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-soft hover:bg-hover hover:text-ink",
                  )}
                >
                  <Icon className="h-4 w-4" /> {label}
                </button>
              );
            })}
          </nav>
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex min-h-[52px] shrink-0 items-center justify-between border-b border-line px-5">
              <span className="text-[14px] font-semibold">{tab && SETTINGS_LABEL[tab].label}</span>
              <Dialog.Close aria-label="Close" className="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </header>
            {tab === "agents" && <AgentsView />}
            {tab === "connections" && <ConnectionsView />}
            {tab === "security" && <SecuritySettings />}
            {tab === "usage" && <UsageView />}
            {tab === "activity" && <ActivityView />}
            {tab === "appearance" && <AppearanceView />}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ---------- routines ----------

export function RoutinesView() {
  const snap = useSnapshot();
  const setNewRoutineOpen = useUi((s) => s.setNewRoutineOpen);
  if (!snap) return <Loading />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Routines" hint="Scheduled work across projects and agents. They can set these up and tell you, and so can you.">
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
  origin: string;
  title: string;
  excerpt: string;
  open?: View;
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
    const botById = new Map(snap.bots.map((b) => [b.id, b]));
    for (const message of snap.threads) {
      if (message.kind !== "text" || !has(message.text)) continue;
      const bot = botById.get(message.threadId);
      const author = message.author === "user" ? "You" : (botById.get(message.botId ?? "")?.name ?? bot?.name ?? "Bot");
      hits.push({
        key: message.id,
        kind: "Chat",
        origin: originOf(snap, bot?.projectId ?? null, bot?.id ?? null),
        title: `${author} · ${fmtRel(message.createdAt)}`,
        excerpt: message.text,
        open: bot && conversationOf(bot),
      });
    }
    for (const note of snap.notes) {
      if (!has(note.title) && !has(note.body)) continue;
      const bot = botById.get(note.botId ?? "");
      hits.push({
        key: note.id,
        kind: note.projectId ? "Note" : "Memory",
        origin: originOf(snap, note.projectId, note.botId),
        title: note.title,
        excerpt: note.body,
        open: note.projectId
          ? { kind: "projects", projectId: note.projectId, tab: "notes" }
          : bot && (bot.kind === "agent" ? { kind: "agent", agentId: bot.id, tab: "memory" } : conversationOf(bot)),
      });
    }
    for (const file of snap.files) {
      if (!has(file.path)) continue;
      // A file in the personal folder opens the chat that wrote it.
      const bot = botById.get(file.botId ?? (file.projectId ? "" : (file.byId ?? "")));
      hits.push({
        key: file.id,
        kind: "File",
        origin: originOf(snap, file.projectId, file.botId) || "Personal folder",
        title: file.path,
        excerpt: "",
        open: file.projectId
          ? { kind: "projects", projectId: file.projectId, tab: "files" }
          : bot && (bot.kind === "agent" ? { kind: "agent", agentId: bot.id, tab: "files" } : conversationOf(bot)),
      });
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Search" hint="Across every chat, note and file. Only you can look across projects like this." />
      <Page>
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-faint" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search everything" className={cn(inputCls, "pl-9")} />
        </div>
        <Panel>
          {hits.map((hit) => (
            <button key={`${hit.kind}-${hit.key}`} onClick={() => hit.open && setView(hit.open)} className="flex w-full items-baseline gap-3 border-b border-line px-4 py-2.5 text-left last:border-b-0 hover:bg-hover">
              <span className="w-12 shrink-0 text-[11px] font-medium text-ink-faint">{hit.kind}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{hit.title}</span>
                {hit.excerpt && <span className="block truncate text-[12px] text-ink-soft">{hit.excerpt}</span>}
              </span>
              <span className="shrink-0 text-[11.5px] text-ink-faint">{hit.origin}</span>
            </button>
          ))}
          {hits.length === 0 && <Empty>{q.length < 2 ? "Type at least two letters." : "Nothing found."}</Empty>}
        </Panel>
      </Page>
    </div>
  );
}
