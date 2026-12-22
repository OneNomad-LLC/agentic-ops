import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, AtSign, LoaderCircle, Mic, Paperclip, Square, X } from "lucide-react";
import type { Bot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { useDraft } from "../../hooks/useDraft";
import { uploadTo } from "../../lib/upload";
import { backend } from "../../state/backend";
import { useDictation } from "../../voice/dictation";
import { GoalToggle } from "./GoalStrip";

interface ComposerProps {
  bot: Bot;
  /** Agents that can be brought in with a mention. */
  mentionable?: Bot[];
  disabledReason?: string | null;
}

export function Composer({ bot, mentionable = [], disabledReason = null }: ComposerProps) {
  const [text, setText] = useDraft(bot.id);
  const [attached, setAttached] = useState<File[]>([]);
  const [untilDone, setUntilDone] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dictation = useDictation((heard) => {
    setText((before) => `${before}${before && !/\s$/.test(before) ? " " : ""}${heard}`);
    ref.current?.focus();
  }, setProblem);
  const busy = bot.state === "thinking" || bot.state === "working";

  const autoResize = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  // A draft from before may be longer than one line.
  useLayoutEffect(() => {
    if (text && ref.current) autoResize(ref.current);
  }, []);

  const send = async () => {
    const trimmed = text.trim();
    if (sending || (!trimmed && attached.length === 0)) return;
    setProblem(null);
    let paths: string[] = [];
    if (attached.length) {
      setSending(true);
      try {
        paths = await Promise.all(attached.map((file) => uploadTo(bot.id, file)));
      } catch (error) {
        return setProblem((error as Error).message);
      } finally {
        setSending(false);
      }
    }
    backend.sendMessage(bot.id, paths.length ? `${trimmed}\n\nAttached: ${paths.join(", ")}`.trim() : trimmed, untilDone);
    setUntilDone(false);
    setText("");
    setAttached([]);
    if (ref.current) {
      ref.current.style.height = "auto";
      ref.current.focus();
    }
  };

  const iconBtn = "rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <div className="px-5 py-3">
      {disabledReason && <p className="mb-2 rounded-lg bg-warn-bg px-3 py-1.5 text-[12px] text-warn-ink">{disabledReason}</p>}
      {problem && <p className="mb-2 rounded-lg bg-bad-bg px-3 py-1.5 text-[12px] text-bad-ink">{problem}</p>}
      <div className="rounded-2xl border border-line bg-canvas/50 px-3 py-2 transition-colors focus-within:border-accent/50">
        {attached.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {attached.map((file, i) => (
              <span key={`${file.name}-${i}`} className="flex items-center gap-1 rounded-full bg-chip px-2 py-0.5 text-[11.5px] text-ink-soft">
                {file.name}
                <button title="Remove" onClick={() => setAttached((prev) => prev.filter((f) => f !== file))}>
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
                void send();
              }
            }}
            placeholder={busy ? `${bot.name} is busy. Your message will queue.` : `Message ${bot.name}…`}
            className="max-h-40 flex-1 resize-none bg-transparent py-1 text-[13.5px] leading-relaxed outline-none placeholder:text-ink-faint"
          />
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              setAttached((prev) => [...prev, ...files]);
              e.target.value = "";
            }}
          />
          {bot.kind !== "director" && <GoalToggle on={untilDone} onToggle={() => setUntilDone(!untilDone)} />}
          {bot.kind !== "director" && (
            <button title="Attach files or images" onClick={() => fileRef.current?.click()} className={iconBtn}>
              <Paperclip className="h-4 w-4" />
            </button>
          )}
          {dictation.supported && (
            <button
              title={dictation.state === "listening" ? "Stop and write it down" : dictation.state === "writing" ? "Writing it down" : "Dictate"}
              aria-pressed={dictation.state === "listening"}
              disabled={dictation.state === "writing"}
              onClick={dictation.toggle}
              className={cn(iconBtn, dictation.state === "listening" && "animate-pulse bg-bad-bg text-bad-ink hover:bg-bad-bg hover:text-bad-ink")}
            >
              {dictation.state === "writing" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
            </button>
          )}
          {mentionable.map((mate) => (
            <button
              key={mate.id}
              title={`Bring ${mate.name} in`}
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
              onClick={() => backend.stopTurn(bot.id)}
              className="rounded-lg bg-bad-bg p-1.5 text-bad-ink hover:brightness-95"
            >
              <Square className="h-4 w-4" />
            </button>
          )}
          <button
            title={busy ? "Queue message" : "Send"}
            onClick={() => void send()}
            disabled={sending || (!text.trim() && attached.length === 0)}
            className={cn(
              "rounded-lg p-1.5 transition-colors",
              text.trim() || attached.length ? "bg-accent text-white hover:bg-accent-hover" : "text-ink-faint",
            )}
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
      </div>
      <p className="mt-1.5 px-1 text-[10.5px] text-ink-faint">
        {dictation.state === "listening"
          ? "Listening. Click the microphone again when you are done."
          : dictation.progress !== null && dictation.progress < 1
            ? `Getting the speech model, ${Math.round(dictation.progress * 100)}%. This happens once.`
            : dictation.state === "writing"
              ? "Writing it down"
              : "Enter to send · Shift+Enter for a new line"}
      </p>
    </div>
  );
}
