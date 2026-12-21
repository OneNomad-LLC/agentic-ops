import { useState } from "react";
import type { Bot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { PALETTE } from "../../lib/states";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { BotTile } from "../common/BotTile";
import { Modal } from "../common/Modal";
import { btnCls, btnPrimaryCls, inputCls } from "../common/ui";
import { ModelPicker } from "../common/ModelPicker";
import { IconPicker } from "../common/IconPicker";

export { IconPicker };

export const labelCls = "block text-[12px] font-medium text-ink-soft";

export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div>
      <div className={cn(labelCls, "mb-1.5")}>Colour</div>
      <div className="flex flex-wrap gap-2">
        {PALETTE.map((color) => (
          <button
            key={color}
            title={color}
            aria-pressed={value === color}
            onClick={() => onChange(color)}
            className={cn("h-6 w-6 rounded-full", value === color && "ring-2 ring-ink ring-offset-2 ring-offset-panel")}
            style={{ background: color }}
          />
        ))}
      </div>
    </div>
  );
}

export function ModelField({ value, onChange }: { value: string; onChange: (model: string) => void }) {
  return (
    <div className={labelCls}>
      Model
      <ModelPicker value={value} onChange={onChange} className="mt-1.5 font-normal" />
    </div>
  );
}

function BotForm({ bot, onDone }: { bot: Bot; onDone: () => void }) {
  const director = bot.kind === "director";
  const [name, setName] = useState(bot.name);
  const [title, setTitle] = useState(bot.title);
  const [icon, setIcon] = useState(bot.icon);
  const [color, setColor] = useState(bot.color);
  const [instructions, setInstructions] = useState(bot.instructions);
  const [model, setModel] = useState(bot.model);

  const save = () => {
    backend.updateBot(bot.id, {
      name: name.trim(),
      ...(director ? {} : { title: title.trim() || bot.title, model }),
      icon,
      color,
      instructions: instructions.trim(),
    });
    onDone();
  };

  return (
    <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
      {director && <p className="text-[12.5px] text-ink-soft">This is your Director. Name it anything you like.</p>}
      <div className="flex items-center gap-3">
        <BotTile bot={{ icon, color }} size={44} />
        <div className={cn("grid min-w-0 flex-1 gap-3", !director && "grid-cols-2")}>
          <label className={labelCls}>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} className={cn(inputCls, "mt-1.5 font-normal")} />
          </label>
          {!director && (
            <label className={labelCls}>
              Role
              <input value={title} onChange={(e) => setTitle(e.target.value)} className={cn(inputCls, "mt-1.5 font-normal")} />
            </label>
          )}
        </div>
      </div>
      <IconPicker value={icon} onChange={setIcon} />
      <ColorPicker value={color} onChange={setColor} />
      <label className={labelCls}>
        Instructions
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={4} className={cn(inputCls, "mt-1.5 font-normal")} />
      </label>
      {director ? <p className="text-[12px] text-ink-faint">Its models are on its page, under Settings.</p> : <ModelField value={model} onChange={setModel} />}
      <div className="flex justify-end gap-2">
        <button onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button disabled={!name.trim()} onClick={save} className={btnPrimaryCls}>
          Save
        </button>
      </div>
    </div>
  );
}

export function BotEditor() {
  const snap = useSnapshot();
  const botId = useUi((s) => s.editBotId);
  const setEditBotId = useUi((s) => s.setEditBotId);
  const bot = snap?.bots.find((b) => b.id === botId && (b.kind === "agent" || b.kind === "director"));
  const title = bot?.kind === "director" ? "Director settings: name and look" : bot ? `Edit ${bot.name}` : "Edit";
  return (
    <Modal open={Boolean(bot)} onOpenChange={(open) => !open && setEditBotId(null)} title={title}>
      {bot && <BotForm key={bot.id} bot={bot} onDone={() => setEditBotId(null)} />}
    </Modal>
  );
}
