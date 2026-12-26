import type { Bot, BotIcon, ConnectionKind, DirectorSettings, EffortLevel, Note, OpsEvent, Project, Snapshot, WorkStatus, Workspace } from "./index";

export interface CreateProjectInput {
  /** Set by a client that needs the id before the server answers. */
  id?: string;
  name: string;
  brief?: string;
  repo?: string | null;
}

/** A file on the server that is not part of a message yet. */
export interface Upload {
  id: string;
  name: string;
  sizeBytes: number;
}

export interface StartChatInput {
  id?: string;
  /** Null starts a chat in no project. */
  projectId: string | null;
  firstMessage: string;
  model?: string;
  effort?: EffortLevel | null;
  /** Keeps going until a check finds the work done. */
  goal?: boolean;
  files?: Upload[];
}

export interface CreateAgentInput {
  id?: string;
  /** The project it works in. Without one it is a permanent agent, with a computer and memory of its own. */
  projectId?: string | null;
  name: string;
  /** Its role, such as "Personal assistant". */
  title: string;
  instructions?: string;
  icon?: BotIcon;
  color?: string;
  model?: string;
  effort?: EffortLevel | null;
  templateId?: string | null;
}

export interface CreateRoutineInput {
  /** Exactly one of projectId and agentId. */
  projectId: string | null;
  agentId: string | null;
  name: string;
  /** In plain words, such as "Every weekday at 7:30". */
  schedule: string;
}

export interface AddWorkItemInput {
  projectId: string | null;
  assigneeId: string | null;
  title: string;
}

export interface DecideCardOptions {
  note?: string;
  /** Save a standing rule so this kind of card is allowed from now on. */
  always?: boolean;
  /** The owner's edit. What runs is this, not the original. */
  editedPayload?: string;
}

export type ProjectPatch = Partial<
  Pick<
    Project,
    "name" | "color" | "leadId" | "brief" | "repo" | "status" | "paused" | "pinned" | "priority" | "budgetMonthlyUsd" | "planShareLimitPct"
  >
>;

export type BotPatch = Partial<
  Pick<
    Bot,
    | "name"
    | "title"
    | "icon"
    | "color"
    | "model"
    | "effort"
    | "instructions"
    | "pinned"
    | "paused"
    | "priority"
    | "budgetMonthlyUsd"
    | "planShareLimitPct"
  >
>;

/** What a create call hands back straight away. The full record arrives as an event. */
export interface Created {
  id: string;
}

/**
 * The backend contract. The mock implements it today; the server will
 * implement the same interface later. The UI only ever talks to this.
 */
export interface OpsBackend {
  snapshot(): Snapshot;
  subscribe(listener: (events: OpsEvent[]) => void): () => void;

  /** botId is a chat, an agent or the Director. Sub-chats are watched, never messaged. */
  /** With goal, the bot keeps going until a check finds that what the text asks for is done. */
  sendMessage(botId: string, text: string, goal?: boolean, files?: Upload[]): void;
  /** Takes up a goal again that is waiting or stopped, or drops it. */
  setGoal(botId: string, action: "resume" | "clear"): void;
  stopTurn(botId: string): void;
  /** Puts the files back as they were before the turn that this message sums up, but for those that something else changed too. */
  undoChanges(messageId: string): void;

  decideCard(cardId: string, decision: "approved" | "rejected", options?: DecideCardOptions): void;
  removeRule(ruleId: string): void;

  /** A new project comes with its lead. */
  createProject(input: CreateProjectInput): Created;
  updateProject(projectId: string, patch: ProjectPatch): void;
  /** Takes a project back to its folder on the server, or takes one linked folder from an agent. The folder is left as it is. */
  unlinkFolder(projectOrFolderId: string): void;
  /** What one of the owner's computers is called here. */
  renameMachine(machineId: string, name: string): void;
  /** Takes a computer off the list that is away and that nothing uses. It is back on it once it connects again. */
  removeMachine(machineId: string): void;
  /** Deletes an archived project for good, with its chats, notes and the folder on the server. A linked folder stays. */
  removeProject(projectId: string): void;
  addProjectSecret(projectId: string, service: string, label: string): void;
  removeProjectSecret(projectId: string, secretId: string): void;

  startChat(input: StartChatInput): Created;
  createAgent(input: CreateAgentInput): Created;
  /** Chats, agents and the Director. */
  updateBot(botId: string, patch: BotPatch): void;
  /** Not the lead of an open project. */
  setBotArchived(botId: string, archived: boolean): void;
  /** Deletes an archived chat or agent for good, with its conversation, memory and files. */
  removeBot(botId: string): void;
  saveAgentAsTemplate(agentId: string, name: string): void;

  addWorkItem(input: AddWorkItemInput): void;
  moveWorkItem(itemId: string, status: WorkStatus): void;

  createRoutine(input: CreateRoutineInput): void;
  setRoutinePaused(routineId: string, paused: boolean): void;
  removeRoutine(routineId: string): void;

  /** A project's note or a bot's memory entry. */
  saveNote(note: Pick<Note, "projectId" | "botId" | "title" | "body"> & { id?: string }): void;
  removeNote(noteId: string): void;

  /** Sign-in happens on the server; the connection arrives switched on and granted to nothing. */
  addConnection(kind: ConnectionKind): void;
  setConnectionEnabled(connectionId: string, enabled: boolean): void;
  /** targetId is a project id or an agent id. */
  setConnectionGranted(connectionId: string, targetId: string, granted: boolean): void;

  /** Puts a subscription ahead of the others of its kind. */
  useAccountFirst(accountId: string): void;

  updateWorkspace(patch: Partial<Workspace>): void;

  /** Zero-token pass over what is in focus. Logs what it found. */
  runDirectorScan(): void;
  /** Wake the Director now with the ping message, instead of waiting for the timer. */
  pingDirector(): void;
  updateDirectorSettings(patch: Partial<DirectorSettings>): void;
  resetDirectorChat(): void;
}

/** What the owner types to confirm a master reset. */
export const RESET_WORD = "RESET";
