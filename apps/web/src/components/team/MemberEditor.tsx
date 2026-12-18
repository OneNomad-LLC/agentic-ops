import { useState } from "react";
import { agentIcons, type Agent } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { AGENT_ICONS } from "../../lib/icons";
import { AGENT_PALETTE, MODELS } from "../../lib/states";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { AgentTile } from "../common/AgentTile";
import { Modal } from "../common/Modal";
import { btnCls, btnPrimaryCls, inputCls } from "../common/ui";

function MemberForm({ agent, onDone }: { agent: Agent; onDone: () => void }) {
  const [name, setName] = useState(agent.name);
  const [title, setTitle] = useState(agent.title);
  const [icon, setIcon] = useState(agent.icon);
  const [color, setColor] = useState(agent.color);
  const [model, setModel] = useState(agent.model);
  const models = MODELS.includes(model) ? MODELS : [model, ...MODELS];

  return (
    <div className="space-y-4 p-5">
      <div className="flex items-center gap-3">
        <AgentTile agent={{ icon, color }} size={44} />
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-3">
          <label className="block text-[12px] font-medium text-ink-soft">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} className={cn(inputCls, "mt-1.5 font-normal")} />
          </label>
          <label className="block text-[12px] font-medium text-ink-soft">
            Role
            <input value={title} onChange={(e) => setTitle(e.target.value)} className={cn(inputCls, "mt-1.5 font-normal")} />
          </label>
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-[12px] font-medium text-ink-soft">Icon</div>
        <div className="flex flex-wrap gap-1.5">
          {agentIcons.map((value) => {
            const Icon = AGENT_ICONS[value];
            return (
              <button
                key={value}
                title={value}
                aria-pressed={icon === value}
                onClick={() => setIcon(value)}
                className={cn(
                  "grid h-8 w-8 place-items-center rounded-lg border",
                  icon === value ? "border-accent bg-accent-soft text-accent-ink" : "border-line text-ink-soft hover:bg-hover hover:text-ink",
                )}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-[12px] font-medium text-ink-soft">Colour</div>
        <div className="flex flex-wrap gap-2">
          {AGENT_PALETTE.map((value) => (
            <button
              key={value}
              title={value}
              aria-pressed={color === value}
              onClick={() => setColor(value)}
              className={cn("h-6 w-6 rounded-full", color === value && "ring-2 ring-ink ring-offset-2 ring-offset-panel")}
              style={{ background: value }}
            />
          ))}
        </div>
      </div>

      <label className="block text-[12px] font-medium text-ink-soft">
        Model
        <select value={model} onChange={(e) => setModel(e.target.value)} className={cn(inputCls, "mt-1.5 font-mono font-normal")}>
          {models.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>

      <div className="flex justify-end gap-2">
        <button onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button
          disabled={!name.trim()}
          onClick={() => {
            backend.updateAgent(agent.id, { name: name.trim(), title: title.trim() || agent.title, icon, color, model });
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

export function MemberEditor() {
  const snap = useSnapshot();
  const agentId = useUi((s) => s.editAgentId);
  const setEditAgentId = useUi((s) => s.setEditAgentId);
  const agent = snap?.agents.find((a) => a.id === agentId);
  return (
    <Modal open={Boolean(agent)} onOpenChange={(open) => !open && setEditAgentId(null)} title={agent ? `Edit ${agent.name}` : "Edit"}>
      {agent && <MemberForm key={agent.id} agent={agent} onDone={() => setEditAgentId(null)} />}
    </Modal>
  );
}
