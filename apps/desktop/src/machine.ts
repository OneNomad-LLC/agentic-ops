import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { connect as connectTo } from "node:net";
import { Readable } from "node:stream";
import { createLink, DIRECT, SandboxError, serveDriver, type Link, type SandboxDriver, type SandboxProcess } from "@agentic-ops/sandbox";
import WebSocket from "ws";
import { runDirect } from "./direct";

/** The same word as in the server's relays.ts. */
const MODEL_SERVER = "model-server";
const PING_MS = 10_000;
const LONGEST_WAIT_MS = 30_000;
const OPEN_WITHIN_MS = 120_000;
const HOW_TO_ALLOW = process.platform === "darwin" ? " Allow Docker under System Settings, Privacy & Security, Files and Folders, then try again." : "";

const SYSTEM = { darwin: "macOS", win32: "Windows" }[process.platform as string] ?? "Linux";

export interface Folder {
  /** The project that works in it, or an id of its own when it is for an agent. */
  id: string;
  folder: string;
  /** The permanent agent that may use it. */
  agentId?: string;
  readOnly?: boolean;
  /** Whether the project's bots may also run commands on this computer itself, as its owner. */
  direct?: boolean;
}

/** Folders the owner picked on this computer. The server can name an id, never a folder, and cannot make one writable or direct. */
export interface Folders {
  all(): Folder[];
  put(folder: Folder): void;
  drop(id: string): void;
}

export interface MachineOptions {
  /** The server's address, such as https://ops.example.com. */
  server: string;
  id: string;
  name?: string;
  folders: Folders;
  driver: SandboxDriver;
  /** The cookies of the signed-in owner. */
  cookie(): Promise<string>;
  /** Ports of model servers here that the owner lets the server use. */
  modelPorts(): number[];
  /** Whether linked folders could be used now. It is asked before each try, and may take its time. */
  ready(): Promise<boolean>;
  onState(online: boolean): void;
  /** How long a folder may take to open when it is linked. */
  openWithin?: number;
}

export const machineName = () => hostname().replace(/\.(local|lan|home)$/i, "").replaceAll("-", " ") || "This computer";

/** Offers this computer to the server for the linked folders, and keeps trying while the server is out of reach. */
export function startMachine({ server, id, name = machineName(), folders, driver, cookie, modelPorts, ready, onState, openWithin = OPEN_WITHIN_MS }: MachineOptions) {
  const install = createHash("sha256").update(server).digest("hex").slice(0, 6);
  let link: Link | null = null;
  let socket: WebSocket | null = null;
  let timer: NodeJS.Timeout | undefined;
  let wait = 1000;
  let resting = false;
  let trying = false;

  const held = (id: string) => folders.all().find((entry) => entry.id === id);
  const specOf = (id: string) => {
    const entry = held(id);
    if (!entry || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new SandboxError("That is not linked to a folder on this computer.");
    return { name: `ops-linked-${install}-${id}`, workspace: entry.folder, readOnly: entry.readOnly ?? false };
  };
  // Docker would make an empty folder in place of one that was moved, or is on a drive that is not plugged in.
  const linked: SandboxDriver = {
    ...driver,
    async ensure(spec) {
      if (!existsSync(spec.workspace)) throw new SandboxError(`${spec.workspace} is not there. It may have been moved, or be on a drive that is not connected.`);
      return driver.ensure(spec);
    },
  };
  const sandboxes = serveDriver(linked, specOf, () => folders.all().map((entry) => entry.id));

  async function forget(id: string) {
    const entry = held(id);
    if (!entry) return;
    const { name } = specOf(id);
    folders.drop(id);
    const status = (await driver.list(name)).find((found) => found.name === name)?.status;
    // A project can be linked again and find its computer as it was. An agent's folder gets a new id each time.
    if (status && entry.agentId) await driver.remove(name);
    else if (status && status !== "exited") await driver.stop(name);
  }

  /**
   * Opens a folder while the owner is here. macOS asks them whether Docker may read places such as Documents, and holds
   * Docker up until they answer, so a bot that asked first would hang with nobody there.
   */
  async function open(entry: Folder) {
    const spec = specOf(entry.id);
    let late = false;
    let timer: NodeJS.Timeout | undefined;
    const opened = linked.ensure(spec);
    const tooLong = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        late = true;
        reject(new SandboxError(`Docker did not open that folder in time.${HOW_TO_ALLOW}`));
      }, openWithin);
    });
    opened.then(async () => {
      if (late) await (entry.agentId ? driver.remove(spec.name) : driver.stop(spec.name));
    }).catch(() => {});
    await Promise.race([opened, tooLong]).finally(() => clearTimeout(timer));
    await driver.run(spec.name, ["ls", "/workspace"]).catch(() => {
      throw new SandboxError(`Docker may not read that folder.${HOW_TO_ALLOW}`);
    });
  }

  /** Remembered here first, because the server may use it as soon as it hears of it. */
  async function offer(entry: Folder) {
    if (!link) throw new Error("The server is out of reach.");
    folders.put(entry);
    try {
      await open(entry);
      if (!link) throw new Error("The server is out of reach.");
      await link.call("link", entry);
    } catch (error) {
      await forget(entry.id).catch(() => {});
      throw error;
    }
  }

  /** Joins the server to a model server on this computer. */
  function dial(port: number): SandboxProcess {
    if (!modelPorts().includes(port)) throw new SandboxError("The owner has not shared that port.");
    const socket = connectTo({ port, host: "localhost" });
    return { stdin: socket, stdout: socket, stderr: Readable.from([]), kill: () => socket.destroy(), once: (event: "error" | "close", listener: (value: never) => void) => socket.once(event, () => listener((event === "close" ? 0 : new Error("Nothing answers there.")) as never)) };
  }

  /** Runs a command here, outside any sandbox. It starts in the folder, but nothing keeps it there. */
  function direct(id: string, [seconds, command]: string[]): SandboxProcess {
    const entry = held(id);
    if (!entry?.direct) throw new SandboxError("The owner has not allowed commands on this computer itself for that folder.");
    if (!existsSync(entry.folder)) throw new SandboxError(`${entry.folder} is not there. It may have been moved, or be on a drive that is not connected.`);
    if (!command || !(Number(seconds) > 0)) throw new SandboxError("There is nothing to run.");
    return runDirect(entry.folder, command, Number(seconds));
  }

  const retry = () => {
    clearTimeout(timer);
    if (resting) return;
    timer = setTimeout(() => void connect(), wait);
    wait = Math.min(LONGEST_WAIT_MS, wait * 2);
  };

  async function connect() {
    clearTimeout(timer);
    if (resting || socket || trying) return;
    const { origin } = new URL(server);
    trying = true;
    const cookies = await cookie().catch(() => "");
    const able = Boolean(cookies) && (folders.all().length === 0 || (await ready().catch(() => false)));
    trying = false;
    if (resting || socket) return;
    if (!able) return retry();
    const ws = new WebSocket(`${origin.replace(/^http/, "ws")}/api/machine`, { headers: { cookie: cookies, origin }, handshakeTimeout: 15_000, perMessageDeflate: false });
    socket = ws;
    const mine = createLink(ws, {
      call: (op, args) => (op === "forget" ? forget(String(args[0])) : sandboxes.call(op, args)),
      spawn(args) {
        if (args[0] === MODEL_SERVER) return dial(Number(args[1]));
        const [id, argv] = args;
        return Array.isArray(argv) && argv[0] === DIRECT ? direct(String(id), argv.slice(1).map(String)) : sandboxes.spawn!(args);
      },
    });
    let heard = true;
    const pulse = setInterval(() => {
      if (!heard) return ws.terminate();
      heard = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, PING_MS);
    ws.on("pong", () => (heard = true));
    ws.on("ping", () => (heard = true));
    ws.on("message", (data: Buffer, binary) => {
      heard = true;
      mine.receive(data, binary);
    });
    ws.on("open", () => {
      heard = true;
      mine.call("hello", { id, name, system: SYSTEM, folders: folders.all() }).then(
        async (reply) => {
          link = mine;
          wait = 1000;
          onState(true);
          for (const stale of (reply as { forget: string[] }).forget) await forget(stale);
        },
        () => ws.terminate(),
      );
    });
    // "close" always follows, and that is where it is dealt with.
    ws.on("error", () => {});
    ws.on("close", () => {
      clearInterval(pulse);
      mine.close(new SandboxError("The server is out of reach."));
      if (socket === ws) socket = null;
      if (link === mine) {
        link = null;
        onState(false);
      }
      retry();
    });
  }
  void connect();

  return {
    id,
    /** Moves a project's work to a folder here. */
    async link(projectId: string, folder: string, direct = false) {
      if (link) await forget(projectId);
      await offer({ id: projectId, folder, direct });
    },
    /** Lets a permanent agent use a folder here, next to its own computer. */
    share: (agentId: string, folder: string, readOnly: boolean) => offer({ id: `fl_${randomBytes(9).toString("base64url")}`, folder, agentId, readOnly }),
    /** Tries at once, such as after signing in. */
    reconnect() {
      resting = false;
      wait = 1000;
      void connect();
    },
    /** Leaves the server, so that its projects wait. For a computer that goes to sleep. */
    rest() {
      resting = true;
      clearTimeout(timer);
      socket?.close();
    },
    async close() {
      this.rest();
      const names = folders.all().map((entry) => specOf(entry.id).name);
      const live = (await Promise.all(names.map((name) => driver.list(name)))).flat().filter((entry) => names.includes(entry.name) && entry.status !== "exited");
      await Promise.all(live.map((entry) => driver.stop(entry.name)));
    },
  };
}
export type Machine = ReturnType<typeof startMachine>;
