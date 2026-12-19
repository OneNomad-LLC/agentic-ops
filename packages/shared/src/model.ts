import { z } from "zod";

// ---------- bots ----------

export const agentStates = ["idle", "thinking", "working", "waiting", "blocked", "done"] as const;
export const agentStateSchema = z.enum(agentStates);
export type AgentState = (typeof agentStates)[number];

/**
 * director: the one bot above every team.
 * member: permanent. The only bots the owner and the Director talk to.
 * worker: disposable. Spawned by a member for one work item.
 */
export const agentKinds = ["director", "member", "worker"] as const;
export const agentKindSchema = z.enum(agentKinds);
export type AgentKind = (typeof agentKinds)[number];

export const agentIcons = [
  "compass",
  "sparkles",
  "code",
  "pen",
  "search",
  "wallet",
  "calendar",
  "megaphone",
  "flask",
  "gamepad",
  "shield",
  "chart",
  "message",
  "wrench",
] as const;
export const agentIconSchema = z.enum(agentIcons);
export type AgentIcon = (typeof agentIcons)[number];

export const agentSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string(),
  kind: agentKindSchema,
  /** Null only for the Director. */
  teamId: z.string().nullable(),
  /** Workers only: the member that spawned it and the item it was given. */
  spawnedByAgentId: z.string().nullable(),
  workItemId: z.string().nullable(),
  state: agentStateSchema,
  currentAction: z.string().nullable(),
  color: z.string(),
  icon: agentIconSchema,
  model: z.string(),
  createdAt: z.string(),
  /** Workers are archived when their item is done. */
  archivedAt: z.string().nullable(),
});
export type Agent = z.infer<typeof agentSchema>;

// ---------- teams ----------

/** A label over teams for tidiness. It shares nothing. */
export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
});
export type Project = z.infer<typeof projectSchema>;

export const teamStatuses = ["active", "parked", "archived"] as const;
export type TeamStatus = (typeof teamStatuses)[number];

export const teamPriorities = ["high", "normal", "low"] as const;
export type TeamPriority = (typeof teamPriorities)[number];

/** The sealed unit: a team owns its memory, credentials and budget. */
export const teamSchema = z.object({
  id: z.string(),
  name: z.string(),
  goal: z.string().nullable(),
  projectId: z.string().nullable(),
  status: z.enum(teamStatuses),
  paused: z.boolean(),
  pinned: z.boolean(),
  priority: z.enum(teamPriorities),
  memberIds: z.array(z.string()),
  workerCap: z.number(),
  /** Either limit can be null, meaning no limit. */
  budgetMonthlyUsd: z.number().nullable(),
  planShareLimitPct: z.number().nullable(),
  spentMonthUsd: z.number(),
  planShareUsedPct: z.number(),
  /** A team linked to a folder on the owner's machine pauses while it is offline. */
  localFolder: z.string().nullable(),
  localOffline: z.boolean(),
  lastActivityAt: z.string(),
  createdAt: z.string(),
});
export type Team = z.infer<typeof teamSchema>;

export const teamTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  roles: z.array(z.object({ title: z.string(), icon: agentIconSchema })),
  workerCap: z.number(),
});
export type TeamTemplate = z.infer<typeof teamTemplateSchema>;

// ---------- work ----------

export const workStatuses = ["idea", "queued", "working", "waiting", "blocked", "done"] as const;
export const workStatusSchema = z.enum(workStatuses);
export type WorkStatus = (typeof workStatuses)[number];

export const workItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  teamId: z.string(),
  assigneeAgentId: z.string().nullable(),
  addedBy: z.enum(["owner", "member", "director"]),
  status: workStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkItem = z.infer<typeof workItemSchema>;

export const routineSchema = z.object({
  id: z.string(),
  teamId: z.string(),
  memberId: z.string(),
  name: z.string(),
  schedule: z.string(),
  paused: z.boolean(),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string().nullable(),
});
export type Routine = z.infer<typeof routineSchema>;

// ---------- approvals ----------

/** What a card asks permission for. */
export const cardActions = [
  "message",
  "spend",
  "deploy",
  "delete",
  "push",
  "add_member",
  "cross_team",
  "create_team",
  "go_autonomous",
] as const;
export const cardActionSchema = z.enum(cardActions);
export type CardAction = (typeof cardActions)[number];

const cardBase = {
  id: z.string(),
  /** Null for cards the Director raises about the workspace itself. */
  teamId: z.string().nullable(),
  /** Whose thread the card shows in. */
  agentId: z.string(),
  /** The worker that raised it, when it wasn't the member. */
  raisedByAgentId: z.string().nullable(),
  title: z.string(),
  summary: z.string(),
  createdAt: z.string(),
};

export const cardSchema = z.discriminatedUnion("kind", [
  z.object({
    ...cardBase,
    kind: z.literal("approval"),
    action: cardActionSchema,
    /** Exactly what will run. The owner can edit it before approving. */
    payload: z.string(),
    risk: z.enum(["low", "medium", "high"]),
    status: z.enum(["pending", "approved", "rejected", "expired"]),
    edited: z.boolean(),
    expiresAt: z.string(),
    decidedAt: z.string().nullable(),
    note: z.string().nullable(),
  }),
  z.object({
    ...cardBase,
    kind: z.literal("draft_email"),
    action: z.literal("message"),
    from: z.string(),
    to: z.string(),
    subject: z.string(),
    body: z.string(),
    status: z.enum(["pending", "approved", "rejected", "expired"]),
    edited: z.boolean(),
    expiresAt: z.string(),
    decidedAt: z.string().nullable(),
    note: z.string().nullable(),
  }),
  z.object({
    ...cardBase,
    kind: z.literal("info"),
    icon: z.enum(["team", "member", "worker", "routine", "rule"]),
    lines: z.array(z.string()),
    status: z.literal("info"),
  }),
]);
export type Card = z.infer<typeof cardSchema>;

/** A standing "always allow", made from a card. */
export const ruleSchema = z.object({
  id: z.string(),
  teamId: z.string().nullable(),
  action: cardActionSchema,
  label: z.string(),
  uses: z.number(),
  createdAt: z.string(),
});
export type Rule = z.infer<typeof ruleSchema>;

// ---------- messages ----------

export const toolCallSchema = z.object({
  name: z.string(),
  summary: z.string(),
  status: z.enum(["running", "done", "error"]),
  input: z.string().nullable(),
  output: z.string().nullable(),
});
export type ToolCall = z.infer<typeof toolCallSchema>;

/** A thread is a member's or the Director's chat. threadId is that bot's id. */
export const messageSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string(),
    kind: z.literal("text"),
    threadId: z.string(),
    author: z.enum(["user", "agent", "director"]),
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

// ---------- what a team holds ----------

export const noteSchema = z.object({
  id: z.string(),
  teamId: z.string(),
  title: z.string(),
  body: z.string(),
  authorAgentId: z.string().nullable(),
  updatedAt: z.string(),
});
export type Note = z.infer<typeof noteSchema>;

export const fileEntrySchema = z.object({
  id: z.string(),
  teamId: z.string(),
  path: z.string(),
  sizeBytes: z.number(),
  byAgentId: z.string().nullable(),
  updatedAt: z.string(),
});
export type FileEntry = z.infer<typeof fileEntrySchema>;

export const connectionKinds = [
  "gmail",
  "calendar",
  "imap",
  "github",
  "drive",
  "slack",
  "discord",
  "vercel",
  "cloudflare",
  "digitalocean",
  "bank",
  "browser",
  "mcp",
] as const;
export type ConnectionKind = (typeof connectionKinds)[number];

/** Connected to the workspace once, then granted to teams one by one. */
export const connectionSchema = z.object({
  id: z.string(),
  kind: z.enum(connectionKinds),
  label: z.string(),
  account: z.string(),
  status: z.enum(["connected", "needs_sign_in"]),
  teamIds: z.array(z.string()),
});
export type Connection = z.infer<typeof connectionSchema>;

// ---------- records ----------

export const activityKinds = ["action", "approval", "rule", "cross_team", "team", "director", "safety"] as const;
export const activityEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  kind: z.enum(activityKinds),
  /** "You", the Director, or a bot's name. */
  actor: z.string(),
  teamId: z.string().nullable(),
  text: z.string(),
});
export type ActivityEntry = z.infer<typeof activityEntrySchema>;

export const usageRowSchema = z.object({
  /** YYYY-MM-DD */
  date: z.string(),
  teamId: z.string(),
  /** The member the use counts under. A worker's use counts under the member that spawned it. */
  memberId: z.string(),
  model: z.string(),
  payPerUseUsd: z.number(),
  planSharePct: z.number(),
});
export type UsageRow = z.infer<typeof usageRowSchema>;

// ---------- director ----------

export const directorActions = ["checked", "unblocked", "retried", "nudged", "escalated", "skipped"] as const;
export const directorLogEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  threadLabel: z.string(),
  action: z.enum(directorActions),
  reason: z.string(),
});
export type DirectorLogEntry = z.infer<typeof directorLogEntrySchema>;

/**
 * off: never wakes on its own.
 * learning: asks before it acts and remembers each answer.
 * autonomous: may do anything that is not an approval card.
 */
export const directorModes = ["off", "learning", "autonomous"] as const;
export type DirectorMode = (typeof directorModes)[number];

export const effortLevels = ["low", "medium", "high", "xhigh"] as const;
export type EffortLevel = (typeof effortLevels)[number];

export const directorScopes = ["all", "pinned", "custom"] as const;
export type DirectorScope = (typeof directorScopes)[number];

export const limitGuards = ["off", "auto", "80", "90"] as const;
export type LimitGuard = (typeof limitGuards)[number];

export const DEFAULT_PING_MESSAGE =
  "Review the stopped teams in your focus, pick what matters most, and unblock the obvious ones.";

export const directorModelSchema = z.object({
  model: z.string(),
  effort: z.enum(effortLevels),
});
export type DirectorModel = z.infer<typeof directorModelSchema>;

export const directorSettingsSchema = z.object({
  mode: z.enum(directorModes),
  wakeEveryMin: z.number(),
  /** Fallback chain: the Director moves down it when a model or plan hits a limit. */
  models: z.array(directorModelSchema),
  scope: z.enum(directorScopes),
  /** Only read when scope is "custom". */
  scopeProjectIds: z.array(z.string()),
  offerOpenThread: z.boolean(),
  role: z.string(),
  pingMessage: z.string(),
  autoCompact: z.boolean(),
  autoCompactPct: z.number(),
  limitGuard: z.enum(limitGuards),
});
export type DirectorSettings = z.infer<typeof directorSettingsSchema>;

export const directorLearningSchema = z.object({
  id: z.string(),
  text: z.string(),
  source: z.string(),
  createdAt: z.string(),
});
export type DirectorLearning = z.infer<typeof directorLearningSchema>;

export const directorStatusSchema = z.object({
  nextPingAt: z.string().nullable(),
  lastPingAt: z.string().nullable(),
  lastPingSummary: z.string().nullable(),
  tokenUsageWeekPct: z.number(),
});
export type DirectorStatus = z.infer<typeof directorStatusSchema>;

export const directorStateSchema = z.object({
  settings: directorSettingsSchema,
  status: directorStatusSchema,
  learnings: z.array(directorLearningSchema),
});
export type DirectorState = z.infer<typeof directorStateSchema>;

// ---------- workspace ----------

/** The one thing every team reads. */
export const profileSchema = z.object({
  name: z.string(),
  timeZone: z.string(),
  writingStyle: z.string(),
  standingRules: z.string(),
});
export type Profile = z.infer<typeof profileSchema>;

export const workspaceSchema = z.object({
  /** Stop everything: no team or worker runs while true. */
  stopped: z.boolean(),
  workerCapGlobal: z.number(),
  budgetMonthlyUsd: z.number().nullable(),
  planShareLimitPct: z.number().nullable(),
  parkAfterIdleDays: z.number(),
  cardExpiryDays: z.number(),
  profile: profileSchema,
});
export type Workspace = z.infer<typeof workspaceSchema>;

// ---------- snapshot ----------

export const snapshotSchema = z.object({
  workspace: workspaceSchema,
  director: directorStateSchema,
  projects: z.array(projectSchema),
  teams: z.array(teamSchema),
  agents: z.array(agentSchema),
  templates: z.array(teamTemplateSchema),
  workItems: z.array(workItemSchema),
  routines: z.array(routineSchema),
  cards: z.array(cardSchema),
  rules: z.array(ruleSchema),
  threads: z.array(messageSchema),
  notes: z.array(noteSchema),
  files: z.array(fileEntrySchema),
  connections: z.array(connectionSchema),
  activity: z.array(activityEntrySchema),
  usage: z.array(usageRowSchema),
  directorLog: z.array(directorLogEntrySchema),
});
export type Snapshot = z.infer<typeof snapshotSchema>;
