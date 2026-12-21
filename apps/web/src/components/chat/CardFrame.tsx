import { useState } from "react";
import { Check, Clock, Info, Mail, Pencil, ShieldCheck, X } from "lucide-react";
import type { Bot, Card } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { ACTION_LABEL, tint } from "../../lib/states";
import { fmtClock, fmtUntil } from "../../lib/time";
import { backend } from "../../state/backend";
import { btnCls, btnPrimaryCls } from "../common/ui";

const RISK_META = {
  low: { label: "Low risk", color: "#059669" },
  medium: { label: "Medium risk", color: "#d97706" },
  high: { label: "High risk", color: "#e11d48" },
} as const;

type Decidable = Exclude<Card, { kind: "info" }>;

function DecidedChip({ card }: { card: Decidable }) {
  const good = card.status === "approved";
  const label =
    card.status === "approved"
      ? "Approved"
      : card.status === "rejected"
        ? "Rejected"
        : "Expired";
  return (
    <span
      className={cn(
        "ml-auto inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        good ? "bg-good-bg text-good-ink" : "bg-bad-bg text-bad-ink",
      )}
    >
      {good ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
      {label}
      {card.edited && " · edited"}
      {card.decidedAt && <span className="font-normal"> · {fmtClock(card.decidedAt)}</span>}
    </span>
  );
}

/** Approve, edit, reject with a note, or always allow. Shared by every card that needs a decision. */
function Decision({ card, approveLabel }: { card: Decidable; approveLabel: string }) {
  const original = card.kind === "draft_email" ? card.body : card.payload;
  const [mode, setMode] = useState<"idle" | "edit" | "reject">("idle");
  const [draft, setDraft] = useState(original);
  const [note, setNote] = useState("");
  const [always, setAlways] = useState(false);

  if (mode === "reject") {
    return (
      <div className="border-t border-line px-4 py-2.5">
        <textarea
          autoFocus
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="Why? The bot reads this and tries again differently. Optional."
          className="block w-full resize-none rounded-lg bg-canvas px-2.5 py-2 text-[12.5px] outline-none placeholder:text-ink-faint"
        />
        <div className="mt-2 flex justify-end gap-2">
          <button onClick={() => setMode("idle")} className={btnCls}>
            Back
          </button>
          <button
            onClick={() => backend.decideCard(card.id, "rejected", { note: note.trim() || undefined })}
            className="rounded-lg bg-bad-bg px-3 py-1.5 text-[12.5px] font-medium text-bad-ink hover:brightness-95"
          >
            Reject
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="border-t border-line px-4 py-2.5">
      {mode === "edit" && (
        <textarea
          autoFocus
          aria-label="Edit before approving"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={Math.min(14, Math.max(2, original.split("\n").length + 1))}
          className="mb-2 block w-full resize-none rounded-lg bg-canvas px-2.5 py-2 font-mono text-[12px] leading-relaxed outline-none focus:ring-1 focus:ring-accent"
        />
      )}
      <div className="flex items-center gap-2">
        {card.action === "crossing" ? (
          <span className="mr-auto" />
        ) : (
          <label title={`From now on, "${card.title}" goes ahead without asking`} className="mr-auto flex cursor-pointer items-center gap-1.5 text-[11.5px] text-ink-soft">
            <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} className="accent-[var(--color-accent)]" />
            Always allow this
          </label>
        )}
        {mode === "idle" ? (
          <button onClick={() => setMode("edit")} title="Edit before approving" className={cn(btnCls, "px-2")}>
            <Pencil className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            onClick={() => {
              setDraft(original);
              setMode("idle");
            }}
            className={btnCls}
          >
            Undo edit
          </button>
        )}
        <button onClick={() => setMode("reject")} className={btnCls}>
          Reject
        </button>
        <button
          onClick={() =>
            backend.decideCard(card.id, "approved", {
              always,
              editedPayload: mode === "edit" && draft !== original ? draft : undefined,
            })
          }
          className={btnPrimaryCls}
        >
          {approveLabel}
        </button>
      </div>
    </div>
  );
}

function Footnote({ card, bots }: { card: Decidable; bots: Bot[] }) {
  const raiser = card.raisedById ? bots.find((a) => a.id === card.raisedById) : undefined;
  return (
    <div className="flex items-center gap-1.5 px-4 pb-2.5 text-[11px] text-ink-faint">
      {raiser && (
        <span>
          Raised by {raiser.kind === "subchat" ? "sub-chat" : raiser.kind === "chat" ? "chat" : ""} {raiser.name} ·
        </span>
      )}
      {card.status === "pending" ? (
        <span className="flex items-center gap-1">
          <Clock className="h-3 w-3" /> expires {fmtUntil(card.expiresAt)}
        </span>
      ) : (
        card.note && <span>Your note: "{card.note}"</span>
      )}
    </div>
  );
}

export function CardFrame({ card, bots, wide = false }: { card: Card; bots: Bot[]; wide?: boolean }) {
  const shell = cn("overflow-hidden rounded-xl border border-line bg-panel", wide ? "w-full" : "ml-[38px] max-w-lg");

  if (card.kind === "info") {
    return (
      <div className={cn(shell, "flex items-start gap-3 px-4 py-3")}>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-ink">
          <Info className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold">{card.title}</div>
          <div className="text-[12px] text-ink-soft">{card.summary}</div>
          {card.lines.map((line, i) => (
            <div key={i} className="mt-1 text-[12px] text-ink-soft">
              {line}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (card.kind === "draft_email") {
    return (
      <div className={shell}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <Mail className="h-4 w-4 shrink-0 text-accent-ink" />
          <span className="min-w-0 truncate text-[13px] font-semibold">{card.title}</span>
          {card.status !== "pending" && <DecidedChip card={card} />}
        </div>
        <div className="space-y-1 px-4 py-3 text-[12.5px]">
          {card.summary && <p className="mb-2 text-ink-soft">{card.summary}</p>}
          {(
            [
              ["From", card.from],
              ["To", card.to],
              ["Subject", card.subject],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex gap-2">
              <span className="w-14 shrink-0 text-ink-faint">{label}</span>
              <span className={label === "Subject" ? "font-medium" : "text-ink-soft"}>{value}</span>
            </div>
          ))}
          <div className="mt-2 max-h-96 overflow-y-auto whitespace-pre-wrap rounded-lg bg-canvas px-3 py-2 leading-relaxed text-ink-soft [overflow-wrap:anywhere]">{card.body}</div>
        </div>
        <Footnote card={card} bots={bots} />
        {card.status === "pending" && <Decision card={card} approveLabel="Send" />}
      </div>
    );
  }

  const risk = RISK_META[card.risk];
  return (
    <div className={shell}>
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <ShieldCheck className="h-4 w-4 shrink-0 text-accent-ink" />
        <span className="min-w-0 truncate text-[13px] font-semibold">{card.title}</span>
        <span className="shrink-0 rounded-full bg-chip px-2 py-0.5 text-[10.5px] font-medium text-ink-soft">
          {ACTION_LABEL[card.action]}
        </span>
        <span className="tint shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium" style={tint(risk.color)}>
          {risk.label}
        </span>
        {card.status !== "pending" && <DecidedChip card={card} />}
      </div>
      <div className="px-4 py-3 text-[13px] leading-relaxed">
        <p className="text-ink-soft">{card.summary}</p>
        <code className="mt-2 block max-h-96 overflow-y-auto whitespace-pre-wrap rounded-lg bg-canvas px-2.5 py-1.5 font-mono text-[11.5px] text-ink-soft [overflow-wrap:anywhere]">
          {card.payload}
        </code>
      </div>
      <Footnote card={card} bots={bots} />
      {card.status === "pending" && <Decision card={card} approveLabel="Approve" />}
    </div>
  );
}
