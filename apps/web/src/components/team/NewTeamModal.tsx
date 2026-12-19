import { useState } from "react";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { Modal } from "../common/Modal";
import { btnCls, btnPrimaryCls, Chip, inputCls } from "../common/ui";

function NewTeamForm({ onDone }: { onDone: () => void }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const [message, setMessage] = useState("");
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState(() => useUi.getState().newTeamProjectId ?? "");
  const [templateId, setTemplateId] = useState<string | null>(null);

  const create = () => {
    if (!message.trim()) return;
    const team = backend.createTeam({
      firstMessage: message.trim(),
      name: name.trim() || undefined,
      projectId: projectId || null,
      templateId,
    });
    setView({ kind: "team", teamId: team.id });
    onDone();
  };

  return (
    <div className="space-y-4 p-5">
      <div>
        <textarea
          autoFocus
          aria-label="First message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) create();
          }}
          rows={4}
          placeholder="What do you want done, or what do you want to talk about?"
          className={inputCls}
        />
        <p className="mt-1.5 text-[12px] text-ink-faint">
          The Director reads this, picks who the team needs, tells you who and why, and starts it straight away.
        </p>
      </div>

      <div>
        <div className="mb-1.5 text-[12px] font-medium text-ink-soft">Staffing</div>
        <div className="flex flex-wrap gap-1.5">
          <Chip on={templateId === null} onClick={() => setTemplateId(null)}>
            Let the Director decide
          </Chip>
          {snap?.templates.map((template) => (
            <Chip
              key={template.id}
              on={templateId === template.id}
              onClick={() => setTemplateId(template.id)}
              title={template.roles.map((r) => r.title).join(", ")}
            >
              {template.name}
            </Chip>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block text-[12px] font-medium text-ink-soft">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Named from the message" className={`${inputCls} mt-1.5 font-normal`} />
        </label>
        <label className="block text-[12px] font-medium text-ink-soft">
          Project
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className={`${inputCls} mt-1.5 font-normal`}>
            <option value="">None</option>
            {snap?.projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex justify-end gap-2">
        <button onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button onClick={create} disabled={!message.trim()} className={btnPrimaryCls}>
          Start team
        </button>
      </div>
    </div>
  );
}

export function NewTeamModal() {
  const open = useUi((s) => s.newTeamOpen);
  const setOpen = useUi((s) => s.setNewTeamOpen);
  return (
    <Modal open={open} onOpenChange={setOpen} title="New team">
      {open && <NewTeamForm onDone={() => setOpen(false)} />}
    </Modal>
  );
}
