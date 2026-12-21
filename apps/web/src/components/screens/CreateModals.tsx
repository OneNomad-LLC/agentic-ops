import { useState } from "react";
import { nextRun, parseSchedule } from "@agentic-ops/shared";
import { activeAgents, byRecent } from "../../lib/bots";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { cn } from "../../lib/cn";
import { useUi } from "../../state/ui";
import { Modal } from "../common/Modal";
import { btnCls, btnPrimaryCls, Chip, inputCls } from "../common/ui";
import { BotTile } from "../common/BotTile";
import { Dot, Select } from "../common/Select";

const labelCls = "block text-[12px] font-medium text-ink-soft";
const fieldCls = `${inputCls} mt-1.5 font-normal`;

function NewProjectForm({ onDone }: { onDone: () => void }) {
  const setView = useUi((s) => s.setView);
  const [name, setName] = useState("");
  const [brief, setBrief] = useState("");
  const [repo, setRepo] = useState("");

  const create = () => {
    if (!name.trim()) return;
    const project = backend.createProject({ name: name.trim(), brief: brief.trim(), repo: repo.trim() || null });
    setView({ kind: "projects", projectId: project.id });
    onDone();
  };

  return (
    <div className="space-y-4 p-5">
      <label className={labelCls}>
        Name
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
          placeholder="A client, a product, a piece of work"
          className={fieldCls}
        />
      </label>
      <label className={labelCls}>
        Brief
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={3}
          placeholder="What it is and what done looks like"
          className={`${fieldCls} resize-none`}
        />
      </label>
      <label className={labelCls}>
        Repo (optional)
        <input
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
          placeholder="github.com/you/repo"
          className={fieldCls}
        />
      </label>
      <p className="text-[12px] text-ink-faint">Every chat in the project reads the brief.</p>
      <div className="flex justify-end gap-2">
        <button onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button onClick={create} disabled={!name.trim()} className={btnPrimaryCls}>
          Create project
        </button>
      </div>
    </div>
  );
}

export function NewProjectModal() {
  const open = useUi((s) => s.newProjectOpen);
  const setOpen = useUi((s) => s.setNewProjectOpen);
  return (
    <Modal open={open} onOpenChange={setOpen} title="New project">
      {open && <NewProjectForm onDone={() => setOpen(false)} />}
    </Modal>
  );
}

const SCHEDULES = ["Every day at 9:00", "Every weekday at 7:30", "Mondays at 9:00", "Every hour"];

function NewRoutineForm({ onDone }: { onDone: () => void }) {
  const snap = useSnapshot();
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const projects = (snap?.projects ?? []).filter((p) => p.status === "active").sort(byRecent);
  const agents = snap ? activeAgents(snap) : [];
  const [picked, setPicked] = useState(() => {
    const scope = useUi.getState().newRoutineScope;
    return scope.projectId ? `p:${scope.projectId}` : scope.agentId ? `a:${scope.agentId}` : "";
  });
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState(SCHEDULES[0] ?? "");

  const options = [...projects.map((p) => `p:${p.id}`), ...agents.map((a) => `a:${a.id}`)];
  const runsIn = options.includes(picked) ? picked : (options[0] ?? "");
  const parsed = parseSchedule(schedule);
  const timeZone = snap?.workspace.profile.timeZone;
  const ready = Boolean(runsIn && name.trim() && parsed);

  const create = () => {
    if (!ready) return;
    const id = runsIn.slice(2);
    const isProject = runsIn.startsWith("p:");
    backend.createRoutine({ projectId: isProject ? id : null, agentId: isProject ? null : id, name: name.trim(), schedule: schedule.trim() });
    // Stay put when the dialog was opened from a project or agent page.
    if (view.kind !== "projects" && view.kind !== "agent") setView({ kind: "routines" });
    onDone();
  };

  return (
    <div className="space-y-4 p-5">
      <label className={labelCls}>
        What should happen
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
          placeholder="Sweep the inbox and flag anything urgent"
          className={fieldCls}
        />
      </label>

      <div>
        <label className={labelCls}>
          When
          <input value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="In plain words" className={fieldCls} />
        </label>
        {schedule.trim() && (
          <p className={cn("mt-1.5 text-[11.5px]", parsed ? "text-ink-faint" : "text-warn-ink")}>
            {parsed && timeZone
              ? `First runs ${nextRun(parsed, new Date(), timeZone).toLocaleString([], { timeZone, weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
              : 'Not a schedule yet. Try "Every weekday at 7:30", "Every 2 hours" or "On the 1st at 8:00".'}
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {SCHEDULES.map((value) => (
            <Chip key={value} on={schedule === value} onClick={() => setSchedule(value)}>
              {value}
            </Chip>
          ))}
        </div>
      </div>

      <div>
        <label className={labelCls}>
          Runs in
          <Select
            ariaLabel="Runs in"
            value={runsIn}
            onChange={setPicked}
            className="mt-1.5 font-normal"
            groups={[
              { label: "Projects", options: projects.map((p) => ({ value: `p:${p.id}`, label: p.name, icon: <Dot color={p.color} /> })) },
              {
                label: "Agents",
                options: agents.map((a) => ({ value: `a:${a.id}`, label: a.name, hint: a.title, icon: <BotTile bot={a} size={16} /> })),
              },
            ]}
          />
        </label>
        <p className="mt-1.5 text-[12px] text-ink-faint">A project routine starts a new chat each run.</p>
      </div>

      <div className="flex justify-end gap-2">
        <button onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button onClick={create} disabled={!ready} className={btnPrimaryCls}>
          Create routine
        </button>
      </div>
    </div>
  );
}

export function NewRoutineModal() {
  const open = useUi((s) => s.newRoutineOpen);
  const setOpen = useUi((s) => s.setNewRoutineOpen);
  return (
    <Modal open={open} onOpenChange={(next) => setOpen(next)} title="New routine">
      {open && <NewRoutineForm onDone={() => setOpen(false)} />}
    </Modal>
  );
}
