import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import type { Bot } from "@agentic-ops/shared";
import type { Store } from "../types";
import { SandboxError, type SandboxDriver, type SandboxSpec } from "./driver";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface Computers {
  /** Starts the bot's sandbox and its screen if they are not up, and returns a connection to the screen. */
  openScreen(botId: string): Promise<Duplex>;
  /** Starts them without connecting. */
  start(botId: string): Promise<void>;
}

/** Decides which sandbox a bot works in and gives each chat its own screen there. */
export function createComputers(store: Store, driver: SandboxDriver, dataDir: string): Computers {
  // Two installs on one machine must not share computers.
  const install = createHash("sha256").update(dataDir).digest("hex").slice(0, 6);

  function findBot(botId: string): Bot {
    const bot = store.snapshot().bots.find((b) => b.id === botId);
    if (!bot || !SAFE_ID.test(botId)) throw new SandboxError("That chat no longer exists.");
    if (bot.kind === "director") throw new SandboxError("The Director has no computer.");
    return bot;
  }

  /** One sandbox per project and per agent. Chats with no project share one. */
  function sandboxOf(bot: Bot): SandboxSpec {
    const parent = bot.parentId ? store.snapshot().bots.find((b) => b.id === bot.parentId) : undefined;
    const owner = parent ?? bot;
    const key = owner.projectId ?? (owner.kind === "agent" ? owner.id : "personal");
    if (!SAFE_ID.test(key)) throw new SandboxError("That project has an id a sandbox cannot use.");
    return { name: `ops-${install}-${key}`, workspace: join(dataDir, "workspaces", key) };
  }

  async function screenPort(botId: string) {
    const spec = sandboxOf(findBot(botId));
    await driver.ensure(spec);
    const port = Number((await driver.run(spec.name, ["ops-screen", "up", botId])).toString());
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("The screen did not start.");
    return { name: spec.name, port };
  }

  return {
    async openScreen(botId) {
      const { name, port } = await screenPort(botId);
      return driver.connect(name, port);
    },
    async start(botId) {
      await screenPort(botId);
    },
  };
}
