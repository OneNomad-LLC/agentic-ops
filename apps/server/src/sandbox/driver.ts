import type { ChildProcess } from "node:child_process";
import type { Duplex } from "node:stream";

export interface SandboxSpec {
  /** Stable name. The same name always gets the same computer back. */
  name: string;
  /** Folder on this server that appears as /workspace. */
  workspace: string;
}

export interface ExecOptions {
  env?: Record<string, string>;
  cwd?: string;
}

/** Everything the server needs from a sandbox, so gVisor can be swapped for microVMs. */
export interface SandboxDriver {
  /** Creates the sandbox if it is new and starts it if it is stopped or frozen. */
  ensure(spec: SandboxSpec): Promise<void>;
  /** Runs a command to the end and returns its output. Rejects if it fails. */
  run(name: string, argv: string[]): Promise<Buffer>;
  /** Starts a command with its input and output attached. */
  spawn(name: string, argv: string[], options?: ExecOptions): ChildProcess;
  /** Opens a connection to a port that listens on the sandbox's own loopback. */
  connect(name: string, port: number): Duplex;
  /** Every sandbox whose name starts with the prefix. */
  list(prefix: string): Promise<{ name: string; status: string }[]>;
  /** Freezes every process where it is. */
  pause(name: string): Promise<void>;
  resume(name: string): Promise<void>;
  stop(name: string): Promise<void>;
}

/** Something the owner can fix, with a message fit to show them. */
export class SandboxError extends Error {}
