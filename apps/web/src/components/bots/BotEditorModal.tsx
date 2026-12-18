import { useState } from "react";
import type { AgentKind, AvatarShape } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { AGENT_PALETTE, MODELS, TOOL_OPTIONS } from "../../lib/states";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { Modal } from "../common/Modal";
import { AgentAvatar } from "../avatar/AgentAvatar";

const inputCls =
  "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[13px] outline-none placeholder:text-ink-faint focus:border-accent";

const SHAPES: AvatarShape[] = ["circle", "squircle", "hex"];

export function BotEditorModal() {
  const snap = useSnapshot();
  const open = useUi((s) => s.botEditorOpen);
  const setOpen = useUi((s) => s.setBotEditorOpen);
  const setView = useUi((s) => s.setView);
  const setComputerAgentId = useUi((s) => s.setComputerAgentId);

  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<AgentKind>("assistant");
  const [businessId, setBusinessId] = useState<string>("");
  const [color, setColor] = useState(AGENT_PALETTE[0] ?? "#6366f1");
  const [shape, setShape] = useState<AvatarShape>("circle");
  const [model, setModel] = useState(MODELS[0] ?? "claude-sonnet-4-5");
  const [tools, setTools] = useState<string[]>(["Browser", "Files"]);
  const [budget, setBudget] = useState("10");

  if (!snap) return null;

  const resolvedBusinessId = businessId || snap.businesses[0]?.id || "";
  const canCreate = name.trim() !== "" && title.trim() !== "";

  const toggleTool = (tool: string) =>
    setTools((prev) => (prev.includes(tool) ? prev.filter((t) => t !== tool) : [...prev, tool]));

  const create = () => {
    if (!canCreate) return;
    const agent = backend.createAgent({
      name: name.trim(),
      title: title.trim(),
      kind,
      businessId: resolvedBusinessId || null,
      color,
      shape,
      model,
      tools,
      budgetDailyUsd: Math.max(0, Number(budget) || 0),
    });
    setOpen(false);
    setName("");
    setTitle("");
    setView({ kind: "chat", agentId: agent.id });
    setComputerAgentId(agent.id);
  };

  return (
    <Modal open={open} onOpenChange={setOpen} title="New bot">
      <div className="flex flex-col gap-3.5 p-5">
        <div className="flex items-center gap-3">
          <AgentAvatar agent={{ color, shape, state: "idle" }} size={44} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium">{name.trim() || "Unnamed bot"}</div>
            <div className="truncate text-[11.5px] text-ink-soft">{title.trim() || "Its title shows here"}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-[12px] font-medium text-ink-soft">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Iris" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1.5 text-[12px] font-medium text-ink-soft">
            Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Inbox triage" className={inputCls} />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-[12px] font-medium text-ink-soft">
            Kind
            <select value={kind} onChange={(e) => setKind(e.target.value as AgentKind)} className={inputCls}>
              <option value="assistant">Assistant</option>
              <option value="worker">Worker</option>
            </select>
          </label>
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
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-ink-soft">Color</div>
            <div className="flex flex-wrap gap-1.5">
              {AGENT_PALETTE.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  className={cn("h-6 w-6 rounded-full border-2", color === c ? "border-ink" : "border-transparent")}
                  style={{ background: c }}
                  title={c}
                />
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-ink-soft">Shape</div>
            <div className="flex gap-1.5">
              {SHAPES.map((s) => (
                <button
                  key={s}
                  onClick={() => setShape(s)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1.5 text-[11.5px] capitalize",
                    shape === s ? "border-accent bg-accent-soft text-accent-ink" : "border-line text-ink-soft hover:bg-canvas",
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-[12px] font-medium text-ink-soft">
            Model
            <select value={model} onChange={(e) => setModel(e.target.value)} className={inputCls}>
              {MODELS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-[12px] font-medium text-ink-soft">
            Daily budget (USD)
            <input type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)} className={inputCls} />
          </label>
        </div>

        <div>
          <div className="mb-1.5 text-[12px] font-medium text-ink-soft">Tools</div>
          <div className="flex flex-wrap gap-1.5">
            {TOOL_OPTIONS.map((tool) => (
              <button
                key={tool}
                onClick={() => toggleTool(tool)}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-[11.5px] font-medium",
                  tools.includes(tool)
                    ? "border-accent bg-accent-soft text-accent-ink"
                    : "border-line text-ink-soft hover:bg-canvas",
                )}
              >
                {tool}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-1 flex justify-end gap-2">
          <button onClick={() => setOpen(false)} className="rounded-lg border border-line px-3.5 py-2 text-[12.5px] font-medium text-ink-soft hover:bg-canvas">
            Cancel
          </button>
          <button
            onClick={create}
            disabled={!canCreate}
            className="rounded-lg bg-accent px-3.5 py-2 text-[12.5px] font-medium text-white hover:bg-accent-ink disabled:opacity-40"
          >
            Create bot
          </button>
        </div>
      </div>
    </Modal>
  );
}