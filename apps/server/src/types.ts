import type { OpsEvent, Snapshot } from "@agentic-ops/shared";

/** The server's state: a snapshot kept current by events, with every event saved. */
export interface Store {
  snapshot(): Snapshot;
  /** Number of the last saved event. */
  seq(): number;
  /** Applies the events, saves them and tells every subscriber, in that order. */
  emit(...events: OpsEvent[]): void;
  subscribe(listener: (events: OpsEvent[], seq: number) => void): () => void;
  close(): void;
}

/** Runs bot turns. Unit 1 ships a runtime that only says no bot is connected yet. */
export interface Runtime {
  /** A message from the owner is already in botId's thread; run a turn on it. */
  deliver(botId: string, text: string): void;
  /** Stop botId's running turn, if any. */
  stop(botId: string): void;
  /** Halt these bots where they are, for pause and stop everything. */
  freeze(botIds: string[]): void;
  thaw(botIds: string[]): void;
}
