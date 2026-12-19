import { useState } from "react";
import { byRecent, teamRollup } from "../../lib/teams";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { Modal } from "../common/Modal";
import { btnCls, btnPrimaryCls, Chip, inputCls } from "../common/ui";

const labelCls = "block text-[12px] font-medium text-ink-soft";
const fieldCls = `${inputCls} mt-1.5 font-normal`;

function NewProjectForm({ onDone }: { onDone: () => void }) {
  const setView = useUi((s) => s.setView);
  const [name, setName] = useState("");

  const create = () => {
    if (!name.trim()) return;
    const project = backend.createProject(name.trim());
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
          placeholder="A client, a product, anything teams belong to"
          className={fieldCls}
        />
      </label>
      <p className="text-[12px] text-ink-faint">A project groups teams that belong together. Nothing is shared between them.</p>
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
  const teams = (snap?.teams ?? []).filter((t) => t.status === "active").sort(byRecent);
  const [teamId, setTeamId] = useState(() => useUi.getState().newRoutineTeamId ?? teams[0]?.id ?? "");
  const [memberId, setMemberId] = useState("");
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState(SCHEDULES[0] ?? "");

  const team = teams.find((t) => t.id === teamId);
  const members = snap && team ? teamRollup(snap, team).members : [];
  const member = members.find((m) => m.id === memberId) ?? members[0];
  const ready = Boolean(team && member && name.trim() && schedule.trim());

  const create = () => {
    if (!team || !member || !ready) return;
    backend.createRoutine({ teamId: team.id, memberId: member.id, name: name.trim(), schedule: schedule.trim() });
    if (view.kind !== "team") setView({ kind: "routines" });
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
        <div className="mt-2 flex flex-wrap gap-1.5">
          {SCHEDULES.map((value) => (
            <Chip key={value} on={schedule === value} onClick={() => setSchedule(value)}>
              {value}
            </Chip>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className={labelCls}>
          Team
          <select
            value={teamId}
            onChange={(e) => {
              setTeamId(e.target.value);
              setMemberId("");
            }}
            className={fieldCls}
          >
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Run by
          <select value={member?.id ?? ""} onChange={(e) => setMemberId(e.target.value)} className={fieldCls}>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}, {m.title.toLowerCase()}
              </option>
            ))}
          </select>
        </label>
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
