import type { OpsBackend } from "./api";
import type { OpsEvent } from "./events";
import type { Snapshot } from "./model";

/** Every OpsBackend method a client may call over the socket. */
export type CallMethod = Exclude<keyof OpsBackend, "snapshot" | "subscribe">;

export const CALL_METHODS = [
  "sendMessage",
  "setGoal",
  "stopTurn",
  "undoChanges",
  "decideCard",
  "removeRule",
  "createProject",
  "updateProject",
  "unlinkFolder",
  "renameMachine",
  "removeMachine",
  "removeProject",
  "addProjectSecret",
  "removeProjectSecret",
  "startChat",
  "createAgent",
  "updateBot",
  "setBotArchived",
  "removeBot",
  "saveAgentAsTemplate",
  "addWorkItem",
  "moveWorkItem",
  "createRoutine",
  "setRoutinePaused",
  "removeRoutine",
  "saveNote",
  "removeNote",
  "addConnection",
  "setConnectionEnabled",
  "setConnectionGranted",
  "useAccountFirst",
  "updateWorkspace",
  "runDirectorScan",
  "pingDirector",
  "updateDirectorSettings",
  "resetDirectorChat",
] as const satisfies readonly CallMethod[];

/** Client to server. */
export type ClientFrame = { type: "call"; id: number; method: CallMethod; args: unknown[] };

/** Server to client. `seq` is the number of the last event the snapshot or batch includes. */
export type ServerFrame =
  | { type: "hello"; seq: number; snapshot: Snapshot }
  | { type: "events"; seq: number; events: OpsEvent[] }
  | { type: "result"; id: number; ok: true; value?: unknown }
  | { type: "result"; id: number; ok: false; error: string };

export const SOCKET_PATH = "/ws";
