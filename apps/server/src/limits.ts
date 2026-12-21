import type { Bot, Priority } from "@agentic-ops/shared";
import { DIRECTOR_ID } from "./initial";
import type { Ops } from "./ops";
import type { Access } from "./providers";

/** The part of an overall limit each priority may use, so the least important work stops first. */
const PART: Record<Priority, number> = { low: 0.85, normal: 0.95, high: 1 };

/** Why this bot has to hold off on this way of paying, or null. The words go in its status line. */
export function heldBy(ops: Ops, bot: Bot, { pay, source }: Access, monthUsd: number): string | null {
  if (pay === "free") return null;
  const { workspace, aiAccounts } = ops.snap();
  const account = aiAccounts.find((entry) => entry.id === source);
  const plan = account ? account.usage : ops.snap().plan;
  const owner = ops.projectById(bot.projectId) ?? ops.botById(bot.parentId) ?? bot;
  const priority: Priority = bot.id === DIRECTOR_ID ? "high" : owner.priority;
  const rank = priority === "high" ? "" : ` for ${priority} priority`;

  if (pay === "money") {
    if (owner.budgetMonthlyUsd !== null && owner.spentMonthUsd >= owner.budgetMonthlyUsd) return `Waiting for a new month: ${owner.name} has used its $${owner.budgetMonthlyUsd}`;
    const cap = workspace.budgetMonthlyUsd;
    if (cap !== null && monthUsd >= cap * PART[priority]) return `Waiting for a new month: $${monthUsd.toFixed(2)} of $${cap} is spent, the limit${rank}`;
    return null;
  }
  if (owner.planShareLimitPct !== null && owner.planShareUsedPct >= owner.planShareLimitPct) return `Waiting for the plan to reset: ${owner.name} has used its ${owner.planShareLimitPct}%`;
  if (!plan) return null;
  const now = Date.now();
  const cap = (workspace.planShareLimitPct ?? 100) * PART[priority];
  const windows = [
    { name: "week", pct: plan.weekPct, resetsAt: plan.weekResetsAt },
    { name: "session", pct: plan.sessionPct, resetsAt: plan.sessionResetsAt },
  ];
  const full = windows.find((window) => window.pct >= cap && window.resetsAt && new Date(window.resetsAt).getTime() > now);
  return full ? `Waiting for the plan to reset: ${Math.round(full.pct)}% of the ${full.name} is used, the limit${rank}` : null;
}

/** Dollars this bot may still spend, or null when nothing limits it. */
export function moneyLeft(ops: Ops, bot: Bot, monthUsd: number): number | null {
  const { workspace } = ops.snap();
  const owner = ops.projectById(bot.projectId) ?? ops.botById(bot.parentId) ?? bot;
  const left = [
    owner.budgetMonthlyUsd === null ? null : owner.budgetMonthlyUsd - owner.spentMonthUsd,
    workspace.budgetMonthlyUsd === null ? null : workspace.budgetMonthlyUsd - monthUsd,
  ].filter((value) => value !== null);
  return left.length ? Math.max(0.01, Math.min(...left)) : null;
}

/** Whether the Director's own limit says to leave the timer's pings out for now. */
export function pingsGuarded(ops: Ops): boolean {
  const { plan, director } = ops.snap();
  const { limitGuard } = director.settings;
  if (!plan || limitGuard === "off") return false;
  if (limitGuard !== "auto") return plan.weekPct >= Number(limitGuard);
  const week = 7 * 24 * 3_600_000;
  const gone = 1 - (new Date(plan.weekResetsAt).getTime() - Date.now()) / week;
  // Early in the week a small number says little about the pace.
  return plan.weekPct > 20 && gone > 0 && plan.weekPct / gone > 100;
}
