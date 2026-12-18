import { useState } from "react";
import {
  Bot,
  Calendar,
  ChevronDown,
  Mail,
  Send,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import type { Agent, Card } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { fmtClock } from "../../lib/time";
import { backend } from "../../state/backend";
import { MiniAvatar } from "../avatar/AgentAvatar";

const RISK_META = {
  low: { label: "Low risk", color: "#059669", soft: "#e5f5ef" },
  medium: { label: "Medium risk", color: "#d97706", soft: "#fdf3e3" },
  high: { label: "High risk", color: "#e11d48", soft: "#fde8ec" },
} as const;

function DecidedChip({ status, at, note }: { status: string; at: string | null; note?: string | null }) {
  const approved = status === "approved" || status === "sent";
  return (
    <span
      className={cn(
        "ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        approved ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700",
      )}
    >
      {approved ? <Send className="h-3 w-3" /> : <X className="h-3 w-3" />}
      {status === "approved" ? "Approved" : status === "sent" ? "Sent" : status === "rejected" ? "Rejected" : "Discarded"}
      {at && <span className="font-normal"> · {fmtClock(at)}</span>}
      {note && <span className="font-normal"> · "{note}"</span>}
    </span>
  );
}

export function CardFrame({ card, agents }: { card: Card; agents: Agent[] }) {
  const [openTeam, setOpenTeam] = useState(false);

  const shell = "ml-[38px] max-w-md overflow-hidden rounded-xl border border-line bg-panel shadow-sm";

  if (card.kind === "approval") {
    const risk = RISK_META[card.risk];
    return (
      <div className={shell}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <ShieldCheck className="h-4 w-4 shrink-0 text-accent" />
          <span className="min-w-0 truncate text-[13px] font-semibold">{card.title}</span>
          <span
            className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
            style={{ background: risk.soft, color: risk.color }}
          >
            {risk.label}
          </span>
          {card.status !== "pending" && <DecidedChip status={card.status} at={card.decidedAt} note={card.note} />}
        </div>
        <div className="px-4 py-3 text-[13px] leading-relaxed">
          <p className="text-ink-soft">{card.summary}</p>
          <p className="mt-1.5">{card.detail}</p>
          <code className="mt-2 block rounded-lg bg-canvas px-2.5 py-1.5 font-mono text-[11.5px] text-ink-soft">
            {card.action}
          </code>
        </div>
        {card.status === "pending" ? (
          <div className="flex justify-end gap-2 border-t border-line px-4 py-2.5">
            <button
              onClick={() => backend.decideCard(card.id, "rejected")}
              className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-medium text-ink-soft hover:bg-canvas hover:text-ink"
            >
              Reject
            </button>
            <button
              onClick={() => backend.decideCard(card.id, "approved")}
              className="rounded-lg bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent-ink"
            >
              Approve
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (card.kind === "draft_email") {
    return (
      <div className={shell}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <Mail className="h-4 w-4 shrink-0 text-accent" />
          <span className="min-w-0 truncate text-[13px] font-semibold">{card.title}</span>
          {card.status !== "pending" && <DecidedChip status={card.status} at={card.decidedAt} />}
        </div>
        <div className="space-y-1 px-4 py-3 text-[12.5px]">
          <div className="flex gap-2">
            <span className="w-14 shrink-0 text-ink-faint">From</span>
            <span className="text-ink-soft">{card.from}</span>
          </div>
          <div className="flex gap-2">
            <span className="w-14 shrink-0 text-ink-faint">To</span>
            <span className="text-ink-soft">{card.to}</span>
          </div>
          <div className="flex gap-2">
            <span className="w-14 shrink-0 text-ink-faint">Subject</span>
            <span className="font-medium">{card.subject}</span>
          </div>
          <div className="mt-2 whitespace-pre-wrap rounded-lg bg-canvas px-3 py-2 text-[12.5px] leading-relaxed text-ink-soft">
            {card.body}
          </div>
        </div>
        {card.status === "pending" ? (
          <div className="flex justify-end gap-2 border-t border-line px-4 py-2.5">
            <button
              onClick={() => backend.decideCard(card.id, "rejected")}
              className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-medium text-ink-soft hover:bg-canvas hover:text-ink"
            >
              Discard
            </button>
            <button
              onClick={() => backend.decideCard(card.id, "approved")}
              className="rounded-lg bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent-ink"
        >
              Send
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (card.kind === "routine_created") {
    return (
      <div className={cn(shell, "flex items-center gap-3 px-4 py-3")}>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
          <Calendar className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold">Created routine "{card.routineName}"</div>
          <div className="text-[12px] text-ink-soft">{card.schedule}</div>
        </div>
      </div>
    );
  }

  if (card.kind === "team_message") {
    const names = card.recipients
      .map((id) => agents.find((a) => a.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    return (
      <div className={shell}>
        <button
          onClick={() => setOpenTeam((v) => !v)}
          className="flex w-full items-center gap-2.5 px-4 py-3 text-left"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
            <Users className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{card.title}</span>
            <span className="block truncate text-[11.5px] text-ink-soft">
              {names.length} {names.length === 1 ? "message" : "messages"} with {names.join(" and ")}
            </span>
          </span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-ink-faint transition-transform", openTeam && "rotate-180")} />
        </button>
        {openTeam && (
          <div className="space-y-1.5 border-t border-line px-4 py-3 text-[12.5px] text-ink-soft">
            {card.lines.map((line, i) => (
              <div key={i} className="flex gap-2">
                <span className="text-ink-faint">›</span>
                {line}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // bot_created
  const creator = card.createdByAgentId ? agents.find((a) => a.id === card.createdByAgentId) : undefined;
  return (
    <div className={cn(shell, "flex items-center gap-3 px-4 py-3")}>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
        <Bot className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <div className="text-[13px] font-semibold">{card.botName} joined the roster</div>
        <div className="text-[12px] text-ink-soft">
          {creator ? `Created by ${creator.name}` : "Created by you"} · {card.summary}
        </div>
      </div>
    </div>
  );
}