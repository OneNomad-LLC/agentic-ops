import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { SpawnRoleInput } from "@agentic-ops/shared";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { Modal } from "../common/Modal";

const inputCls =
  "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[13px] outline-none placeholder:text-ink-faint focus:border-accent";

export function SpawnTeamModal() {
  const snap = useSnapshot();
  const open = useUi((s) => s.spawnTeamOpen);
  const setOpen = useUi((s) => s.setSpawnTeamOpen);
  const setView = useUi((s) => s.setView);

  const [businessId, setBusinessId] = useState<string>("");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [budget, setBudget] = useState("15");
  const [roles, setRoles] = useState<SpawnRoleInput[]>([
    { name: "", title: "" },
    { name: "", title: "" },
  ]);

  if (!snap) return null;

  const resolvedBusinessId = businessId || snap.businesses[0]?.id || "";
  const validRoles = roles.filter((r) => r.name.trim() !== "" && r.title.trim() !== "");
  const canSpawn = resolvedBusinessId !== "" && name.trim() !== "" && validRoles.length > 0;

  const reset = () => {
    setName("");
    setGoal("");
    setBudget("15");
    setRoles([
      { name: "", title: "" },
      { name: "", title: "" },
    ]);
  };

  const spawn = () => {
    if (!canSpawn) return;
    const team = backend.spawnTeam({
      businessId: resolvedBusinessId,
      name: name.trim(),
      goal: goal.trim() || "TBD",
      budgetSliceUsd: Math.max(1, Number(budget) || 1),
      roles: validRoles,
    });
    setOpen(false);
    reset();
    setView({ kind: "teams", teamId: team.id });
  };

  return (
    <Modal open={open} onOpenChange={setOpen} title="Spawn a team">
      <div className="flex flex-col gap-3.5 p-5">
        <p className="text-[12.5px] text-ink-soft">
          A team is a few specialists with one goal and a budget slice. The director keeps them fed and unblocked.
        </p>

        <label className="flex flex-col gap-1.5 text-[12px] font-medium text-ink-soft">
          Business
          <select value={resolvedBusinessId} onChange={(e) => setBusinessId(e.target.value)} className={inputCls}>
            {snap.businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-[12px] font-medium text-ink-soft">
          Team name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Holiday Campaign" className={inputCls} />
        </label>

        <label className="flex flex-col gap-1.5 text-[12px] font-medium text-ink-soft">
          Goal
          <textarea
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="What should this team ship?"
            rows={2}
            className={inputCls}
          />
        </label>

        <label className="flex flex-col gap-1.5 text-[12px] font-medium text-ink-soft">
          Daily budget (USD)
          <input
            type="number"
            min={1}
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            className={inputCls}
          />
        </label>

        <div>
          <div className="mb-1.5 text-[12px] font-medium text-ink-soft">Roles</div>
          <div className="flex flex-col gap-2">
            {roles.map((role, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  value={role.name}
                  placeholder="Name"
                  onChange={(e) =>
                    setRoles((prev) => prev.map((r, i) => (i === index ? { ...r, name: e.target.value } : r)))
                  }
                  className={inputCls}
                />
                <input
                  value={role.title}
                  placeholder="What they do"
                  onChange={(e) =>
                    setRoles((prev) => prev.map((r, i) => (i === index ? { ...r, title: e.target.value } : r)))
                  }
                  className={inputCls}
                />
                <button
                  onClick={() => setRoles((prev) => prev.filter((_, i) => i !== index))}
                  disabled={roles.length <= 1}
                  className="shrink-0 rounded-lg p-2 text-ink-faint hover:bg-canvas hover:text-ink disabled:opacity-40"
                  title="Remove role"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <button
            onClick={() => setRoles((prev) => [...prev, { name: "", title: "" }])}
            className="mt-2 flex items-center gap-1 text-[12px] font-medium text-accent-ink hover:underline"
          >
            <Plus className="h-3 w-3" /> Add role
          </button>
        </div>

        <div className="mt-1 flex justify-end gap-2">
          <button onClick={() => setOpen(false)} className="rounded-lg border border-line px-3.5 py-2 text-[12.5px] font-medium text-ink-soft hover:bg-canvas">
            Cancel
          </button>
          <button
            onClick={spawn}
            disabled={!canSpawn}
            className="rounded-lg bg-accent px-3.5 py-2 text-[12.5px] font-medium text-white hover:bg-accent-hover disabled:opacity-40"
          >
            Spawn team
          </button>
        </div>
      </div>
    </Modal>
  );
}