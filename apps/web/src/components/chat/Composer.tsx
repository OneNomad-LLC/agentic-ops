import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, AtSign, LoaderCircle, Mic, Square } from "lucide-react";
import type { Bot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { useAttachments } from "../../hooks/useAttachments";
import { useDraft } from "../../hooks/useDraft";
import { backend } from "../../state/backend";
import { useDictation } from "../../voice/dictation";
import { AttachButton, AttachmentTray } from "./Attachments";
import { GoalToggle } from "./GoalStrip";

interface ComposerProps {
  bot: Bot;
  /** Agents that can be brought in with a mention. */
  mentionable?: Bot[];
  disabledReason?: string | null;
}

export function Composer({ bot, mentionable = [], disabledReason = null }: ComposerProps) {
  const [text, setText] = useDraft(bot.id);
  const attachments = useAttachments(bot.id);
  const { files, problem, setProblem } = attachments;
  const sending = attachments.progress !== null;
  const [untilDone, setUntilDone] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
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
    if (sending || (!trimmed && files.length === 0)) return;
    const uploads = await attachments.upload();
    if (!uploads) return;
    backend.sendMessage(bot.id, trimmed, untilDone, uploads);
    setUntilDone(false);
    setText("");
    attachments.clear();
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
        <AttachmentTray attachments={attachments} />
        <div className="flex items-end gap-1">
          <textarea
            ref={ref}
            rows={1}
            value={text}
            readOnly={sending}
            onPaste={attachments.onPaste}
            onChange={(e) => {
              setText(e.target.value);
              autoResize(e.target);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={busy ? `${bot.name} is busy. Your message will queue.` : `Message ${bot.name}…`}
            className="max-h-40 flex-1 resize-none bg-transparent py-1 text-[13.5px] leading-relaxed outline-none placeholder:text-ink-faint"
          />
          {bot.kind !== "director" && <GoalToggle on={untilDone} onToggle={() => setUntilDone(!untilDone)} />}
          <AttachButton attachments={attachments} />
          {dictation.supported && (
            <button
              title={dictation.state === "listening" ? "Finish" : dictation.state === "writing" ? "Transcribing" : "Dictate"}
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
              title="Stop"
              onClick={() => backend.stopTurn(bot.id)}
              className="rounded-lg bg-bad-bg p-1.5 text-bad-ink hover:brightness-95"
            >
              <Square className="h-4 w-4" />
            </button>
          )}
          <button
            title={busy ? "Queue message" : "Send"}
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
      <p className="mt-1.5 px-1 text-[10.5px] text-ink-faint">
        {dictation.state === "listening"
          ? "Listening. Click the microphone to finish."
          : dictation.progress !== null && dictation.progress < 1
            ? `Downloading the speech model, ${Math.round(dictation.progress * 100)}%`
            : dictation.state === "writing"
              ? "Transcribing"
              : "Enter to send · Shift+Enter for a new line"}
      </p>
    </div>
  );
}
