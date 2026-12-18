import { z } from "zod";

// ---------- agents ----------

export const agentStates = ["idle", "thinking", "working", "waiting", "blocked", "done"] as const;
export const agentStateSchema = z.enum(agentStates);
export type AgentState = (typeof agentStates)[number];

export const agentKinds = ["director", "assistant", "worker"] as const;
export const agentKindSchema = z.enum(agentKinds);
export type AgentKind = (typeof agentKinds)[number];

export const avatarShapes = ["circle", "squircle", "hex"] as const;
export const avatarShapeSchema = z.enum(avatarShapes);
export type AvatarShape = (typeof avatarShapes)[number];

export const businessSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
});
export type Business = z.infer<typeof businessSchema>;

export const agentSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string(),
  kind: agentKindSchema,
  businessId: z.string().nullable(),
  teamId: z.string().nullable(),
  state: agentStateSchema,
  currentAction: z.string().nullable(),
  color: z.string(),
  shape: avatarShapeSchema,
  model: z.string(),
  tools: z.array(z.string()),
  budgetDailyUsd: z.number().nullable(),
  pinned: z.boolean(),
  hidden: z.boolean(),
  createdAt: z.string(),
});
export type Agent = z.infer<typeof agentSchema>;

export const teamSchema = z.object({
  id: z.string(),
  businessId: z.string(),
  directorAgentId: z.string(),
  name: z.string(),
  goal: z.string(),
  memberAgentIds: z.array(z.string()),
  budgetSliceUsd: z.number(),
  createdAt: z.string(),
});
export type Team = z.infer<typeof teamSchema>;

// ---------- work ----------

export const workStatuses = ["idea", "queued", "working", "waiting", "blocked", "done"] as const;
export const workStatusSchema = z.enum(workStatuses);
export type WorkStatus = (typeof workStatuses)[number];

export const workItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  businessId: z.string().nullable(),
  teamId: z.string().nullable(),
  assigneeAgentId: z.string().nullable(),
  status: workStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkItem = z.infer<typeof workItemSchema>;

// ---------- cards ----------

const cardBase = {
  id: z.string(),
  agentId: z.string(),
  businessId: z.string().nullable(),
  title: z.string(),
  summary: z.string(),
};

export const cardSchema = z.discriminatedUnion("kind", [
  z.object({
    ...cardBase,
    kind: z.literal("approval"),
    action: z.string(),
    detail: z.string(),
    risk: z.enum(["low", "medium", "high"]),
    status: z.enum(["pending", "approved", "rejected"]),
    decidedAt: z.string().nullable(),
    note: z.string().nullable(),
  }),
  z.object({
    ...cardBase,
    kind: z.literal("draft_email"),
    from: z.string(),
    to: z.string(),
    subject: z.string(),
    body: z.string(),
    status: z.enum(["pending", "sent", "discarded"]),
    decidedAt: z.string().nullable(),
  }),
  z.object({
    ...cardBase,
    kind: z.literal("routine_created"),
    routineName: z.string(),
    schedule: z.string(),
    status: z.literal("info"),
  }),
  z.object({
    ...cardBase,
    kind: z.literal("team_message"),
    senderAgentId: z.string(),
    recipients: z.array(z.string()),
    lines: z.array(z.string()),
    status: z.literal("info"),
  }),
  z.object({
    ...cardBase,
    kind: z.literal("bot_created"),
    botName: z.string(),
    createdByAgentId: z.string().nullable(),
    status: z.literal("info"),
  }),
]);
export type Card = z.infer<typeof cardSchema>;

// ---------- messages ----------

export const toolCallSchema = z.object({
  name: z.string(),
  summary: z.string(),
  status: z.enum(["running", "done", "error"]),
  input: z.string().nullable(),
  output: z.string().nullable(),
});
export type ToolCall = z.infer<typeof toolCallSchema>;

export const messageSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string(),
    kind: z.literal("text"),
    threadId: z.string(),
    author: z.enum(["user", "agent"]),
    agentId: z.string().nullable(),
    text: z.string(),
    createdAt: z.string(),
    streaming: z.boolean(),
  }),
  z.object({
    id: z.string(),
    kind: z.literal("tool"),
    threadId: z.string(),
    agentId: z.string(),
    call: toolCallSchema,
    createdAt: z.string(),
  }),
  z.object({
    id: z.string(),
    kind: z.literal("card"),
    threadId: z.string(),
    agentId: z.string(),
    cardId: z.string(),
    createdAt: z.string(),
  }),
  z.object({
    id: z.string(),
    kind: z.literal("event"),
    threadId: z.string(),
    text: z.string(),
    tone: z.enum(["muted", "good", "warn"]),
    createdAt: z.string(),
  }),
]);
export type Message = z.infer<typeof messageSchema>;

// ---------- director log ----------

export const directorActions = ["checked", "unblocked", "retried", "nudged", "escalated", "skipped"] as const;
export const directorLogEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  threadLabel: z.string(),
  action: z.enum(directorActions),
  reason: z.string(),
});
export type DirectorLogEntry = z.infer<typeof directorLogEntrySchema>;

// ---------- snapshot ----------

export const snapshotSchema = z.object({
  businesses: z.array(businessSchema),
  agents: z.array(agentSchema),
  teams: z.array(teamSchema),
  workItems: z.array(workItemSchema),
  cards: z.array(cardSchema),
  threads: z.array(messageSchema),
  directorLog: z.array(directorLogEntrySchema),
});
export type Snapshot = z.infer<typeof snapshotSchema>;