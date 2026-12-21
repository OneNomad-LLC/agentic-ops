import { Duplex, type Readable, type Writable } from "node:stream";
import type { ReadableWritablePair } from "node:stream/web";

export interface SandboxSpec {
  /** Stable name. The same name always gets the same computer back. */
  name: string;
  /** Folder on the machine that runs the sandbox. It appears as /workspace. */
  workspace: string;
  /** Whether /workspace can only be read. */
  readOnly?: boolean;
}

export interface ExecOptions {
  env?: Record<string, string>;
  cwd?: string;
}

/** The part of a child process the server uses, so that it can also be one on another machine. */
export interface SandboxProcess {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  kill(): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "close", listener: (code: number | null) => void): unknown;
}

/** Everything the server needs from a sandbox, so gVisor can be swapped for microVMs. */
export interface SandboxDriver {
  /** Creates the sandbox if it is new and starts it if it is stopped or frozen. */
  ensure(spec: SandboxSpec): Promise<void>;
  /** Runs a command to the end and returns its output. Rejects if it fails. */
  run(name: string, argv: string[]): Promise<Buffer>;
  /** Starts a command with its input and output attached. */
  spawn(name: string, argv: string[], options?: ExecOptions): SandboxProcess;
  /** Opens a connection to a port that listens on the sandbox's own loopback. */
  connect(name: string, port: number): Duplex;
  /** Every sandbox whose name starts with the prefix. */
  list(prefix: string): Promise<{ name: string; status: string }[]>;
  /** Freezes every process where it is. */
  pause(name: string): Promise<void>;
  resume(name: string): Promise<void>;
  stop(name: string): Promise<void>;
  /** Deletes the sandbox and its home. The folder that was its workspace is left alone. */
  remove(name: string): Promise<void>;
}

/** A connection to a port inside a sandbox, carried by a program that runs there. */
export function connectThrough(driver: Pick<SandboxDriver, "spawn">, name: string, port: number): Duplex {
  const child = driver.spawn(name, ["socat", "-", `TCP:127.0.0.1:${port},nodelay`]);
  child.stderr.resume();
  // Node takes its own streams here too, which the types leave out.
  const stream = Duplex.from({ readable: child.stdout, writable: child.stdin } as unknown as ReadableWritablePair);
  // A dropped connection ends in "close". Without this, a caller that missed its error would stop the server.
  stream.on("error", () => {});
  child.once("error", (error) => stream.destroy(error));
  stream.once("close", () => child.kill());
  return stream;
}

/** Something the owner can fix, with a message fit to show them. */
export class SandboxError extends Error {}
