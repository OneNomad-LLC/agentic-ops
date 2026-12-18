import type { AgentState, WorkStatus } from "@agentic-ops/shared";
import { STATE_META, WORK_STATUS_META } from "../../lib/states";
import { cn } from "../../lib/cn";

export function StateDot({ state, className }: { state: AgentState; className?: string }) {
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

export function StateBadge({ state }: { state: AgentState }) {
  const meta = STATE_META[state];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ background: meta.soft, color: meta.color }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
      {meta.label}
    </span>
  );
}

export function WorkStatusBadge({ status }: { status: WorkStatus }) {
  const meta = WORK_STATUS_META[status];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ background: meta.soft, color: meta.color }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
      {meta.label}
    </span>
  );
}