import { useState } from "react";
import { type AgentTemplate, type BotIcon, type EffortLevel } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { CONNECTION_ICONS } from "../../lib/icons";
import { PALETTE } from "../../lib/states";
import { useNewestOpus } from "../../hooks/useModels";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { byRecent } from "../../lib/bots";
import { BotTile } from "../common/BotTile";
import { Modal } from "../common/Modal";
import { btnCls, btnPrimaryCls, Chip, inputCls } from "../common/ui";
import { ColorPicker, IconPicker, labelCls, ModelField } from "./BotEditor";

const BLANK = { name: "", title: "", instructions: "", icon: "sparkles" as BotIcon, effort: null as EffortLevel | null };

function NewAgentForm({ onDone }: { onDone: () => void }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const [projectId, setProjectId] = useState(useUi.getState().newAgentProject);
  const projects = (snap?.projects ?? []).filter((project) => project.status !== "archived").sort(byRecent);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const newest = useNewestOpus();
  const [fields, setFields] = useState({ ...BLANK, model: newest });
  const [color, setColor] = useState(PALETTE[0]!);
  const [grants, setGrants] = useState<string[]>([]);
  const set = (patch: Partial<typeof fields>) => setFields((f) => ({ ...f, ...patch }));
  const ready = Boolean(fields.name.trim() && fields.title.trim());

  const pick = (template: AgentTemplate | null) => {
    setTemplateId(template?.id ?? null);
    if (!template) return setFields({ ...BLANK, model: newest });
    const { name, title, instructions, icon, model, effort = null } = template;
    setFields({ name, title, instructions, icon, model, effort });
  };

  const create = () => {
    if (!ready) return;
    const agent = backend.createAgent({
      projectId,
      name: fields.name.trim(),
      title: fields.title.trim(),
      instructions: fields.instructions.trim(),
      icon: fields.icon,
      color,
      model: fields.model,
      effort: fields.effort,
      templateId,
    });
    if (!projectId) for (const id of grants) backend.setConnectionGranted(id, agent.id, true);
    setView(projectId ? { kind: "chat", chatId: agent.id } : { kind: "agent", agentId: agent.id });
    onDone();
  };

  return (
    <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
      {snap && snap.templates.length > 0 && (
        <div>
          <div className={cn(labelCls, "mb-1.5")}>Start from</div>
          <div className="flex flex-wrap gap-1.5">
            <Chip on={templateId === null} onClick={() => pick(null)}>
              Blank
            </Chip>
            {snap.templates.map((template) => (
              <Chip key={template.id} on={templateId === template.id} onClick={() => pick(template)} title={template.title}>
                {template.name}
              </Chip>
            ))}
          </div>
        </div>
      )}
      <div className="flex items-center gap-3">
        <BotTile bot={{ icon: fields.icon, color }} size={44} />
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-3">
          <label className={labelCls}>
            Name
            <input autoFocus value={fields.name} onChange={(e) => set({ name: e.target.value })} className={cn(inputCls, "mt-1.5 font-normal")} />
          </label>
          <label className={labelCls}>
            Role
            <input
              value={fields.title}
              onChange={(e) => set({ title: e.target.value })}
              placeholder="Personal assistant"
              className={cn(inputCls, "mt-1.5 font-normal")}
            />
          </label>
        </div>
      </div>
      <label className={labelCls}>
        Works in
        <select value={projectId ?? ""} onChange={(e) => setProjectId(e.target.value || null)} className={cn(inputCls, "mt-1.5 font-normal")}>
          <option value="">No project (permanent agent)</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </label>
      <label className={labelCls}>
        Instructions
        <textarea
          value={fields.instructions}
          onChange={(e) => set({ instructions: e.target.value })}
          rows={3}
          placeholder="What it looks after and how it should work"
          className={cn(inputCls, "mt-1.5 font-normal")}
        />
      </label>
      <IconPicker value={fields.icon} onChange={(icon) => set({ icon })} />
      <ColorPicker value={color} onChange={setColor} />
      <ModelField value={fields} onChange={set} />
      {snap && !projectId && snap.connections.length > 0 && (
        <fieldset>
          <legend className={cn(labelCls, "mb-1.5")}>Accounts and tools</legend>
          {snap.connections.map((connection) => {
            const Icon = CONNECTION_ICONS[connection.kind];
            return (
              <label key={connection.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-hover">
                <input
                  type="checkbox"
                  checked={grants.includes(connection.id)}
                  onChange={(e) => setGrants((g) => (e.target.checked ? [...g, connection.id] : g.filter((id) => id !== connection.id)))}
                  className="accent-[var(--color-accent)]"
                />
                <Icon className="h-3.5 w-3.5 shrink-0 text-ink-soft" />
                <span className="text-[13px]">{connection.label}</span>
                <span className="min-w-0 truncate text-[11.5px] text-ink-faint">{connection.account}</span>
              </label>
            );
          })}
        </fieldset>
      )}
      <div className="flex justify-end gap-2">
        <button onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button onClick={create} disabled={!ready} className={btnPrimaryCls}>
          Create agent
        </button>
      </div>
    </div>
  );
}

export function NewAgentModal() {
  const open = useUi((s) => s.newAgentOpen);
  const setOpen = useUi((s) => s.setNewAgentOpen);
  return (
    <Modal open={open} onOpenChange={setOpen} title="New agent">
      {open && <NewAgentForm onDone={() => setOpen(false)} />}
    </Modal>
  );
}
