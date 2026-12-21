import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlanStatus } from "@agentic-ops/shared";
import type { SandboxDriver } from "@agentic-ops/sandbox";
import { startModel, type Reply, type Request } from "../src/stand-in";

/** Runs commands in a folder on this machine instead of a container. */
function localDriver(): SandboxDriver & { status: Map<string, string> } {
  const status = new Map<string, string>();
  const folders = new Map<string, string>();
  return {
    status,
    async ensure({ name, workspace }) {
      mkdirSync(workspace, { recursive: true });
      folders.set(name, workspace);
      status.set(name, "running");
    },
    run: async () => Buffer.from(""),
    spawn(name, argv) {
      const cwd = folders.get(name) ?? "/";
      const local = argv.map((arg) => arg.replaceAll("/home/agent", `${cwd}-home`).replace(/\/workspace(?!s)/g, () => cwd));
      const command = local[0] === "ops-exec" ? ["bash", "-c", local[4] ?? ""] : ["bash", "head", "git", "ls", "mkdir", "tar"].includes(local[0] ?? "") ? local : ["true"];
      return spawn(command[0] ?? "true", command.slice(1), { cwd, stdio: "pipe" });
    },
    connect: () => {
      throw new Error("There are no screens in tests.");
    },
    list: async (prefix) => [...status].filter(([name]) => name.startsWith(prefix)).map(([name, state]) => ({ name, status: state })),
    pause: async (name) => void status.set(name, "paused"),
    resume: async (name) => void status.set(name, "running"),
    stop: async (name) => void status.set(name, "exited"),
    remove: async (name) => void status.delete(name),
  };
}

/** The whole server but its web side, with a scripted model behind the real Claude Code. */
export async function startServer(answer: (request: Request) => Reply | Promise<Reply>, readPlan: (account: string) => Promise<PlanStatus | null> = async () => null) {
  const dataDir = mkdtempSync(join(tmpdir(), "agentic-ops-test-"));
  /** What the check of finished work answers. */
  let judge: (request: Request) => Reply | Promise<Reply> = () => ({ text: '{"verdict":"done","reason":"It is there."}' });
  const model = await startModel((request) => (request.system.includes("You check whether a task has been done") ? judge(request) : answer(request)));
  const claudeBin = join(dataDir, "claude-with-test-model");
  // Two retries would only slow a test that expects an error.
  const settings = `export ANTHROPIC_BASE_URL=${model.url} ANTHROPIC_API_KEY="test-$(basename "$CLAUDE_CONFIG_DIR")"`;
  writeFileSync(claudeBin, `#!/bin/sh\nexport CLAUDE_CODE_MAX_RETRIES=0\n[ -n "$ANTHROPIC_BASE_URL" ] || ${settings}\nexec claude "$@"\n`);
  chmodSync(claudeBin, 0o755);
  process.env.DATA_DIR = dataDir;
  process.env.CLAUDE_BIN = claudeBin;

  const { db } = await import("../src/db");
  const { openStore } = await import("../src/store");
  const { emptySnapshot } = await import("../src/initial");
  const { createMachines } = await import("../src/machines");
  const { createOps } = await import("../src/ops");
  const { createComputers } = await import("../src/sandbox/computers");
  const { openVault } = await import("../src/vault");
  const { createWork } = await import("../src/work");

  const driver = localDriver();
  const store = openStore(db, emptySnapshot);
  const ops = createOps(store);
  const machines = createMachines(ops);
  const computers = createComputers(store, driver, dataDir, machines.driverFor);
  const vault = openVault(db, dataDir);
  let work = await createWork(store, ops, db, computers, vault, machines, readPlan);

  return {
    dataDir,
    driver,
    ops,
    store,
    db,
    get archive() {
      return work.archive;
    },
    get backups() {
      return work.backups;
    },
    computers,
    machines,
    vault,
    get providers() {
      return work.providers;
    },
    get usage() {
      return work.usage;
    },
    get accounts() {
      return work.accounts;
    },
    get runtime() {
      return work.runtime;
    },
    get engine() {
      return work.engine;
    },
    set judge(next: typeof judge) {
      judge = next;
    },
    snap: () => store.snapshot(),
    said: (botId: string) => store.snapshot().threads.flatMap((m) => (m.threadId === botId && m.kind === "text" ? [m.text] : [])),
    events: (botId: string) => store.snapshot().threads.flatMap((m) => (m.threadId === botId && m.kind === "event" ? [m.text] : [])),
    async until(what: string, check: () => unknown, ms = 60_000) {
      const end = Date.now() + ms;
      while (!check()) {
        if (Date.now() > end) throw new Error(`Timed out waiting: ${what}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
    async restart() {
      await work.close();
      work = await createWork(store, ops, db, computers, vault, machines, readPlan);
    },
    async close() {
      await work.close();
      model.close();
      store.close();
      db.close();
    },
  };
}
