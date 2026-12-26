import { useState } from "react";
import type { Bot, Card, Message } from "@agentic-ops/shared";
import { linkCls } from "../../auth/fields";
import { cn } from "../../lib/cn";
import { messageMenu } from "../../lib/menus";
import { shelfOf } from "../../lib/files";
import { fmtClock } from "../../lib/time";
import { Markdown } from "../common/Markdown";
import { RightClick } from "../common/Menu";
import { BotTile } from "../common/BotTile";
import { FileMessage } from "../files/FileMessage";
import { ToolCallRow } from "./ToolCallRow";
import { MessageFiles } from "./Attachments";
import { CardFrame } from "./CardFrame";
import { CheckCircle2, ChevronDown, FileDiff } from "lucide-react";
import { backend } from "../../state/backend";
import { btnCls, btnPrimaryCls } from "../common/ui";

type FileChanges = NonNullable<Extract<Message, { kind: "event" }>["changes"]>;

interface MessageRowProps {
  message: Message;
  bot: Bot | undefined;
  cards: Card[];
  bots: Bot[];
}

function TextMessage({ message, bot, thread }: { message: Extract<Message, { kind: "text" }>; bot: Bot | undefined; thread: Bot | undefined }) {
  const mine = message.author === "user";
  const files = message.files?.length ? (
    <MessageFiles files={message.files} threadId={message.threadId} shelf={thread ? shelfOf(thread) : { projectId: null, botId: null }} end={mine} />
  ) : null;
  if (mine) {
    return (
      <div className="flex flex-col items-end gap-1.5 px-5 py-1">
        {files}
        {message.text && (
          <div className="max-w-[70%] whitespace-pre-wrap [overflow-wrap:anywhere] rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-[13.5px] leading-relaxed text-white">
            {message.text}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="flex gap-2.5 px-5 py-1.5">
      {bot ? <BotTile bot={bot} size={28} className="mt-0.5" /> : <span className="w-7 shrink-0" />}
      <div className="min-w-0 max-w-[75%]">
        <div className="mb-0.5 flex items-baseline gap-2">
          <span className="text-[12.5px] font-semibold">{bot?.name ?? "Bot"}</span>
          <span className="text-[11px] text-ink-faint">{fmtClock(message.createdAt)}</span>
          {message.model && (
            <span title="Model" className="font-mono text-[10.5px] text-ink-faint">
              {message.model}
            </span>
          )}
        </div>
        <div
          className={cn(
            "rounded-2xl rounded-tl-md border border-line bg-panel px-3.5 py-2 text-[13.5px] leading-relaxed",
            message.streaming && "stream-caret",
          )}
        >
          <Markdown shelf={bot && shelfOf(bot)}>{message.text || "\u200B"}</Markdown>
        </div>
        {files && <div className="mt-1.5">{files}</div>}
      </div>
    </div>
  );
}

function EventMessage({ message }: { message: Extract<Message, { kind: "event" }> }) {
  return (
    <div className="flex items-center justify-center gap-1.5 px-5 py-1.5">
      {message.tone === "good" && <CheckCircle2 className="h-3.5 w-3.5 text-st-done" />}
      <span
        className={cn(
          "text-[11.5px]",
          message.tone === "good" ? "text-st-done" : message.tone === "warn" ? "text-warn-ink" : "text-ink-faint",
        )}
      >
        {message.text}
      </span>
    </div>
  );
}

const HOW = {
  added: { label: "New", cls: "text-st-done" },
  changed: { label: "Changed", cls: "text-ink-faint" },
  deleted: { label: "Deleted", cls: "text-bad-ink" },
} as const;

/** The files a turn changed, with a way back. */
function ChangesMessage({ message, changes, busy }: { message: Extract<Message, { kind: "event" }>; changes: FileChanges; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <div className="px-5 py-1 pl-[58px]">
      <div className="max-w-[576px] rounded-lg border border-line bg-panel text-[12px]">
        <div className="flex items-center gap-2 px-3 py-1.5">
          <FileDiff className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-1 text-left text-ink-soft hover:text-ink">
            {message.text}
            {changes.undone && <span className="text-ink-faint">· undone</span>}
            <ChevronDown className={cn("h-3.5 w-3.5 text-ink-faint transition-transform", open && "rotate-180")} />
          </button>
          {!changes.undone && !asking && (
            <button disabled={busy} title={busy ? "Available once it stops" : "Undo these changes"} onClick={() => (setAsking(true), setOpen(true))} className={cn(linkCls, "disabled:opacity-40")}>
              Undo
            </button>
          )}
        </div>
        {open && (
          <ul className="max-h-52 overflow-y-auto border-t border-line px-3 py-1.5">
            {changes.files.map(({ path, how }) => (
              <li key={path} className="flex gap-2 py-0.5">
                <span className={cn("w-14 shrink-0", HOW[how].cls)}>{HOW[how].label}</span>
                <span className="min-w-0 truncate font-mono text-[11.5px]" title={path}>
                  {path}
                </span>
              </li>
            ))}
          </ul>
        )}
        {asking && !changes.undone && (
          <div className="flex items-center gap-2 border-t border-line px-3 py-2">
            <span className="flex-1 text-ink-soft">Undo these changes? Files changed since then, or ignored by git, are left alone.</span>
            <button onClick={() => setAsking(false)} className={btnCls}>
              Keep
            </button>
            <button onClick={() => (setAsking(false), backend.undoChanges(message.id))} className={btnPrimaryCls}>
              Undo
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** A card has its own buttons, and nothing more to offer in a menu. */
export function MessageRow(props: MessageRowProps) {
  const { message } = props;
  if (message.kind === "card") return <Content {...props} />;
  return (
    <RightClick menu={(spot) => messageMenu(message, spot, props.bot)}>
      <div>
        <Content {...props} />
      </div>
    </RightClick>
  );
}

function Content({ message, bot, cards, bots }: MessageRowProps) {
  switch (message.kind) {
    case "text":
      return <TextMessage message={message} bot={bot} thread={bots.find(({ id }) => id === message.threadId)} />;
    case "tool":
      return (
        <div className="px-5 py-0.5">
          <ToolCallRow call={message.call} />
        </div>
      );
    case "card": {
      const card = cards.find((c) => c.id === message.cardId);
      if (!card) return null;
      return (
        <div className="px-5 py-1" data-card={card.id}>
          <CardFrame card={card} bots={bots} />
        </div>
      );
    }
    case "file":
      return <FileMessage message={message} bot={bot} />;
    case "event":
      return message.changes ? <ChangesMessage message={message} changes={message.changes} busy={bot?.state === "thinking" || bot?.state === "working"} /> : <EventMessage message={message} />;
  }
}