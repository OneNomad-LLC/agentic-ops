import type { BotState, WorkStatus } from "@agentic-ops/shared";
import { STATE_META, WORK_STATUS_META, tint } from "../../lib/states";
import { cn } from "../../lib/cn";

export function StateDot({ state, className }: { state: BotState; className?: string }) {
  const meta = STATE_META[state];
  const active = state !== "idle" && state !== "done";
  return (
    <span
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full", active && "animate-pulse", className)}
      style={{ background: meta.color }}
      title={meta.label}
    />
  );
}

export function StateBadge({ state }: { state: BotState }) {
  const meta = STATE_META[state];
  return (
    <span
      className="shrink-0 whitespace-nowrap tint inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={tint(meta.color)}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {meta.label}
    </span>
  );
}

export function WorkStatusBadge({ status }: { status: WorkStatus }) {
  const meta = WORK_STATUS_META[status];
  return (
    <span
      className="tint inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={tint(meta.color)}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {meta.label}
    </span>
  );
}