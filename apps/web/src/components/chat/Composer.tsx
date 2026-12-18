import { useRef, useState } from "react";
import { AtSign, ArrowUp } from "lucide-react";
import type { Agent } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { backend } from "../../state/backend";

export function Composer({ agent }: { agent: Agent }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  const autoResize = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    backend.sendMessage(agent.id, trimmed);
    setText("");
    if (ref.current) {
      ref.current.style.height = "auto";
      ref.current.focus();
    }
  };

  return (
    <div className="border-t border-line bg-panel px-5 py-3">
      <div className="flex items-end gap-1.5 rounded-2xl border border-line bg-canvas/50 px-3 py-2 transition-colors focus-within:border-accent/50">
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
          placeholder={`Message ${agent.name}…`}
          className="max-h-40 flex-1 resize-none bg-transparent py-1 text-[13.5px] leading-relaxed outline-none placeholder:text-ink-faint"
        />
        <button
          title={`Mention @${agent.name}`}
          onClick={() => setText((t) => (t && !t.endsWith(" ") ? `${t}@${agent.name} ` : `${t}@${agent.name} `))}
          className="rounded-lg p-1.5 text-ink-faint hover:bg-black/[0.05] hover:text-ink"
        >
          <AtSign className="h-4 w-4" />
        </button>
        <button
          onClick={send}
          disabled={!text.trim()}
          className={cn(
            "rounded-lg p-1.5 transition-colors",
            text.trim() ? "bg-accent text-white hover:bg-accent-ink" : "text-ink-faint",
          )}
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      </div>
      <p className="mt-1.5 px-1 text-[10.5px] text-ink-faint">
        Enter to send · Shift+Enter for a new line
      </p>
    </div>
  );
}