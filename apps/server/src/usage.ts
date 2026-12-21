import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { accountsInUse, type Bot, type PlanStatus } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { accountEnv } from "./ai-accounts";
import { readCodexPlan } from "./codex";
import { config } from "./config";
import { DIRECTOR_ID } from "./initial";
import type { Ops } from "./ops";
import type { Access } from "./providers";

const READ_EVERY_MS = 10 * 60_000;
const READ_AFTER_TURN_MS = 60_000;
const WEEK_MS = 7 * 24 * 3_600_000;

/** What one model used in a conversation so far, as Claude Code counts it. */
export interface ModelUse {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  costUSD: number;
}
export type Totals = Record<string, ModelUse>;

export interface Usage {
  /** Counts a turn. The totals cover the whole conversation, so what is new is worked out here. */
  record(bot: Bot, ref: string, access: Access, sessionId: string, totals: Totals): void;
  /** Reads how much of each subscription is gone, unless that was done moments ago. */
  refresh(now?: boolean): Promise<void>;
  /** Spent on pay-per-use across everything this month. */
  monthUsd(): number;
  close(): void;
}

/** Asks Claude Code how much of an account's plan is used. It costs no model turn. Null when no plan is signed in. */
export function readClaudePlan(account: string): Promise<PlanStatus | null> {
  return new Promise((resolve, reject) => {
    const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--setting-sources", "", "--strict-mcp-config", "--tools", ""];
    const child = spawn(config.claudeBin, args, { env: accountEnv("claude", account), stdio: ["pipe", "pipe", "ignore"], timeout: 30_000 });
    let found: PlanStatus | null | undefined;
    child.once("error", reject);
    child.once("close", () => (found === undefined ? reject(new Error("Claude Code did not say how much of the plan is used.")) : resolve(found)));
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        const reply = JSON.parse(line) as {
          type?: string;
          response?: { response?: { rate_limits?: Record<"five_hour" | "seven_day", { utilization: number | null; utilization_precise?: number | null; resets_at: string | null } | null> | null } };
        };
        if (reply.type !== "control_response") return;
        const { five_hour: session, seven_day: week } = reply.response?.response?.rate_limits ?? {};
        const pct = (window: typeof week) => window?.utilization_precise ?? window?.utilization ?? 0;
        found = week?.resets_at
          ? { weekPct: pct(week), weekResetsAt: week.resets_at, sessionPct: pct(session), sessionResetsAt: session?.resets_at ?? null, readAt: new Date().toISOString() }
          : null;
      } catch {
        // Anything else it prints is of no interest here.
      } finally {
        if (found !== undefined) child.stdin.end();
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: "usage", request: { subtype: "get_usage", skip_behaviors: true } })}\n`);
  });
}

/** Several plans as one, for the owner and the Director: how much of them all is gone, and when some of it comes back. */
function together(plans: PlanStatus[]): PlanStatus | null {
  const [first] = plans;
  if (!first || plans.length === 1) return first ?? null;
  const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;
  const soonest = (times: (string | null)[]) => times.filter((time) => time !== null).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  return {
    weekPct: mean(plans.map((plan) => plan.weekPct)),
    weekResetsAt: soonest(plans.map((plan) => plan.weekResetsAt)) ?? first.weekResetsAt,
    sessionPct: mean(plans.map((plan) => plan.sessionPct)),
    sessionResetsAt: soonest(plans.map((plan) => plan.sessionResetsAt)),
    readAt: first.readAt,
  };
}

/**
 * Keeps what every bot uses. Money is counted per turn. The plan only says how much is gone in all, so whatever it
 * rose by since the last look is shared out over the turns in between by what each would have cost.
 */
export function createUsage(ops: Ops, db: Database, readPlan: (account: string) => Promise<PlanStatus | null>, onRead: () => void): Usage {
  db.exec(`
    CREATE TABLE IF NOT EXISTS usage_turns (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, date TEXT NOT NULL, project_id TEXT, bot_id TEXT NOT NULL, model TEXT NOT NULL, weight REAL NOT NULL, usd REAL NOT NULL, plan_pct REAL);
    CREATE INDEX IF NOT EXISTS usage_turns_at ON usage_turns (at);
    CREATE TABLE IF NOT EXISTS usage_totals (session_id TEXT PRIMARY KEY, body TEXT NOT NULL);
  `);
  // Turns from before there could be several subscriptions were all on the first.
  if (!(db.pragma("table_info(usage_turns)") as { name: string }[]).some(({ name }) => name === "account")) db.exec("ALTER TABLE usage_turns ADD COLUMN account TEXT NOT NULL DEFAULT 'claude'");
  const add = db.prepare("INSERT INTO usage_turns (at, date, project_id, bot_id, model, weight, usd, plan_pct, account) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const totalsFor = db.prepare("SELECT body FROM usage_totals WHERE session_id = ?");
  const saveTotals = db.prepare("INSERT OR REPLACE INTO usage_totals (session_id, body) VALUES (?, ?)");
  const open = db.prepare("SELECT id, date, project_id, bot_id, model, weight FROM usage_turns WHERE plan_pct IS NULL AND account = ?");
  const setShare = db.prepare("UPDATE usage_turns SET plan_pct = ? WHERE id = ?");
  const day = db.prepare("SELECT SUM(usd) AS usd, SUM(COALESCE(plan_pct, 0)) AS pct FROM usage_turns WHERE date = ? AND project_id IS ? AND bot_id = ? AND model = ?");
  const month = db.prepare("SELECT project_id, bot_id, SUM(usd) AS total FROM usage_turns WHERE date >= ? GROUP BY project_id, bot_id");
  const week = db.prepare("SELECT project_id, bot_id, SUM(COALESCE(plan_pct, 0)) AS total FROM usage_turns WHERE at >= ? AND account = ? GROUP BY project_id, bot_id");
  type Row = { id: number; date: string; project_id: string | null; bot_id: string; model: string; weight: number };
  type Sum = { project_id: string | null; bot_id: string; total: number };

  let lastRead = 0;
  let reading: Promise<void> | null = null;

  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: ops.snap().workspace.profile.timeZone });
  const monthStart = () => `${today().slice(0, 7)}-01`;
  const round = (value: number, digits: number) => Number(value.toFixed(digits));

  /** The Claude accounts work runs on, with the last look at each. */
  function claudeAccounts(): { id: string; usage: PlanStatus | null }[] {
    const { aiAccounts, workspace, plan } = ops.snap();
    const inUse = accountsInUse(aiAccounts, "claude", workspace.switchAccounts);
    return inUse.length ? inUse : [{ id: "claude", usage: plan }];
  }

  function publishDay({ date, project_id, bot_id, model }: Pick<Row, "date" | "project_id" | "bot_id" | "model">) {
    const { usd, pct } = day.get(date, project_id, bot_id, model) as { usd: number; pct: number };
    ops.emit({ type: "usage_upsert", row: { date, projectId: project_id, botId: bot_id, model, payPerUseUsd: round(usd, 4), planSharePct: round(pct, 3) } });
  }

  /** Brings what each project and agent has used up to date. Also run now and then, for when a month or week turns. */
  function publishTotals() {
    const { projects, bots } = ops.snap();
    const money = month.all(monthStart()) as Sum[];
    // Each plan has a week of its own.
    const share = claudeAccounts().flatMap(({ id, usage }) => week.all(new Date((usage ? Date.parse(usage.weekResetsAt) : Date.now()) - WEEK_MS).toISOString(), id) as Sum[]);
    const sum = (rows: Sum[], own: (row: Sum) => boolean) => rows.filter(own).reduce((total, row) => total + row.total, 0);
    const totals = (own: (row: Sum) => boolean) => ({ spentMonthUsd: round(sum(money, own), 2), planShareUsedPct: round(sum(share, own), 1) });
    const changed = (before: { spentMonthUsd: number; planShareUsedPct: number }, now: ReturnType<typeof totals>) =>
      before.spentMonthUsd !== now.spentMonthUsd || before.planShareUsedPct !== now.planShareUsedPct;
    for (const project of projects) {
      const now = totals((row) => row.project_id === project.id);
      if (changed(project, now)) ops.emit({ type: "project_upsert", project: { ...project, ...now } });
    }
    for (const bot of bots) {
      if (bot.kind === "subchat") continue;
      const now = totals((row) => row.bot_id === bot.id);
      if (changed(bot, now)) ops.emit({ type: "bot_upsert", bot: { ...bot, ...now } });
      const { status } = ops.snap().director;
      if (bot.id === DIRECTOR_ID && status.tokenUsageWeekPct !== now.planShareUsedPct) ops.emit({ type: "director_status", status: { ...status, tokenUsageWeekPct: now.planShareUsedPct } });
    }
  }

  /** Shares are of all the plans in use together, so they never add up to more than the whole. */
  function shareOut(account: string, plans: number, before: PlanStatus | null, now: PlanStatus) {
    const rows = open.all(account) as Row[];
    // Without an earlier look there is no telling what the rise was.
    if (!before || rows.length === 0) return;
    const sameWeek = Math.abs(new Date(before.weekResetsAt).getTime() - new Date(now.weekResetsAt).getTime()) < 3_600_000;
    const rise = (sameWeek ? now.weekPct - before.weekPct : now.weekPct) / plans;
    // Too small to show yet. These turns stay open until it does.
    if (rise <= 0) return;
    const weight = rows.reduce((total, row) => total + row.weight, 0);
    db.transaction(() => {
      for (const row of rows) setShare.run(weight > 0 ? (rise * row.weight) / weight : rise / rows.length, row.id);
    })();
    const seen = new Set<string>();
    for (const row of rows) {
      const key = JSON.stringify([row.date, row.project_id, row.bot_id, row.model]);
      if (!seen.has(key)) publishDay(row);
      seen.add(key);
    }
  }

  function keep(id: string, usage: PlanStatus) {
    const accounts = ops.snap().aiAccounts;
    if (accounts.some((account) => account.id === id)) ops.emit({ type: "ai_accounts", accounts: accounts.map((account) => (account.id === id ? { ...account, usage } : account)) });
  }

  async function read() {
    lastRead = Date.now();
    const inUse = claudeAccounts();
    const plans: PlanStatus[] = [];
    let failed: unknown = null;
    for (const { id, usage: before } of inUse) {
      const now = await readPlan(id).catch((error) => ((failed = error), before));
      if (!now) continue;
      if (now !== before) shareOut(id, inUse.length, before, now);
      plans.push(now);
      keep(id, now);
    }
    if (failed && plans.length === 0) throw failed;
    const plan = together(plans);
    if (plan || ops.snap().plan) ops.emit({ type: "plan_status", plan });
    // These are not needed for running bots, only to show them and to know when a limit ends.
    for (const { id, kind, signedIn } of ops.snap().aiAccounts) {
      if (!signedIn || inUse.some((account) => account.id === id)) continue;
      const usage = await (kind === "codex" ? readCodexPlan(id) : readPlan(id)).catch(() => null);
      if (usage) keep(id, usage);
    }
    publishTotals();
    onRead();
  }

  function refresh(now = false): Promise<void> {
    if (reading) return now ? reading.then(() => refresh(true)) : reading;
    if (!now && Date.now() - lastRead < READ_AFTER_TURN_MS) return Promise.resolve();
    reading = read()
      .catch((error) => console.error("Could not read the plan's usage:", error))
      .finally(() => (reading = null));
    return reading;
  }

  const timer = setInterval(() => void refresh(), READ_EVERY_MS);
  let soon: NodeJS.Timeout | undefined;

  return {
    record(bot, ref, access, sessionId, totals) {
      const saved = totalsFor.get(sessionId) as { body: string } | undefined;
      const before = saved ? (JSON.parse(saved.body) as Totals) : {};
      let cost = 0;
      for (const [model, now] of Object.entries(totals)) {
        const last = before[model];
        // A count that went down has started over.
        const old = last && last.outputTokens <= now.outputTokens && last.costUSD <= now.costUSD ? last : undefined;
        const input = now.inputTokens + now.cacheReadInputTokens + now.cacheCreationInputTokens - (old ? old.inputTokens + old.cacheReadInputTokens + old.cacheCreationInputTokens : 0);
        cost += access.price ? (input * access.price.input + (now.outputTokens - (old?.outputTokens ?? 0)) * access.price.output) / 1e6 : now.costUSD - (old?.costUSD ?? 0);
      }
      saveTotals.run(sessionId, JSON.stringify({ ...before, ...totals }));
      if (cost <= 0 && access.pay !== "free") return;
      const row = { date: today(), project_id: bot.projectId, bot_id: bot.parentId ?? bot.id, model: ref };
      add.run(new Date().toISOString(), row.date, row.project_id, row.bot_id, ref, cost, access.pay === "money" ? cost : 0, access.pay === "plan" ? null : 0, access.source);
      publishDay(row);
      publishTotals();
      if (!access.login) return;
      clearTimeout(soon);
      soon = setTimeout(() => void refresh(), Math.max(0, lastRead + READ_AFTER_TURN_MS - Date.now()));
    },
    refresh,
    monthUsd: () => (month.all(monthStart()) as Sum[]).reduce((total, row) => total + row.total, 0),
    close() {
      clearInterval(timer);
      clearTimeout(soon);
    },
  };
}
