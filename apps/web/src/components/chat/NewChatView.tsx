import { useState } from "react";
import { ArrowUp } from "lucide-react";
import { cn } from "../../lib/cn";
import { MODELS } from "../../lib/states";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";

const selectCls =
  "max-w-[220px] rounded-lg border border-line bg-panel px-2 py-1 text-[12.5px] text-ink-soft outline-none focus:border-accent";

export function NewChatView({ projectId }: { projectId?: string }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const [picked, setPicked] = useState(projectId ?? "");
  const [model, setModel] = useState(MODELS[0]);
  const [text, setText] = useState("");

  if (!snap) return null;

  const projects = snap.projects.filter((p) => p.status === "active" || p.id === projectId);
  const project = projects.find((p) => p.id === picked);

  const send = () => {
    const firstMessage = text.trim();
    if (!firstMessage) return;
    const chat = backend.startChat({ projectId: project?.id ?? null, firstMessage, model });
    setView({ kind: "chat", chatId: chat.id });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
      <div className="w-full max-w-[680px]">
        <h1 className="text-center text-[24px] font-semibold tracking-tight">What should we work on?</h1>
        <p className="mb-5 mt-1.5 min-h-[18px] truncate text-center text-[12.5px] text-ink-faint">
          {project && `In ${project.name}`}
        </p>
        {snap.workspace.stopped && (
          <p className="mb-2 rounded-lg bg-warn-bg px-3 py-1.5 text-[12px] text-warn-ink">
            Everything is stopped. Nothing runs until you resume.
          </p>
        )}
        <div className="rounded-2xl border border-line bg-panel px-3 py-2.5 focus-within:border-accent/50">
          <textarea
            autoFocus
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            aria-label="First message"
            placeholder="Describe the work…"
            className="max-h-[40vh] w-full resize-y bg-transparent px-1 text-[14px] leading-relaxed outline-none placeholder:text-ink-faint"
          />
          <div className="mt-1.5 flex items-center gap-2">
            <select aria-label="Project" value={project?.id ?? ""} onChange={(e) => setPicked(e.target.value)} className={selectCls}>
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)} className={selectCls}>
              {MODELS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <button
              title="Send"
              aria-label="Send"
              onClick={send}
              disabled={!text.trim()}
              className={cn(
                "ml-auto rounded-lg p-1.5 transition-colors",
                text.trim() ? "bg-accent text-white hover:bg-accent-hover" : "text-ink-faint",
              )}
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </div>
        <p className="mt-1.5 px-1 text-[10.5px] text-ink-faint">Enter to send · Shift+Enter for a new line</p>
      </div>
    </div>
  );
}
