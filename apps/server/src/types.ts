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

/** Runs bot turns. */
export interface Runtime {
  /** Picks up whatever was unfinished when the server last stopped. */
  begin(): void;
  /** Gives the bot a message. It waits if the bot is busy, paused or out of slots. */
  deliver(botId: string, text: string): void;
  /** Carries a request to another bot. Its answer goes back to the one who asked. */
  relay(fromId: string, toId: string, request: string): void;
  /** Ends the bot's turn and drops whatever it still had to do. */
  stop(botId: string): void;
  /** Tells whoever waits for this bot's answer that none will come. */
  unanswered(botId: string): void;
  /** Ends a sub-chat for good and tells the chat that started it. */
  dismiss(botId: string): void;
  /** One question to a bot's model outside its conversation, without tools. Null when it cannot be asked now. */
  ask(botId: string, instructions: string, prompt: string): Promise<string | null>;
  /** Puts back the files a turn changed, and tells the owner and the bot. */
  undo(messageId: string): Promise<void>;
  /** Stops the bot and forgets its conversation. */
  forget(botId: string): Promise<void>;
  /** Halt these bots where they are, for pause and stop everything. They carry on after thaw. */
  freeze(botIds: string[]): void;
  thaw(): void;
  /** Something that was in the way, such as a missing sign-in, may be solved. */
  retry(): void;
  /** A limit or a model has changed, so something that was waiting may be able to run. */
  recheck(): void;
  close(): Promise<void>;
}
