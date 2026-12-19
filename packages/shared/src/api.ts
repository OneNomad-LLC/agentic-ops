import type { Agent, DirectorSettings, Note, OpsEvent, Project, Snapshot, Team, WorkStatus, Workspace } from "./index";

export interface CreateTeamInput {
  /** A team starts from a first message. The Director staffs it from this. */
  firstMessage: string;
  name?: string;
  projectId?: string | null;
  templateId?: string | null;
}

export interface CreateRoutineInput {
  teamId: string;
  /** The member that runs it. */
  memberId: string;
  name: string;
  /** In plain words, such as "Every weekday at 7:30". */
  schedule: string;
}

export interface DecideCardOptions {
  note?: string;
  /** Save a standing rule so this kind of card is allowed from now on. */
  always?: boolean;
  /** The owner's edit. What runs is this, not the original. */
  editedPayload?: string;
}

export type TeamPatch = Partial<
  Pick<
    Team,
    "name" | "goal" | "projectId" | "status" | "paused" | "pinned" | "priority" | "workerCap" | "budgetMonthlyUsd" | "planShareLimitPct"
  >
>;

export type AgentPatch = Partial<Pick<Agent, "name" | "title" | "icon" | "color" | "model">>;

/**
 * The backend contract. The mock implements it today; the server will
 * implement the same interface later. The UI only ever talks to this.
 */
export interface OpsBackend {
  snapshot(): Snapshot;
  subscribe(listener: (events: OpsEvent[]) => void): () => void;

  /** agentId is a member or the Director. Workers are never messaged. */
  sendMessage(agentId: string, text: string): void;
  stopTurn(agentId: string): void;

  decideCard(cardId: string, decision: "approved" | "rejected", options?: DecideCardOptions): void;
  removeRule(ruleId: string): void;

  /** A project is a label over teams. Creating one shares nothing between them. */
  createProject(name: string): Project;
  createTeam(input: CreateTeamInput): Team;
  updateTeam(teamId: string, patch: TeamPatch): void;
  saveTeamAsTemplate(teamId: string, name: string): void;
  updateAgent(agentId: string, patch: AgentPatch): void;
  /** Make a worker a permanent member of its team. */
  promoteWorker(agentId: string): void;

  addWorkItem(teamId: string, title: string): void;
  moveWorkItem(itemId: string, status: WorkStatus): void;

  createRoutine(input: CreateRoutineInput): void;
  setRoutinePaused(routineId: string, paused: boolean): void;
  removeRoutine(routineId: string): void;

  saveNote(note: Pick<Note, "teamId" | "title" | "body"> & { id?: string }): void;
  removeNote(noteId: string): void;

  setConnectionGranted(connectionId: string, teamId: string, granted: boolean): void;

  updateWorkspace(patch: Partial<Workspace>): void;

  /** Zero-token pass over the teams in focus. Logs what it found. */
  runDirectorScan(): void;
  /** Wake the Director now with the ping message, instead of waiting for the timer. */
  pingDirector(): void;
  updateDirectorSettings(patch: Partial<DirectorSettings>): void;
  removeDirectorLearning(learningId: string): void;
  resetDirectorChat(): void;
}
