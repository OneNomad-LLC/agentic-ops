import { useRef, useState } from "react";
import { ArrowUp, AtSign, Mic, Paperclip, Square, X } from "lucide-react";
import type { Agent } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { backend } from "../../state/backend";

interface ComposerProps {
  agent: Agent;
  /** Other members of the same team, for mentions. */
  teammates?: Agent[];
  disabledReason?: string | null;
}

export function Composer({ agent, teammates = [], disabledReason = null }: ComposerProps) {
  const [text, setText] = useState("");
  const [attached, setAttached] = useState<string[]>([]);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = agent.state === "thinking" || agent.state === "working";

  const autoResize = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed && attached.length === 0) return;
    const withFiles = attached.length ? `${trimmed}\n\nAttached: ${attached.join(", ")}`.trim() : trimmed;
    backend.sendMessage(agent.id, withFiles);
    setText("");
    setAttached([]);
    if (ref.current) {
      ref.current.style.height = "auto";
      ref.current.focus();
    }
  };

  const iconBtn = "rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <div className="border-t border-line bg-panel px-5 py-3">
      {disabledReason && <p className="mb-2 rounded-lg bg-warn-bg px-3 py-1.5 text-[12px] text-warn-ink">{disabledReason}</p>}
      <div className="rounded-2xl border border-line bg-canvas/50 px-3 py-2 transition-colors focus-within:border-accent/50">
        {attached.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {attached.map((name) => (
              <span key={name} className="flex items-center gap-1 rounded-full bg-chip px-2 py-0.5 text-[11.5px] text-ink-soft">
                {name}
                <button title="Remove" onClick={() => setAttached((prev) => prev.filter((n) => n !== name))}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-1">
          <textarea
            ref={ref}
            rows={1}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              autoResize(e.target);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={busy ? `${agent.name} is busy. Your message will queue.` : `Message ${agent.name}…`}
            className="max-h-40 flex-1 resize-none bg-transparent py-1 text-[13.5px] leading-relaxed outline-none placeholder:text-ink-faint"
          />
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const names = Array.from(e.target.files ?? []).map((f) => f.name);
              setAttached((prev) => [...new Set([...prev, ...names])]);
              e.target.value = "";
            }}
          />
          <button title="Attach files or images" onClick={() => fileRef.current?.click()} className={iconBtn}>
            <Paperclip className="h-4 w-4" />
          </button>
          <button title="Voice input isn't wired up in the sample build" disabled className={iconBtn}>
            <Mic className="h-4 w-4" />
          </button>
          {teammates.map((mate) => (
            <button
              key={mate.id}
              title={`Bring ${mate.name} into this thread`}
              onClick={() => setText((t) => `${t}${t && !t.endsWith(" ") ? " " : ""}@${mate.name} `)}
              className={cn(iconBtn, "flex items-center gap-0.5 text-[11.5px]")}
            >
              <AtSign className="h-3.5 w-3.5" />
              {mate.name}
            </button>
          ))}
          {busy && (
            <button
              title="Stop the running turn"
              onClick={() => backend.stopTurn(agent.id)}
              className="rounded-lg bg-bad-bg p-1.5 text-bad-ink hover:brightness-95"
            >
              <Square className="h-4 w-4" />
            </button>
          )}
          <button
            title={busy ? "Queue message" : "Send"}
            onClick={send}
            disabled={!text.trim() && attached.length === 0}
            className={cn(
              "rounded-lg p-1.5 transition-colors",
              text.trim() || attached.length ? "bg-accent text-white hover:bg-accent-hover" : "text-ink-faint",
            )}
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
      </div>
      <p className="mt-1.5 px-1 text-[10.5px] text-ink-faint">Enter to send · Shift+Enter for a new line</p>
    </div>
  );
}
