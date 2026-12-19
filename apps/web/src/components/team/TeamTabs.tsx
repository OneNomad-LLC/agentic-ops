import { useState } from "react";
import { Eye, Hand, Pause, Pencil, Play, Plus, Trash2, UserPlus } from "lucide-react";
import { teamPriorities, type Agent, type Note, type Snapshot, type Team } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { CONNECTION_ICONS } from "../../lib/icons";
import { PRIORITY_LABEL } from "../../lib/states";
import { teamRollup } from "../../lib/teams";
import { fmtRel, fmtUntil } from "../../lib/time";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { AgentTile } from "../common/AgentTile";
import { StateBadge, WorkStatusBadge } from "../common/StateBadge";
import { btnCls, btnPrimaryCls, Chip, Empty, fmtBytes, inputCls, Panel, SectionTitle, Toggle } from "../common/ui";

interface TabProps {
  snap: Snapshot;
  team: Team;
  readOnly: boolean;
}

const Wrap = ({ children }: { children: React.ReactNode }) => (
  <div className="@container min-h-0 flex-1 overflow-y-auto p-6">
    <div className="mx-auto max-w-3xl">{children}</div>
  </div>
);

const nameOf = (snap: Snapshot, agentId: string | null) => snap.agents.find((a) => a.id === agentId)?.name ?? "You";

// ---------- workers ----------

function WorkerRow({ snap, worker, readOnly }: { snap: Snapshot; worker: Agent; readOnly: boolean }) {
  const setComputerAgentId = useUi((s) => s.setComputerAgentId);
  const setTakeoverAgentId = useUi((s) => s.setTakeoverAgentId);
  const workItem = snap.workItems.find((w) => w.id === worker.workItemId);
  const past = Boolean(worker.archivedAt);
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
      <AgentTile agent={worker} size={30} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-medium">{worker.name}</span>
          {!past && <StateBadge state={worker.state} />}
        </div>
        <div className="truncate text-[12px] text-ink-soft">
          {past
            ? `Finished ${fmtRel(worker.archivedAt ?? worker.createdAt)}`
            : (worker.currentAction ?? "Idle")}
          {workItem && <span className="text-ink-faint"> · {workItem.title}</span>}
          <span className="text-ink-faint"> · for {nameOf(snap, worker.spawnedByAgentId)}</span>
        </div>
      </div>
      {!past && (
        <>
          <button onClick={() => setComputerAgentId(worker.id)} title="Watch" className={cn(btnCls, "flex items-center gap-1.5")}>
            <Eye className="h-3.5 w-3.5" /> <span className="hidden @xl:inline">Watch</span>
          </button>
          <button onClick={() => setTakeoverAgentId(worker.id)} title="Take over" className={cn(btnCls, "flex items-center gap-1.5")}>
            <Hand className="h-3.5 w-3.5" /> <span className="hidden @xl:inline">Take over</span>
          </button>
        </>
      )}
      {!readOnly && (
        <button
          onClick={() => backend.promoteWorker(worker.id)}
          title="Keep as a permanent member"
          className={cn(btnCls, "flex items-center gap-1.5")}
        >
          <UserPlus className="h-3.5 w-3.5" /> <span className="hidden @xl:inline">Keep</span>
        </button>
      )}
    </div>
  );
}

export function WorkersTab({ snap, team, readOnly }: TabProps) {
  const { workers, pastWorkers } = teamRollup(snap, team);
  const globalLive = snap.agents.filter((a) => a.kind === "worker" && !a.archivedAt).length;
  return (
    <Wrap>
      <SectionTitle
        right={
          <span className="text-[12px] text-ink-faint">
            {workers.length} of {team.workerCap} here · {globalLive} of {snap.workspace.workerCapGlobal} across everything
          </span>
        }
      >
        Running now
      </SectionTitle>
      <Panel>
        {workers.map((worker) => (
          <WorkerRow key={worker.id} snap={snap} worker={worker} readOnly={readOnly} />
        ))}
        {workers.length === 0 && <Empty>No workers running. A member spawns one when there is work to split off.</Empty>}
      </Panel>

      <SectionTitle>History</SectionTitle>
      <Panel>
        {pastWorkers.map((worker) => (
          <WorkerRow key={worker.id} snap={snap} worker={worker} readOnly={readOnly} />
        ))}
        {pastWorkers.length === 0 && <Empty>No finished workers yet.</Empty>}
      </Panel>
    </Wrap>
  );
}

// ---------- work ----------

export function WorkTab({ snap, team, readOnly }: TabProps) {
  const setView = useUi((s) => s.setView);
  const [title, setTitle] = useState("");
  const items = snap.workItems.filter((w) => w.teamId === team.id);
  const add = () => {
    if (!title.trim()) return;
    backend.addWorkItem(team.id, title.trim());
    setTitle("");
  };
  return (
    <Wrap>
      <SectionTitle
        right={
          <button onClick={() => setView({ kind: "board" })} className="text-[12px] font-medium text-accent-ink hover:underline">
            Open the board
          </button>
        }
      >
        Work items
      </SectionTitle>
      {!readOnly && (
        <div className="mb-3 flex gap-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="Add an item for this team"
            className={inputCls}
          />
          <button onClick={add} disabled={!title.trim()} className={btnPrimaryCls}>
            Add
          </button>
        </div>
      )}
      <Panel>
        {items.map((item) => (
          <div key={item.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px]">{item.title}</span>
              <span className="block text-[11.5px] text-ink-faint">
                {nameOf(snap, item.assigneeAgentId)} · added by {item.addedBy === "owner" ? "you" : `the ${item.addedBy}`} ·{" "}
                {fmtRel(item.updatedAt)}
              </span>
            </span>
            <WorkStatusBadge status={item.status} />
          </div>
        ))}
        {items.length === 0 && <Empty>No work items. This team is just a conversation so far.</Empty>}
      </Panel>
    </Wrap>
  );
}

// ---------- files ----------

export function FilesTab({ snap, team }: TabProps) {
  const files = snap.files.filter((f) => f.teamId === team.id).sort((a, b) => a.path.localeCompare(b.path));
  return (
    <Wrap>
      <SectionTitle
        right={
          <span className="font-mono text-[11.5px] text-ink-faint">
            {team.localFolder ? `linked to ${team.localFolder}` : "server workspace"}
          </span>
        }
      >
        Workspace
      </SectionTitle>
      <Panel>
        {files.map((file) => (
          <div key={file.id} className="flex items-center gap-3 border-b border-line px-4 py-2 text-[12.5px] last:border-b-0">
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{file.path}</span>
            <span className="w-16 shrink-0 text-right tabular-nums text-ink-faint">{fmtBytes(file.sizeBytes)}</span>
            <span className="w-28 shrink-0 truncate text-ink-soft">{nameOf(snap, file.byAgentId)}</span>
            <span className="w-16 shrink-0 text-right text-ink-faint">{fmtRel(file.updatedAt)}</span>
          </div>
        ))}
        {files.length === 0 && <Empty>Nothing in the workspace yet.</Empty>}
      </Panel>
    </Wrap>
  );
}

// ---------- notes ----------

function NoteEditor({ teamId, note, onDone }: { teamId: string; note?: Note; onDone: () => void }) {
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  return (
    <div className="space-y-2 border-b border-line p-4 last:border-b-0">
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className={inputCls} />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="What should the team remember?" className={inputCls} />
      <div className="flex justify-end gap-2">
        <button onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button
          disabled={!title.trim()}
          onClick={() => {
            backend.saveNote({ id: note?.id, teamId, title: title.trim(), body: body.trim() });
            onDone();
          }}
          className={btnPrimaryCls}
        >
          Save
        </button>
      </div>
    </div>
  );
}

export function NotesTab({ snap, team, readOnly }: TabProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const notes = snap.notes.filter((n) => n.teamId === team.id);
  return (
    <Wrap>
      <SectionTitle
        right={
          !readOnly && (
            <button onClick={() => setEditing("new")} className="flex items-center gap-1 text-[12px] font-medium text-accent-ink hover:underline">
              <Plus className="h-3 w-3" /> Add a note
            </button>
          )
        }
      >
        Notes
      </SectionTitle>
      <p className="mb-3 text-[12.5px] text-ink-soft">
        What this team has written down. Its chats and worker transcripts are searchable too. None of it leaves the team.
      </p>
      <Panel>
        {editing === "new" && <NoteEditor teamId={team.id} onDone={() => setEditing(null)} />}
        {notes.map((note) =>
          editing === note.id ? (
            <NoteEditor key={note.id} teamId={team.id} note={note} onDone={() => setEditing(null)} />
          ) : (
            <div key={note.id} className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-b-0">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{note.title}</span>
                <span className="mt-0.5 block whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-soft">{note.body}</span>
                <span className="mt-1 block text-[11.5px] text-ink-faint">
                  {nameOf(snap, note.authorAgentId)} · {fmtRel(note.updatedAt)}
                </span>
              </span>
              {!readOnly && (
                <>
                  <button title="Edit" onClick={() => setEditing(note.id)} className="rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink">
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button title="Delete" onClick={() => backend.removeNote(note.id)} className="rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          ),
        )}
        {notes.length === 0 && editing !== "new" && <Empty>Nothing written down yet.</Empty>}
      </Panel>
    </Wrap>
  );
}

// ---------- access ----------

export function AccessTab({ snap, team, readOnly }: TabProps) {
  return (
    <Wrap>
      <SectionTitle>Accounts and tools</SectionTitle>
      <p className="mb-3 text-[12.5px] text-ink-soft">
        This team can only reach what is switched on here. Bots never see a password or key: the server uses them on the team's behalf.
      </p>
      <Panel>
        {snap.connections.map((connection) => {
          const Icon = CONNECTION_ICONS[connection.kind];
          const granted = connection.teamIds.includes(team.id);
          return (
            <div key={connection.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
                <Icon className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{connection.label}</span>
                <span className="block truncate text-[11.5px] text-ink-faint">
                  {connection.account}
                  {connection.status === "needs_sign_in" && <span className="text-warn-ink"> · needs you to sign in again</span>}
                </span>
              </span>
              {readOnly ? (
                <span className="text-[12px] text-ink-faint">{granted ? "Had access" : "No access"}</span>
              ) : (
                <Toggle
                  on={granted}
                  onToggle={() => backend.setConnectionGranted(connection.id, team.id, !granted)}
                  label={`${connection.label} for ${team.name}`}
                />
              )}
            </div>
          );
        })}
      </Panel>
    </Wrap>
  );
}

// ---------- budget ----------

function LimitField({ label, unit, value, onChange }: { label: string; unit: string; value: number | null; onChange: (v: number | null) => void }) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  const commit = () => {
    const parsed = Number(draft);
    onChange(draft.trim() === "" || !Number.isFinite(parsed) || parsed <= 0 ? null : parsed);
  };
  return (
    <label className="flex items-center gap-2 text-[12.5px] text-ink-soft">
      <span className="w-40 shrink-0">{label}</span>
      <input
        type="number"
        min={0}
        value={draft}
        placeholder="No limit"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className={cn(inputCls, "w-32")}
      />
      <span className="text-ink-faint">{unit}</span>
    </label>
  );
}

function Meter({ used, limit, label }: { used: number; limit: number | null; label: string }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-[12.5px]">
        <span className="font-medium">{label}</span>
        <span className="text-ink-faint">{limit ? `${Math.round(pct)}% of the limit` : "No limit set"}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-chip">
        <div className={cn("h-full rounded-full", pct > 85 ? "bg-st-blocked" : "bg-accent")} style={{ width: `${limit ? pct : 0}%` }} />
      </div>
    </div>
  );
}

export function BudgetTab({ team, readOnly }: TabProps) {
  return (
    <Wrap>
      <SectionTitle>This month</SectionTitle>
      <Panel className="space-y-4 p-4">
        <Meter used={team.spentMonthUsd} limit={team.budgetMonthlyUsd} label={`$${team.spentMonthUsd.toFixed(2)} pay-per-use`} />
        <Meter used={team.planShareUsedPct} limit={team.planShareLimitPct} label={`${team.planShareUsedPct}% of the subscription plan`} />
      </Panel>

      <SectionTitle>Limits</SectionTitle>
      <Panel className={cn("space-y-3 p-4", readOnly && "pointer-events-none opacity-60")}>
        <LimitField
          label="Pay-per-use"
          unit="dollars a month"
          value={team.budgetMonthlyUsd}
          onChange={(budgetMonthlyUsd) => backend.updateTeam(team.id, { budgetMonthlyUsd })}
        />
        <LimitField
          label="Subscription"
          unit="percent of the plan"
          value={team.planShareLimitPct}
          onChange={(planShareLimitPct) => backend.updateTeam(team.id, { planShareLimitPct })}
        />
        <LimitField
          label="Workers at once"
          unit="for this team"
          value={team.workerCap}
          onChange={(cap) => backend.updateTeam(team.id, { workerCap: Math.max(1, Math.round(cap ?? 1)) })}
        />
        <p className="text-[12px] text-ink-faint">
          Leave a limit empty for none. Subscription use is tracked here but never charged to the pay-per-use budget.
        </p>
      </Panel>

      <SectionTitle>Priority</SectionTitle>
      <div className={cn("flex gap-1.5", readOnly && "pointer-events-none opacity-60")}>
        {teamPriorities.map((priority) => (
          <Chip key={priority} on={team.priority === priority} onClick={() => backend.updateTeam(team.id, { priority })}>
            {PRIORITY_LABEL[priority]}
          </Chip>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-ink-faint">When usage runs short, low-priority teams pause first and resume when the limit resets.</p>
    </Wrap>
  );
}

// ---------- routines ----------

export function RoutineList({ snap, teamId, readOnly = false }: { snap: Snapshot; teamId?: string; readOnly?: boolean }) {
  const routines = snap.routines.filter((r) => !teamId || r.teamId === teamId);
  return (
    <Panel>
      {routines.map((routine) => (
        <div key={routine.id} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{routine.name}</span>
            <span className="block truncate text-[11.5px] text-ink-faint">
              {routine.schedule} · {nameOf(snap, routine.memberId)}
              {!teamId && ` · ${snap.teams.find((t) => t.id === routine.teamId)?.name ?? ""}`}
              {routine.paused ? " · paused" : routine.nextRunAt ? ` · next ${fmtUntil(routine.nextRunAt)}` : ""}
            </span>
          </span>
          {!readOnly && (
            <>
              <button
                title={routine.paused ? "Resume" : "Pause"}
                onClick={() => backend.setRoutinePaused(routine.id, !routine.paused)}
                className="rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink"
              >
                {routine.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              </button>
              <button
                title="Remove"
                onClick={() => backend.removeRoutine(routine.id)}
                className="rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      ))}
      {routines.length === 0 && <Empty>No scheduled work. A member can set one up, or ask one to.</Empty>}
    </Panel>
  );
}

export function RoutinesTab({ snap, team, readOnly }: TabProps) {
  const setNewRoutineOpen = useUi((s) => s.setNewRoutineOpen);
  return (
    <Wrap>
      <SectionTitle
        right={
          !readOnly && (
            <button
              onClick={() => setNewRoutineOpen(true, team.id)}
              className="flex items-center gap-1 text-[12px] font-medium text-accent-ink hover:underline"
            >
              <Plus className="h-3 w-3" /> Add a routine
            </button>
          )
        }
      >
        Routines
      </SectionTitle>
      <RoutineList snap={snap} teamId={team.id} readOnly={readOnly} />
    </Wrap>
  );
}
