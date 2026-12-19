import { useState } from "react";
import { priorities, type Bot, type BotPatch, type Priority, type Project, type ProjectPatch, type Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { botName } from "../../lib/bots";
import { PRIORITY_LABEL } from "../../lib/states";
import { Empty, inputCls, Panel, SectionTitle } from "../common/ui";
import { rowCls, Wrap } from "./shared";

function LimitField({ label, unit, value, disabled, onChange }: { label: string; unit: string; value: number | null; disabled?: boolean; onChange: (v: number | null) => void }) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  const commit = () => {
    const parsed = Number(draft);
    onChange(draft.trim() === "" || !Number.isFinite(parsed) || parsed <= 0 ? null : parsed);
  };
  return (
    <label className="flex items-center gap-2 text-[12.5px] text-ink-soft">
      <span className="w-40 shrink-0">{label}</span>
      <input
        type="number"
        min={0}
        value={draft}
        disabled={disabled}
        placeholder="No limit"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className={cn(inputCls, "w-32")}
      />
      <span className="text-ink-faint">{unit}</span>
    </label>
  );
}

function Meter({ used, limit, label }: { used: number; limit: number | null; label: string }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-[12.5px]">
        <span className="font-medium">{label}</span>
        <span className="text-ink-faint">{limit ? `${Math.round(pct)}% of the limit` : "No limit set"}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-chip">
        <div className={cn("h-full rounded-full", pct > 85 ? "bg-st-blocked" : "bg-accent")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

type Row = Snapshot["usage"][number];

function Breakdown({ title, rows, keyOf, nameOf }: { title: string; rows: Row[]; keyOf: (r: Row) => string; nameOf: (key: string) => string }) {
  const totals = new Map<string, { usd: number; pct: number }>();
  for (const row of rows) {
    const total = totals.get(keyOf(row)) ?? { usd: 0, pct: 0 };
    totals.set(keyOf(row), { usd: total.usd + row.payPerUseUsd, pct: total.pct + row.planSharePct });
  }
  const sorted = [...totals].sort(([, a], [, b]) => b.usd - a.usd || b.pct - a.pct);
  return (
    <>
      <SectionTitle right={<span className="text-[12px] text-ink-faint">Last 14 days</span>}>{title}</SectionTitle>
      <Panel>
        {sorted.map(([key, total]) => (
          <div key={key} className={cn(rowCls, "flex items-center gap-3 py-2 text-[12.5px]")}>
            <span className="min-w-0 flex-1 truncate">{nameOf(key)}</span>
            <span className="w-20 shrink-0 text-right tabular-nums">${total.usd.toFixed(2)}</span>
            <span className="w-24 shrink-0 text-right tabular-nums text-ink-faint">{total.pct.toFixed(1)}% of plan</span>
          </div>
        ))}
        {sorted.length === 0 && <Empty>No usage in the last 14 days.</Empty>}
      </Panel>
    </>
  );
}

type Props = { snap: Snapshot; readOnly?: boolean } & (
  | { kind: "project"; target: Project; onChange: (patch: ProjectPatch) => void }
  | { kind: "agent"; target: Bot; onChange: (patch: BotPatch) => void }
);

export function BudgetPanel({ snap, target, kind, readOnly, onChange }: Props) {
  // Only fields both patch types share are ever sent.
  const change = onChange as (patch: ProjectPatch & BotPatch) => void;
  const since = new Date(Date.now() - 13 * 86_400_000).toISOString().slice(0, 10);
  const rows = snap.usage.filter((u) => u.date >= since && (kind === "project" ? u.projectId === target.id : u.botId === target.id));
  return (
    <Wrap>
      <SectionTitle>This month</SectionTitle>
      <Panel className="space-y-4 p-4">
        <Meter used={target.spentMonthUsd} limit={target.budgetMonthlyUsd} label={`$${target.spentMonthUsd.toFixed(2)} pay-per-use`} />
        <Meter used={target.planShareUsedPct} limit={target.planShareLimitPct} label={`${target.planShareUsedPct}% of the subscription plan`} />
      </Panel>

      <SectionTitle>Limits</SectionTitle>
      <Panel className={cn("space-y-3 p-4", readOnly && "opacity-60")}>
        <LimitField
          key={`${target.id}-usd`}
          label="Pay-per-use"
          unit="dollars a month"
          value={target.budgetMonthlyUsd}
          disabled={readOnly}
          onChange={(budgetMonthlyUsd) => change({ budgetMonthlyUsd })}
        />
        <LimitField
          key={`${target.id}-plan`}
          label="Subscription"
          unit="percent of the plan"
          value={target.planShareLimitPct}
          disabled={readOnly}
          onChange={(planShareLimitPct) => change({ planShareLimitPct })}
        />
        <p className="text-[12px] text-ink-faint">
          Leave a limit empty for none. Subscription use is tracked here but never charged to the pay-per-use budget.
        </p>
      </Panel>

      <SectionTitle>Priority</SectionTitle>
      <select
        aria-label="Priority"
        value={target.priority}
        disabled={readOnly}
        onChange={(e) => change({ priority: e.target.value as Priority })}
        className={cn(inputCls, "w-40", readOnly && "opacity-60")}
      >
        {priorities.map((priority) => (
          <option key={priority} value={priority}>
            {PRIORITY_LABEL[priority]}
          </option>
        ))}
      </select>
      <p className="mt-2 text-[12px] text-ink-faint">When usage runs short, low priority pauses first and resumes when the limit resets.</p>

      <Breakdown title="Usage by model" rows={rows} keyOf={(r) => r.model} nameOf={(model) => model} />
      {kind === "project" && (
        <Breakdown title="Usage by chat" rows={rows} keyOf={(r) => r.botId} nameOf={(id) => botName(snap, id) || "Removed chat"} />
      )}
    </Wrap>
  );
}
