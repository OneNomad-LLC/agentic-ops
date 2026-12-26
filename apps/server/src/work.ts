import type { Bot, OpsBackend } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { createClaudeRuntime } from "./bots/runtime";
import { createTidier } from "./bots/tidy";
import { acrossTools, agentTool, projectTool, routineTools } from "./bots/tools/across";
import { directorTools } from "./bots/tools/director";
import { historyTools } from "./bots/tools/history";
import type { BotTool } from "./bots/tools/tool";
import { createAttachments, type Attachments } from "./attachments";
import { createArchive, type Archive } from "./archive";
import { createBackups, type Backups } from "./backups";
import { createCards } from "./cards";
import { createAccounts, type Accounts } from "./connections/accounts";
import { connectionEffects, connectionTools } from "./connections/tools";
import { createCrossings, type Crossings } from "./crossings";
import { createDirector } from "./director";
import { createEngine } from "./engine";
import { startKeeper } from "./keeper";
import type { Machines } from "./machines";
import { createNotices } from "./notices";
import type { Ops } from "./ops";
import type { Computers } from "./sandbox/computers";
import { createShown, type Shown } from "./shown";
import { createProviders, type Providers } from "./providers";
import { createUsage, readClaudePlan, type Usage } from "./usage";
import type { Runtime, Store } from "./types";
import type { Vault } from "./vault";

export interface Work {
  engine: OpsBackend;
  runtime: Runtime;
  accounts: Accounts;
  providers: Providers;
  usage: Usage;
  backups: Backups;
  archive: Archive;
  shown: Shown;
  attachments: Attachments;
  close(): Promise<void>;
}

/** Everything that does work, joined up and running: bots, cards, the Director and the clock. */
export async function createWork(store: Store, ops: Ops, db: Database, computers: Computers, vault: Vault, machines: Machines, readPlan = readClaudePlan): Promise<Work> {
  const cards = createCards(ops, db);
  const archive = createArchive(db, ops);
  const accounts = createAccounts(ops, vault);
  const shown = createShown(ops, computers);
  const attachments = createAttachments(ops, db, computers, archive);
  const connections = { ops, cards, vault, accounts, computers };
  let crossings: Crossings;
  const tools = (bot: Bot): BotTool[] => {
    if (bot.kind === "director") return [projectTool(ops, runtime, attachments, bot), agentTool(ops, cards, bot), ...directorTools(ops, archive, runtime, attachments, computers), ...historyTools(ops, archive, bot)];
    return [...historyTools(ops, archive, bot), ...acrossTools(ops, crossings, bot), ...(bot.kind === "subchat" ? [] : [projectTool(ops, runtime, attachments, bot), ...(bot.projectId ? [agentTool(ops, cards, bot)] : [])]), ...connectionTools(connections, bot), ...shown.tools(bot), ...(bot.kind === "agent" ? routineTools(ops) : [])];
  };
  const providers = createProviders(ops, vault, machines);
  const usage = createUsage(ops, db, readPlan, () => runtime.recheck());
  const runtime = await createClaudeRuntime(ops, db, computers, providers, usage, archive, tools, attachments.bring);
  crossings = createCrossings(ops, db, cards, runtime);
  cards.connect(
    {
      crossing: crossings.approved,
      create_agent(instructions, { name, title, projectId, by }: { name: string; title: string; projectId?: string | null; by?: string }) {
        const agent = ops.makeAgent({ name, title, instructions, projectId }, by ?? ops.directorName());
        const project = ops.projectById(agent.projectId);
        return `${agent.name} now exists${project ? ` in ${project.name}` : ""}, with the id ${agent.id}. It has no work until someone gives it some.`;
      },
      ...connectionEffects(connections),
    },
    runtime.deliver,
  );
  const director = createDirector(ops, db, runtime);
  const engine = createEngine(store, ops, cards, runtime, director, vault, machines, computers, attachments);
  for (const project of ops.snap().projects) if (project.status !== "archived") ops.ensureLead(project.id);
  machines.begin(runtime);
  runtime.begin();
  void usage.refresh();
  director.reschedule();
  const notices = createNotices(store, ops, db, accounts);
  const backups = createBackups(ops, db, vault);
  const stopKeeper = startKeeper(ops, cards, runtime, [notices.briefWhenDue, backups.runWhenDue, archive.sweep, createTidier(ops, db, archive, runtime)]);
  return {
    engine,
    runtime,
    accounts,
    providers,
    usage,
    backups,
    archive,
    shown,
    attachments,
    async close() {
      shown.close();
      attachments.close();
      archive.close();
      stopKeeper();
      notices.close();
      director.close();
      usage.close();
      await runtime.close();
    },
  };
}
