import { EventEmitter } from "node:events";
import { finished } from "node:stream/promises";
import { Readable, Writable } from "node:stream";
import { SandboxError, type SandboxProcess } from "./driver";

/** Bytes one stream may have on the way before it waits for the other side to use them. */
const WINDOW = 1024 * 1024;
const CHUNK = 64 * 1024;

const STDIN = 0;
const STDOUT = 1;
const STDERR = 2;

type Frame =
  | { t: "call"; id: number; op: string; args: unknown[] }
  | { t: "done"; id: number; value?: unknown }
  | { t: "fail"; id: number; error: string; known: boolean }
  | { t: "spawn"; id: number; args: unknown[] }
  | { t: "used"; id: number; lane: number; bytes: number }
  | { t: "kill"; id: number }
  | { t: "exit"; id: number; code: number | null; error?: string; known?: boolean };

/** What carries a link: a WebSocket, on either side. */
export interface Wire {
  send(data: string | Uint8Array): void;
}

export interface Handlers {
  /** Answers a call from the other side. */
  call(op: string, args: unknown[]): Promise<unknown>;
  /** Starts a program the other side asked for. */
  spawn?(args: unknown[]): SandboxProcess;
}

/** One direction of a stream, on the side that has the bytes. */
class Outgoing extends Writable {
  private onTheWay = 0;
  private rest: Buffer = Buffer.alloc(0);
  private done: (() => void) | null = null;

  constructor(private readonly put: (bytes: Uint8Array) => void) {
    super({ highWaterMark: CHUNK });
  }

  private flow() {
    while (this.rest.length && this.onTheWay < WINDOW) {
      const part = this.rest.subarray(0, CHUNK);
      this.rest = this.rest.subarray(CHUNK);
      this.onTheWay += part.length;
      this.put(part);
    }
    if (this.rest.length) return;
    const { done } = this;
    this.done = null;
    done?.();
  }

  override _write(chunk: Buffer, _encoding: string, done: () => void) {
    this.rest = chunk;
    this.done = done;
    this.flow();
  }

  override _final(done: () => void) {
    this.put(new Uint8Array());
    done();
  }

  used(bytes: number) {
    this.onTheWay -= bytes;
    this.flow();
  }
}

/** The same direction on the side that reads it. */
class Incoming extends Readable {
  private unread = 0;

  constructor(private readonly used: (bytes: number) => void) {
    super({ highWaterMark: CHUNK });
  }

  arrive(bytes: Buffer) {
    if (bytes.length === 0) return void this.push(null);
    this.unread += bytes.length;
    if (this.push(bytes)) this._read();
  }

  override _read() {
    const { unread } = this;
    this.unread = 0;
    if (unread) this.used(unread);
  }
}

interface Stream {
  outgoing: Map<number, Outgoing>;
  incoming: Map<number, Incoming>;
  exit?(code: number | null, error?: Error): void;
  kill?(): void;
}

/** Calls and running programs over one connection, in both directions. */
export function createLink(wire: Wire, handlers: Handlers) {
  const calls = new Map<number, { done(value: unknown): void; fail(error: Error): void }>();
  /** Programs this side asked for, and programs it runs for the other side. The ids are the asker's. */
  const asked = new Map<number, Stream>();
  const serving = new Map<number, Stream>();
  let lastId = 0;
  let closed: Error | null = null;

  const send = (frame: Frame) => {
    if (!closed) wire.send(JSON.stringify(frame));
  };

  function put(id: number, lane: number, bytes: Uint8Array) {
    if (closed) return;
    const packet = Buffer.allocUnsafe(5 + bytes.length);
    packet.writeUInt32BE(id, 0);
    packet.writeUInt8(lane, 4);
    packet.set(bytes, 5);
    wire.send(packet);
  }

  const reader = (id: number, lane: number) => new Incoming((bytes) => send({ t: "used", id, lane, bytes }));
  const errorOf = (error: string, known?: boolean) => (known ? new SandboxError(error) : new Error(error));

  function serve(id: number, args: unknown[]) {
    const ended = (code: number | null, error?: Error) => {
      serving.delete(id);
      send({ t: "exit", id, code, ...(error && { error: error.message, known: error instanceof SandboxError }) });
    };
    try {
      if (!handlers.spawn) throw new Error("Nothing can be run from this side.");
      const child = handlers.spawn(args);
      const input = reader(id, STDIN);
      const lanes = [new Outgoing((bytes) => put(id, STDOUT, bytes)), new Outgoing((bytes) => put(id, STDERR, bytes))] as const;
      serving.set(id, { incoming: new Map([[STDIN, input]]), outgoing: new Map([[STDOUT, lanes[0]], [STDERR, lanes[1]]]), kill: () => child.kill() });
      input.pipe(child.stdin);
      child.stdin.on("error", () => input.resume());
      child.stdout.pipe(lanes[0]);
      child.stderr.pipe(lanes[1]);
      child.once("error", (error) => ended(null, error));
      child.once("close", (code) => void Promise.all(lanes.map((lane) => finished(lane))).then(() => serving.has(id) && ended(code), () => {}));
    } catch (error) {
      ended(null, error as Error);
    }
  }

  function readText(text: string) {
    const frame = JSON.parse(text) as Frame;
    if (frame.t === "call") {
      const fail = (error: Error) => send({ t: "fail", id: frame.id, error: error.message, known: error instanceof SandboxError });
      return void handlers.call(frame.op, frame.args).then((value) => send({ t: "done", id: frame.id, value }), fail);
    }
    if (frame.t === "done" || frame.t === "fail") {
      const call = calls.get(frame.id);
      calls.delete(frame.id);
      return frame.t === "done" ? call?.done(frame.value) : call?.fail(errorOf(frame.error, frame.known));
    }
    if (frame.t === "spawn") return serve(frame.id, frame.args);
    if (frame.t === "kill") return serving.get(frame.id)?.kill?.();
    if (frame.t === "exit") return asked.get(frame.id)?.exit?.(frame.code, frame.error === undefined ? undefined : errorOf(frame.error, frame.known));
    (frame.lane === STDIN ? asked : serving).get(frame.id)?.outgoing.get(frame.lane)?.used(frame.bytes);
  }

  function readBytes(packet: Buffer) {
    const lane = packet.readUInt8(4);
    (lane === STDIN ? serving : asked).get(packet.readUInt32BE(0))?.incoming.get(lane)?.arrive(packet.subarray(5));
  }

  return {
    /** Hands in what arrived on the wire. */
    receive(data: Buffer, binary: boolean) {
      if (binary) readBytes(data);
      else readText(data.toString());
    },

    call(op: string, ...args: unknown[]): Promise<unknown> {
      if (closed) return Promise.reject(closed);
      const id = ++lastId;
      return new Promise((done, fail) => {
        calls.set(id, { done, fail });
        send({ t: "call", id, op, args });
      });
    },

    /** Runs a program on the other side. */
    spawn(...args: unknown[]): SandboxProcess {
      const id = ++lastId;
      const events = new EventEmitter();
      // Nobody has to listen for an error that "close" also tells.
      events.on("error", () => {});
      const stdin = new Outgoing((bytes) => put(id, STDIN, bytes));
      stdin.on("error", () => {});
      const [stdout, stderr] = [reader(id, STDOUT), reader(id, STDERR)];
      const exit = (code: number | null, error?: Error) => {
        if (!asked.delete(id)) return;
        if (error) events.emit("error", error);
        if (error) for (const lane of [stdout, stderr]) lane.push(null);
        stdin.destroy();
        // As with a local program, "close" comes after the last of the output.
        const reading = [stdout, stderr].filter((lane) => lane.readableFlowing).map((lane) => finished(lane).catch(() => {}));
        void Promise.all(reading).then(() => events.emit("close", code));
      };
      asked.set(id, { outgoing: new Map([[STDIN, stdin]]), incoming: new Map([[STDOUT, stdout], [STDERR, stderr]]), exit });
      const failed = closed;
      if (failed) queueMicrotask(() => exit(null, failed));
      else send({ t: "spawn", id, args });
      return { stdin, stdout, stderr, kill: () => send({ t: "kill", id }), once: (event: "error" | "close", listener: (value: never) => void) => events.once(event, listener as (value: unknown) => void) };
    },

    /** The connection is gone: everything that was waiting on it ends with this error. */
    close(error: Error) {
      if (closed) return;
      closed = error;
      for (const { fail } of calls.values()) fail(error);
      calls.clear();
      for (const { kill, incoming } of serving.values()) {
        for (const lane of incoming.values()) lane.push(null);
        kill?.();
      }
      serving.clear();
      for (const { exit } of [...asked.values()]) exit?.(null, error);
    },
  };
}
export type Link = ReturnType<typeof createLink>;
