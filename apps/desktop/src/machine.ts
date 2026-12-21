import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { connect as connectTo } from "node:net";
import { Readable } from "node:stream";
import { createLink, SandboxError, serveDriver, type Link, type SandboxDriver, type SandboxProcess } from "@agentic-ops/sandbox";
import WebSocket from "ws";

/** The same word as in the server's relays.ts. */
const MODEL_SERVER = "model-server";
const PING_MS = 10_000;
const LONGEST_WAIT_MS = 30_000;

export interface Folder {
  projectId: string;
  folder: string;
}

/** Folders the owner picked on this computer. The server can name a project, never a folder. */
export interface Folders {
  all(): Folder[];
  set(projectId: string, folder: string | null): void;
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
  /** Whether linked projects could work here now. It is asked before each try, and may take its time. */
  ready(): Promise<boolean>;
  onState(online: boolean): void;
}

export const machineName = () => hostname().replace(/\.(local|lan|home)$/i, "").replaceAll("-", " ") || "This computer";

/** Offers this computer to the server for the linked projects, and keeps trying while the server is out of reach. */
export function startMachine({ server, id, name = machineName(), folders, driver, cookie, modelPorts, ready, onState }: MachineOptions) {
  const install = createHash("sha256").update(server).digest("hex").slice(0, 6);
  let link: Link | null = null;
  let socket: WebSocket | null = null;
  let timer: NodeJS.Timeout | undefined;
  let wait = 1000;
  let resting = false;
  let trying = false;

  const specOf = (projectId: string) => {
    const entry = folders.all().find((folder) => folder.projectId === projectId);
    if (!entry || !/^[A-Za-z0-9_-]{1,64}$/.test(projectId)) throw new SandboxError("That project is not linked to a folder on this computer.");
    return { name: `ops-linked-${install}-${projectId}`, workspace: entry.folder };
  };
  const sandboxes = serveDriver(driver, specOf, () => folders.all().map((entry) => entry.projectId));

  async function forget(projectId: string) {
    if (!folders.all().some((entry) => entry.projectId === projectId)) return;
    const { name } = specOf(projectId);
    folders.set(projectId, null);
    if ((await driver.list(name)).some((entry) => entry.name === name && entry.status !== "exited")) await driver.stop(name);
  }

  /** Joins the server to a model server on this computer. */
  function dial(port: number): SandboxProcess {
    if (!modelPorts().includes(port)) throw new SandboxError("The owner has not shared that port.");
    const socket = connectTo({ port, host: "localhost" });
    return { stdin: socket, stdout: socket, stderr: Readable.from([]), kill: () => socket.destroy(), once: (event: "error" | "close", listener: (value: never) => void) => socket.once(event, () => listener((event === "close" ? 0 : new Error("Nothing answers there.")) as never)) };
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
      spawn: (args) => (args[0] === MODEL_SERVER ? dial(Number(args[1])) : sandboxes.spawn!(args)),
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
      mine.call("hello", { id, name, folders: folders.all() }).then(
        async (reply) => {
          link = mine;
          wait = 1000;
          onState(true);
          for (const projectId of (reply as { forget: string[] }).forget) await forget(projectId);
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
    async link(projectId: string, folder: string) {
      if (!link) throw new Error("The server is out of reach.");
      const before = folders.all().find((entry) => entry.projectId === projectId);
      if (before) await forget(projectId);
      folders.set(projectId, folder);
      try {
        await link.call("link", { projectId, folder });
      } catch (error) {
        folders.set(projectId, null);
        throw error;
      }
    },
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
      const names = folders.all().map((entry) => specOf(entry.projectId).name);
      const live = (await Promise.all(names.map((name) => driver.list(name)))).flat().filter((entry) => names.includes(entry.name) && entry.status !== "exited");
      await Promise.all(live.map((entry) => driver.stop(entry.name)));
    },
  };
}
export type Machine = ReturnType<typeof startMachine>;
