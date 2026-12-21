import { Target } from "lucide-react";
import type { Bot } from "@agentic-ops/shared";
import { linkCls } from "../../auth/fields";
import { cn } from "../../lib/cn";
import { backend } from "../../state/backend";

const STATUS = {
  active: { label: "Goal", color: "#3b82f6" },
  waiting: { label: "Goal needs you", color: "#8b5cf6" },
  stopped: { label: "Goal stopped", color: "#8b8b9a" },
} as const;

/** What a chat keeps working towards, and what the last check of it found. */
export function GoalStrip({ bot }: { bot: Bot }) {
  const { goal } = bot;
  if (!goal || goal.status === "done" || bot.archivedAt) return null;
  const { label, color } = STATUS[goal.status];
  return (
    <div className="flex shrink-0 items-start gap-2.5 border-t border-line bg-panel px-5 py-2 text-[12px]">
      <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
      <div className="min-w-0 flex-1">
        <div className="truncate" title={goal.objective}>
          <span className="font-medium">{label}</span>
          <span className="text-ink-soft"> · {goal.objective}</span>
        </div>
        {goal.reason && (
          <div className="line-clamp-2 text-ink-faint">
            {goal.status === "active" ? `Checked ${goal.rounds === 1 ? "once" : `${goal.rounds} times`}. ` : ""}
            {goal.reason}
          </div>
        )}
      </div>
      {goal.status !== "active" && (
        <button onClick={() => backend.setGoal(bot.id, "resume")} className={linkCls}>
          Carry on
        </button>
      )}
      <button onClick={() => backend.setGoal(bot.id, "clear")} title="Stop working towards it. The chat stays." className={linkCls}>
        Drop
      </button>
    </div>
  );
}

/** Makes the message about to be sent a goal. */
export function GoalToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      title={on ? "It keeps going until a check finds this done" : "Keep going until it's done"}
      aria-label="Keep going until it's done"
      aria-pressed={on}
      onClick={onToggle}
      className={cn("flex items-center gap-1 rounded-lg p-1.5 text-[11.5px]", on ? "bg-accent/15 text-accent-ink" : "text-ink-faint hover:bg-hover hover:text-ink")}
    >
      <Target className="h-4 w-4" />
      {on && <span className="pr-0.5">Until done</span>}
    </button>
  );
}
