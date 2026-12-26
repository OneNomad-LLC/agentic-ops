import { useState } from "react";
import { ArrowUp } from "lucide-react";
import { cn } from "../../lib/cn";
import { useAttachments } from "../../hooks/useAttachments";
import { useDraft } from "../../hooks/useDraft";
import { useNewestOpus } from "../../hooks/useModels";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { Dot, Select } from "../common/Select";
import { ModelAndEffort, type ModelChoice } from "../common/ModelPicker";
import { AttachButton, AttachmentTray } from "./Attachments";
import { GoalToggle } from "./GoalStrip";

export function NewChatView({ projectId }: { projectId?: string }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const [picked, setPicked] = useState(projectId ?? "");
  const newest = useNewestOpus();
  const [chosen, setChosen] = useState<ModelChoice | null>(null);
  const choice = chosen ?? { model: newest, effort: null };
  const [text, setText] = useDraft(`new-${projectId ?? ""}`);
  const attachments = useAttachments(`new-${projectId ?? ""}`);
  const { files, problem } = attachments;
  const sending = attachments.progress !== null;
  const [untilDone, setUntilDone] = useState(false);

  if (!snap) return null;

  const projects = snap.projects.filter((p) => p.status === "active" || p.id === projectId);
  const project = projects.find((p) => p.id === picked);

  const send = async () => {
    const firstMessage = text.trim();
    if (sending || (!firstMessage && files.length === 0)) return;
    const uploads = await attachments.upload();
    if (!uploads) return;
    const chat = backend.startChat({ projectId: project?.id ?? null, firstMessage, ...choice, goal: untilDone, files: uploads });
    setText("");
    attachments.clear();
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
        {problem && <p className="mb-2 rounded-lg bg-bad-bg px-3 py-1.5 text-[12px] text-bad-ink">{problem}</p>}
        <div className="rounded-2xl border border-line bg-panel px-3 py-2.5 focus-within:border-accent/50">
          <AttachmentTray attachments={attachments} />
          <textarea
            autoFocus
            rows={4}
            value={text}
            readOnly={sending}
            onPaste={attachments.onPaste}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            aria-label="First message"
            placeholder="Describe the work…"
            className="max-h-[40vh] w-full resize-y bg-transparent px-1 text-[14px] leading-relaxed outline-none placeholder:text-ink-faint"
          />
          <div className="mt-1.5 flex items-center gap-2">
            <Select
              ariaLabel="Project"
              size="compact"
              value={project?.id ?? ""}
              onChange={setPicked}
              className="w-40"
              options={[
                { value: "", label: "No project" },
                ...projects.map((p) => ({ value: p.id, label: p.name, icon: <Dot color={p.color} /> })),
              ]}
            />
            <ModelAndEffort size="compact" value={choice} onChange={setChosen} className="w-44" />
            <div className="ml-auto flex items-center gap-1">
              <AttachButton attachments={attachments} />
              <GoalToggle on={untilDone} onToggle={() => setUntilDone(!untilDone)} />
            </div>
            <button
              title="Send"
              aria-label="Send"
              onClick={() => void send()}
              disabled={sending || (!text.trim() && files.length === 0)}
              className={cn(
                "rounded-lg p-1.5 transition-colors",
                text.trim() || files.length ? "bg-accent text-white hover:bg-accent-hover" : "text-ink-faint",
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
