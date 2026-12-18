import type { Agent, DirectorSettings, OpsEvent, Snapshot, Team, WorkStatus } from "./index";

export interface SpawnRoleInput {
  name: string;
  title: string;
}

export interface SpawnTeamInput {
  businessId: string;
  name: string;
  goal: string;
  budgetSliceUsd: number;
  roles: SpawnRoleInput[];
}

export interface CreateAgentInput {
  name: string;
  title: string;
  kind: Agent["kind"];
  businessId: string | null;
  color: string;
  shape: Agent["shape"];
  model: string;
  tools: string[];
  budgetDailyUsd: number | null;
}

/**
 * The backend contract. The mock implements it today; the server will
 * implement the same interface later. The UI only ever talks to this.
 */
export interface OpsBackend {
  snapshot(): Snapshot;
  subscribe(listener: (events: OpsEvent[]) => void): () => void;
  sendMessage(agentId: string, text: string): void;
  decideCard(cardId: string, decision: "approved" | "rejected", note?: string): void;
  /** Zero-token pass over the threads in focus. Logs what it found. */
  runDirectorScan(): void;
  /** Wake the director now with the ping message, instead of waiting for the timer. */
  pingDirector(): void;
  updateDirectorSettings(patch: Partial<DirectorSettings>): void;
  removeDirectorLearning(learningId: string): void;
  resetDirectorChat(): void;
  spawnTeam(input: SpawnTeamInput): Team;
  createAgent(input: CreateAgentInput): Agent;
  moveWorkItem(itemId: string, status: WorkStatus): void;
  setAgentPinned(agentId: string, pinned: boolean): void;
  setAgentHidden(agentId: string, hidden: boolean): void;
}