import type { UpdateProgress } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";

/** Steps are shown one by one, and a count to 100 as one bar. */
export function Progress({ progress: { label, done, total } }: { progress: UpdateProgress }) {
  const steps = total <= 10;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className="flex h-1.5 gap-1">
      {steps ? (
        Array.from({ length: total }, (_, i) => (
          <span key={i} className={cn("flex-1 rounded-full", i < done ? "bg-accent" : i === done ? "animate-pulse bg-accent" : "bg-chip")} />
        ))
      ) : (
        <span className="flex-1 overflow-hidden rounded-full bg-chip">
          <span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${(100 * done) / total}%` }} />
        </span>
      )}
    </div>
  );
}
