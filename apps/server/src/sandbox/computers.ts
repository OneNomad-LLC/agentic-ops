import { createHash, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Duplex, Readable, Writable } from "node:stream";
import { finished } from "node:stream/promises";
import type { Bot, Snapshot } from "@agentic-ops/shared";
import type { Machines } from "../machines";
import type { Store } from "../types";
import { DIRECT, SandboxError, type ExecOptions, type SandboxDriver, type SandboxSpec } from "@agentic-ops/sandbox";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Kept from each end of a long output, so one command cannot fill the server's memory. */
const KEEP_BYTES = 4 * 1024 * 1024;

export interface CommandResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

export interface CommandOptions extends ExecOptions {
  input?: string | Buffer | Readable;
  /** Where the output goes, in place of the result. The command is stopped if it writes more than the limit. */
  output?: Writable;
  outputLimit?: number;
  signal?: AbortSignal;
}

/** Whose sandbox: a project's, an agent's, or the one shared by chats in no project when both are null. */
export interface Folder {
  projectId: string | null;
  botId: string | null;
}

export interface Computers {
  /** Starts the bot's sandbox and its screen if they are not up, and returns a connection to the screen. */
  openScreen(botId: string): Promise<Duplex>;
  /** Starts them without connecting. */
  startScreen(botId: string): Promise<void>;
  /** Runs a program in the bot's sandbox. A failing exit code is a result, not an error. */
  run(botId: string, argv: string[], options?: CommandOptions): Promise<CommandResult>;
  /** The same, for a project, an agent or the shared personal folder, when no bot is involved. */
  runIn(folder: Folder, argv: string[], options?: CommandOptions): Promise<CommandResult>;
  /** Runs a shell command there, and stops it when the signal fires. */
  shell(botId: string, command: string, seconds: number, signal?: AbortSignal): Promise<CommandResult>;
  /** Runs a command on the owner's machine itself, in the folder that the bot's project is linked to. The desktop app there refuses unless the owner allowed it. */
  shellDirect(botId: string, command: string, seconds: number, signal?: AbortSignal): Promise<CommandResult>;
  /** Runs a program in the separate computer that holds a folder the owner linked for an agent. It works in /workspace there. */
  runInLinked(folderId: string, argv: string[], options?: CommandOptions): Promise<CommandResult>;
  shellInLinked(folderId: string, command: string, seconds: number, signal?: AbortSignal): Promise<CommandResult>;
  /** Runs work on a file once nothing else is working on it, whichever bot of the same computer that is. */
  exclusive<T>(botId: string, path: string, work: () => Promise<T>): Promise<T>;
  /** Folder on this server that the bot sees as /workspace, or null when it is on the owner's machine. */
  workspaceOf(botId: string): string | null;
  /** Freezes every sandbox in which nothing may run right now, and wakes the others that were frozen. */
  settle(): Promise<void>;
  /** The owner has taken over a bot's screen. Call the result when they give it back. */
  drive(botId: string): () => void;
  /** Resolves once the owner is not driving the bot's screen. */
  released(botId: string, signal?: AbortSignal): Promise<void>;
  onReleased(listener: (botId: string) => void): void;
  /** Deletes the sandbox of a project or an agent, and its folder on this server. */
  erase(id: string): Promise<void>;
  /** Deletes every sandbox of this install on this server. The folders stay. */
  eraseAll(): Promise<void>;
}

function collect() {
  const head: Buffer[] = [];
  let headSize = 0;
  let tail = Buffer.alloc(0);
  let dropped = false;
  return {
    add(chunk: Buffer) {
      if (headSize < KEEP_BYTES) {
        head.push(chunk);
        headSize += chunk.length;
        return;
      }
      tail = Buffer.concat([tail, chunk]);
      if (tail.length > 2 * KEEP_BYTES) {
        tail = tail.subarray(tail.length - KEEP_BYTES);
        dropped = true;
      }
    },
    read: () => Buffer.concat([...head, ...(dropped ? [Buffer.from("\n[output cut here]\n")] : []), tail]),
  };
}

/** Decides which sandbox a bot works in and gives each chat its own screen there. */
export function createComputers(store: Store, driver: SandboxDriver, dataDir: string, driverFor: Machines["driverFor"]): Computers {
  // Two installs on one machine must not share computers.
  const install = createHash("sha256").update(dataDir).digest("hex").slice(0, 6);
  const drivers = new Map<string, number>();
  const releaseListeners = new Set<(botId: string) => void>();
  /** The last in line for each file. */
  const busy = new Map<string, Promise<unknown>>();

  function findBot(botId: string): Bot {
    const bot = store.snapshot().bots.find((b) => b.id === botId);
    if (!bot || !SAFE_ID.test(botId)) throw new SandboxError("That chat no longer exists.");
    if (bot.kind === "director") throw new SandboxError("The Director has no computer.");
    return bot;
  }

  /** One sandbox per project and per agent. Chats with no project share one. */
  function keyOf(bot: Bot): string {
    const parent = bot.parentId ? store.snapshot().bots.find((b) => b.id === bot.parentId) : undefined;
    const owner = parent ?? bot;
    const key = owner.projectId ?? (owner.kind === "agent" ? owner.id : "personal");
    if (!SAFE_ID.test(key)) throw new SandboxError("That project has an id a sandbox cannot use.");
    return key;
  }

  const specOf = (key: string): SandboxSpec => ({ name: `ops-${install}-${key}`, workspace: join(dataDir, "workspaces", key) });

  const projectOf = (key: string) => store.snapshot().projects.find((project) => project.id === key);

  const linkedFolder = (key: string) => store.snapshot().agentFolders.find((folder) => folder.id === key);

  /** Which computer a sandbox is on, and what it is called there. */
  function placeOf(key: string): { driver: SandboxDriver; spec: SandboxSpec } {
    const machine = projectOf(key)?.localMachine ?? linkedFolder(key)?.machine;
    return machine ? { driver: driverFor(machine), spec: { name: key, workspace: "" } } : { driver, spec: specOf(key) };
  }

  /** Why nothing may run in a sandbox now, or null when something may. */
  function restReason(snap: Snapshot, key: string): string | null {
    if (snap.workspace.stopped) return "Everything is stopped. Resume it to use this computer.";
    const project = snap.projects.find((p) => p.id === key);
    if (project?.paused) return "This project is paused. Resume it to use its computer.";
    if (project?.localOffline) return `${project.localMachine?.name ?? "Your computer"} is offline. This project works there.`;
    if (project?.status === "archived") return "This project is archived. Reopen it to use its computer.";
    const folder = snap.agentFolders.find((entry) => entry.id === key);
    if (folder?.offline) return `${folder.machine.name} is offline, and ${folder.name} is there.`;
    const agent = snap.bots.find((b) => b.id === (folder?.agentId ?? key));
    if (agent?.paused) return `${agent.name} is paused. Resume it to use its computer.`;
    if (agent?.archivedAt) return `${agent.name} is archived. Reopen it to use its computer.`;
    return null;
  }

  async function ready(key: string) {
    const reason = restReason(store.snapshot(), key);
    if (reason) throw new SandboxError(reason);
    const { driver, spec } = placeOf(key);
    await driver.ensure(spec);
    return { driver, name: spec.name };
  }

  async function exec(key: string, argv: string[], { input, output, outputLimit = Infinity, signal, ...options }: CommandOptions = {}): Promise<CommandResult> {
    const { driver, name } = await ready(key);
    signal?.throwIfAborted();
    const child = driver.spawn(name, argv, options);
    const stdout = collect();
    const stderr = collect();
    // A stream that breaks ends the command. Without a listener it would end the server.
    if (input && typeof input !== "string" && !Buffer.isBuffer(input)) input.on("error", () => child.kill());
    if (output) {
      output.on("error", () => child.kill());
      // Whoever was reading has left, such as when a download is cancelled.
      output.on("close", () => output.writableFinished || child.kill());
      let written = 0;
      child.stdout?.on("data", (chunk: Buffer) => {
        written += chunk.length;
        if (written > outputLimit) child.kill();
      });
      child.stdout?.pipe(output);
    } else child.stdout?.on("data", stdout.add);
    child.stderr?.on("data", stderr.add);
    child.stdin?.on("error", () => {});
    if (input && typeof input !== "string" && !Buffer.isBuffer(input)) input.pipe(child.stdin!);
    else child.stdin?.end(input);
    const kill = () => void child.kill();
    signal?.addEventListener("abort", kill, { once: true });
    try {
      const code = await new Promise<number>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (exit) => resolve(exit ?? 143));
      });
      signal?.throwIfAborted();
      if (output && !output.writableFinished) await finished(output);
      return { code, stdout: stdout.read(), stderr: stderr.read().toString() };
    } finally {
      signal?.removeEventListener("abort", kill);
    }
  }

  const run: Computers["run"] = async (botId, argv, options = {}) =>
    exec(keyOf(findBot(botId)), argv, { ...options, env: { OPS_SCREEN: botId, ...options.env } });

  /** Killing docker exec leaves the command running, so it is stopped from inside. */
  async function shell(key: string, command: string, seconds: number, signal?: AbortSignal, env?: Record<string, string>) {
    const id = randomUUID();
    const { driver, spec } = placeOf(key);
    const stop = () => void driver.run(spec.name, ["ops-exec", "stop", id]).catch(() => {});
    signal?.addEventListener("abort", stop, { once: true });
    try {
      return await exec(key, ["ops-exec", "run", id, String(seconds), command], { cwd: "/workspace", signal, env });
    } finally {
      signal?.removeEventListener("abort", stop);
    }
  }

  /** Without this, a folder that is gone would get a new computer on this server. */
  function linkedKey(folderId: string) {
    if (!linkedFolder(folderId)) throw new SandboxError("That folder is not linked any more.");
    return folderId;
  }

  async function screenPort(botId: string) {
    const { driver, name } = await ready(keyOf(findBot(botId)));
    const port = Number((await driver.run(name, ["ops-screen", "up", botId])).toString());
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("The screen did not start.");
    return { driver, name, port };
  }

  return {
    run,
    async runIn({ projectId, botId }, argv, options) {
      const key = projectId ?? botId ?? "personal";
      if (!SAFE_ID.test(key)) throw new SandboxError("That project has an id a sandbox cannot use.");
      return exec(key, argv, options);
    },
    async openScreen(botId) {
      const { driver, name, port } = await screenPort(botId);
      return driver.connect(name, port);
    },
    async startScreen(botId) {
      await screenPort(botId);
    },
    shell: async (botId, command, seconds, signal) => shell(keyOf(findBot(botId)), command, seconds, signal, { OPS_SCREEN: botId }),
    async shellDirect(botId, command, seconds, signal) {
      const key = keyOf(findBot(botId));
      if (!projectOf(key)?.localDirect) throw new SandboxError("The owner has not allowed commands on their computer itself for this project.");
      return exec(key, [DIRECT, String(seconds), command], { signal });
    },
    runInLinked: async (folderId, argv, options) => exec(linkedKey(folderId), argv, options),
    shellInLinked: async (folderId, command, seconds, signal) => shell(linkedKey(folderId), command, seconds, signal),
    async exclusive(botId, path, work) {
      const file = `${keyOf(findBot(botId))}:${path}`;
      const mine = (busy.get(file) ?? Promise.resolve()).then(work, work);
      const settled = mine.catch(() => {}).then(() => {
        if (busy.get(file) === settled) busy.delete(file);
      });
      busy.set(file, settled);
      return mine;
    },
    workspaceOf: (botId) => placeOf(keyOf(findBot(botId))).spec.workspace || null,
    async settle() {
      const prefix = `ops-${install}-`;
      const snap = store.snapshot();
      const here = (await driver.list(prefix)).map(({ name, status }) => ({ driver, name, status, key: name.slice(prefix.length), here: true }));
      const linked = [
        ...snap.projects.flatMap((project) => (project.localMachine && !project.localOffline ? [project.localMachine] : [])),
        ...snap.agentFolders.flatMap((folder) => (folder.offline ? [] : [folder.machine])),
      ];
      const there = await Promise.all(
        [...new Set(linked.map(driverFor))].map(async (remote) => (await remote.list("")).map(({ name, status }) => ({ driver: remote, name, status, key: name, here: false }))),
      );
      await Promise.all(
        [...here, ...there.flat()].map(async ({ driver, name, status, key, here }) => {
          const rest = restReason(snap, key);
          if (here && projectOf(key)?.localMachine) return status === "exited" ? undefined : driver.stop(name);
          if (rest && status === "running") await driver.pause(name);
          if (!rest && status === "paused") await driver.resume(name);
        }),
      );
    },
    drive(botId) {
      drivers.set(botId, (drivers.get(botId) ?? 0) + 1);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        const left = (drivers.get(botId) ?? 1) - 1;
        if (left > 0) return void drivers.set(botId, left);
        drivers.delete(botId);
        for (const listener of releaseListeners) listener(botId);
      };
    },
    released(botId, signal) {
      if (!drivers.has(botId)) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const finish = () => {
          releaseListeners.delete(onRelease);
          signal?.removeEventListener("abort", onAbort);
        };
        const onRelease = (id: string) => {
          if (id !== botId) return;
          finish();
          resolve();
        };
        const onAbort = () => {
          finish();
          reject(signal?.reason);
        };
        releaseListeners.add(onRelease);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    },
    onReleased: (listener) => void releaseListeners.add(listener),
    async eraseAll() {
      for (const { name } of await driver.list(`ops-${install}-`)) await driver.remove(name);
    },
    async erase(id) {
      if (!SAFE_ID.test(id)) throw new SandboxError("That is not the id of a project or an agent.");
      const { name, workspace } = specOf(id);
      if ((await driver.list(name)).some((entry) => entry.name === name)) await driver.remove(name);
      await rm(workspace, { recursive: true, force: true });
    },
  };
}
