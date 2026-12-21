import type { Bot, OpsBackend } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { createClaudeRuntime } from "./bots/runtime";
import { acrossTools, routineTools } from "./bots/tools/across";
import { directorTools } from "./bots/tools/director";
import type { BotTool } from "./bots/tools/tool";
import { createCards } from "./cards";
import { createAccounts, type Accounts } from "./connections/accounts";
import { connectionEffects, connectionTools } from "./connections/tools";
import { createCrossings, type Crossings } from "./crossings";
import { createDirector } from "./director";
import { createEngine } from "./engine";
import { startKeeper } from "./keeper";
import type { Ops } from "./ops";
import type { Computers } from "./sandbox/computers";
import type { Runtime, Store } from "./types";
import type { Vault } from "./vault";

export interface Work {
  engine: OpsBackend;
  runtime: Runtime;
  accounts: Accounts;
  close(): Promise<void>;
}

/** Everything that does work, joined up and running: bots, cards, the Director and the clock. */
export async function createWork(store: Store, ops: Ops, db: Database, computers: Computers, vault: Vault): Promise<Work> {
  const cards = createCards(ops, db);
  const accounts = createAccounts(ops, vault);
  const connections = { ops, cards, vault, accounts, computers };
  let crossings: Crossings;
  const tools = (bot: Bot): BotTool[] => {
    if (bot.kind === "director") return directorTools(ops, cards, runtime);
    return [...acrossTools(crossings, bot), ...connectionTools(connections, bot), ...(bot.kind === "agent" ? routineTools(ops) : [])];
  };
  const runtime = await createClaudeRuntime(ops, db, computers, tools);
  crossings = createCrossings(ops, db, cards, runtime);
  cards.connect(
    {
      crossing: crossings.approved,
      create_agent(instructions, data: { name: string; title: string }) {
        const agent = ops.makeAgent({ ...data, instructions }, ops.directorName());
        return `${agent.name} now exists, with the id ${agent.id}.`;
      },
      ...connectionEffects(connections),
    },
    runtime.deliver,
  );
  const director = createDirector(ops, db, runtime);
  const engine = createEngine(store, ops, cards, runtime, director, vault);
  runtime.begin();
  director.reschedule();
  const stopKeeper = startKeeper(ops, cards, runtime);
  return {
    engine,
    runtime,
    accounts,
    async close() {
      stopKeeper();
      director.close();
      await runtime.close();
    },
  };
}
