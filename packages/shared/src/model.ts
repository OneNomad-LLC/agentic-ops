import { z } from "zod";
import { fileViews } from "./files";
import { aiAccountSchema, aiLoginSchema, aiProviderSchema, effortLevels, effortsSchema, planStatusSchema } from "./ai";

// ---------- bots ----------

export const botStates = ["idle", "thinking", "working", "waiting", "blocked", "done"] as const;
export const botStateSchema = z.enum(botStates);
export type BotState = (typeof botStates)[number];

/**
 * director: the one bot over everything. The owner names it.
 * agent: permanent and named, with its own memory, accounts and routines.
 * chat: a conversation doing a piece of work, in a project or in none.
 * subchat: disposable, started by a chat for one part of its work.
 */
export const botKinds = ["director", "agent", "chat", "subchat"] as const;
export const botKindSchema = z.enum(botKinds);
export type BotKind = (typeof botKinds)[number];

/** A Lucide icon name in kebab case, such as "wallet" or "flask-conical". */
export const botIconSchema = z.string();
export type BotIcon = string;

export const priorities = ["high", "normal", "low"] as const;
export type Priority = (typeof priorities)[number];

/** Limits are optional: null means no limit. */
const budgetFields = {
  budgetMonthlyUsd: z.number().nullable(),
  planShareLimitPct: z.number().nullable(),
  spentMonthUsd: z.number(),
  planShareUsedPct: z.number(),
};

/** What a chat, an agent or a sub-chat keeps working towards. Its work is checked each time it stops, until this is met. */
export const goalSchema = z.object({
  objective: z.string(),
  /** waiting: it needs the owner, and goes on with their next message. stopped: by the owner. */
  status: z.enum(["active", "waiting", "stopped", "done"]),
  /** What the last check found. */
  reason: z.string().nullable(),
  /** How often it was sent back to work. */
  rounds: z.number(),
  /** How many of the last rounds brought it no closer. */
  stalls: z.number(),
  since: z.string(),
});
export type Goal = z.infer<typeof goalSchema>;

export const botSchema = z.object({
  id: z.string(),
  kind: botKindSchema,
  /** Chats only: an agent of its project, with a name, a role and instructions. It shares all that the project's chats share. */
  projectAgent: z.boolean().optional(),
  /** An agent's name, or a chat's title. */
  name: z.string(),
  /** An agent's role, such as "Personal assistant". A chat's one-line goal. */
  title: z.string(),
  /** Chats and sub-chats only. Null for a chat in no project. */
  projectId: z.string().nullable(),
  /** Sub-chats only: the chat that started it. */
  parentId: z.string().nullable(),
  workItemId: z.string().nullable(),
  state: botStateSchema,
  currentAction: z.string().nullable(),
  color: z.string(),
  icon: botIconSchema,
  model: z.string(),
  /** How hard the model thinks. Null leaves it to the model. */
  effort: z.enum(effortLevels).nullish(),
  /** Agents, project agents, leads and the Director: standing instructions. */
  instructions: z.string(),
  pinned: z.boolean(),
  paused: z.boolean(),
  /** Agents only. Projects carry their own. */
  priority: z.enum(priorities),
  ...budgetFields,
  lastActivityAt: z.string(),
  createdAt: z.string(),
  goal: goalSchema.nullish(),
  /** Done sub-chats and archived chats or agents. */
  archivedAt: z.string().nullable(),
});
export type Bot = z.infer<typeof botSchema>;

export const agentTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string(),
  icon: botIconSchema,
  instructions: z.string(),
  model: z.string(),
  effort: z.enum(effortLevels).nullish(),
});
export type AgentTemplate = z.infer<typeof agentTemplateSchema>;

// ---------- projects ----------

export const projectStatuses = ["active", "parked", "archived"] as const;
export type ProjectStatus = (typeof projectStatuses)[number];

/** Only names are kept here. The values never leave the server, which sends one only to the site it is for. */
export const secretSchema = z.object({
  id: z.string(),
  /** The site it is for, such as api.contentful.com. */
  service: z.string(),
  label: z.string(),
  addedAt: z.string(),
});
export type Secret = z.infer<typeof secretSchema>;

/** One piece of work and the context for it. */
export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  /** The chat that runs the project. It is the only one in it that the Director, other projects and permanent agents speak to. */
  leadId: z.string().nullish(),
  brief: z.string(),
  /** A git remote or a path, when the project is code. */
  repo: z.string().nullable(),
  /** A project linked to a folder on the owner's machine works there, and pauses while it is offline. */
  localFolder: z.string().nullable(),
  localMachine: z.object({ id: z.string(), name: z.string() }).nullable(),
  localOffline: z.boolean(),
  /** Whether its bots may also run commands on that machine itself, outside their own computer. */
  localDirect: z.boolean().optional(),
  status: z.enum(projectStatuses),
  paused: z.boolean(),
  pinned: z.boolean(),
  priority: z.enum(priorities),
  secrets: z.array(secretSchema),
  ...budgetFields,
  lastActivityAt: z.string(),
  createdAt: z.string(),
});
export type Project = z.infer<typeof projectSchema>;

/** One of the owner's computers, connected through the desktop app. */
export const machineSchema = z.object({
  id: z.string(),
  /** The owner's name for it, or else the computer's own. */
  name: z.string(),
  /** Whether the owner named it. */
  named: z.boolean(),
  /** Such as "macOS". Older apps do not say. */
  system: z.string().nullable(),
  online: z.boolean(),
  seenAt: z.string().nullable(),
});
export type Machine = z.infer<typeof machineSchema>;

/** A folder on the owner's machine that a permanent agent may use, as well as its own computer on the server. */
export const agentFolderSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  /** What the agent calls it: the last part of the path. No two of its folders share one. */
  name: z.string(),
  path: z.string(),
  readOnly: z.boolean(),
  machine: z.object({ id: z.string(), name: z.string() }),
  offline: z.boolean(),
});
export type AgentFolder = z.infer<typeof agentFolderSchema>;

// ---------- work ----------

export const workStatuses = ["idea", "queued", "working", "waiting", "blocked", "done"] as const;
export const workStatusSchema = z.enum(workStatuses);
export type WorkStatus = (typeof workStatuses)[number];

/** Belongs to a project, or to an agent when projectId is null. */
export const workItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  projectId: z.string().nullable(),
  /** The chat, sub-chat or agent on it. */
  assigneeId: z.string().nullable(),
  addedBy: z.enum(["owner", "chat", "agent", "director"]),
  status: workStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkItem = z.infer<typeof workItemSchema>;

/** Run by an agent, or in a project, where each run starts a new chat. */
export const routineSchema = z.object({
  id: z.string(),
  projectId: z.string().nullable(),
  agentId: z.string().nullable(),
  name: z.string(),
  schedule: z.string(),
  paused: z.boolean(),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string().nullable(),
});
export type Routine = z.infer<typeof routineSchema>;

// ---------- approvals ----------

/** What a card asks permission for. */
export const cardActions = ["message", "spend", "deploy", "delete", "push", "create_agent", "crossing", "access", "change"] as const;
export const cardActionSchema = z.enum(cardActions);
export type CardAction = (typeof cardActions)[number];

const cardBase = {
  id: z.string(),
  projectId: z.string().nullable(),
  /** Whose conversation the card shows in: a chat, an agent or the Director. */
  botId: z.string(),
  /** The sub-chat that raised it, when it wasn't the bot itself. */
  raisedById: z.string().nullable(),
  title: z.string(),
  summary: z.string(),
  createdAt: z.string(),
};

const decision = {
  status: z.enum(["pending", "approved", "rejected", "expired"]),
  edited: z.boolean(),
  expiresAt: z.string(),
  decidedAt: z.string().nullable(),
  note: z.string().nullable(),
};

export const cardSchema = z.discriminatedUnion("kind", [
  z.object({
    ...cardBase,
    kind: z.literal("approval"),
    action: cardActionSchema,
    /** Exactly what will run. The owner can edit it before approving. */
    payload: z.string(),
    risk: z.enum(["low", "medium", "high"]),
    ...decision,
  }),
  z.object({
    ...cardBase,
    kind: z.literal("draft_email"),
    action: z.literal("message"),
    from: z.string(),
    to: z.string(),
    subject: z.string(),
    body: z.string(),
    ...decision,
  }),
  z.object({
    ...cardBase,
    kind: z.literal("info"),
    icon: z.enum(["project", "agent", "chat", "routine", "rule"]),
    lines: z.array(z.string()),
    status: z.literal("info"),
  }),
]);
export type Card = z.infer<typeof cardSchema>;

/** A standing "always allow", made from a card and scoped to where it came from. */
export const ruleSchema = z.object({
  id: z.string(),
  projectId: z.string().nullable(),
  /** The agent it covers, for an agent's card. */
  agentId: z.string().nullable(),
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

export const fileChangeSchema = z.object({ path: z.string(), how: z.enum(["added", "changed", "deleted"]) });
export type FileChange = z.infer<typeof fileChangeSchema>;

/** A file that came with a message. The server keeps a copy with the conversation. */
export const attachedFileSchema = z.object({
  id: z.string(),
  name: z.string(),
  sizeBytes: z.number(),
  view: z.enum(fileViews),
  /** Where it is in the bot's folder. Null for the Director, who has none. */
  path: z.string().nullable(),
});
export type AttachedFile = z.infer<typeof attachedFileSchema>;

/** threadId is the id of the bot whose conversation it is. */
export const messageSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string(),
    kind: z.literal("text"),
    threadId: z.string(),
    author: z.enum(["user", "bot", "director"]),
    botId: z.string().nullable(),
    text: z.string(),
    createdAt: z.string(),
    streaming: z.boolean(),
    files: z.array(attachedFileSchema).optional(),
    /** What wrote it, by the program that ran it, not by what was chosen. */
    model: z.string().optional(),
  }),
  z.object({
    id: z.string(),
    kind: z.literal("tool"),
    threadId: z.string(),
    botId: z.string(),
    call: toolCallSchema,
    createdAt: z.string(),
  }),
  z.object({
    id: z.string(),
    kind: z.literal("card"),
    threadId: z.string(),
    botId: z.string(),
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
    /** The files a turn changed, which the owner can put back. */
    changes: z.object({ files: z.array(fileChangeSchema), undone: z.boolean() }).optional(),
  }),
  /** A copy of a file as it was when the bot showed it. The server keeps it for as long as the conversation. */
  z.object({
    id: z.string(),
    kind: z.literal("file"),
    threadId: z.string(),
    botId: z.string(),
    /** Where it was, from the bot's folder. */
    path: z.string(),
    sizeBytes: z.number(),
    view: z.enum(fileViews),
    /** The start of what is text. */
    preview: z.string().optional(),
    createdAt: z.string(),
  }),
]);
export type Message = z.infer<typeof messageSchema>;

// ---------- notes, memory and files ----------

/**
 * A project's notes (projectId set) or a bot's memory (botId set: an agent or
 * the Director). Exactly one of the two is set.
 */
export const noteSchema = z.object({
  id: z.string(),
  projectId: z.string().nullable(),
  botId: z.string().nullable(),
  title: z.string(),
  body: z.string(),
  authorId: z.string().nullable(),
  updatedAt: z.string(),
});
export type Note = z.infer<typeof noteSchema>;

/** In a project's folder, an agent's folder, or the shared personal folder when both are null. */
export const fileEntrySchema = z.object({
  id: z.string(),
  projectId: z.string().nullable(),
  botId: z.string().nullable(),
  path: z.string(),
  sizeBytes: z.number(),
  byId: z.string().nullable(),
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
  "porkbun",
  "resend",
  "basecamp",
  "bank",
  "browser",
  "mcp",
] as const;
export type ConnectionKind = (typeof connectionKinds)[number];

/** Name and one-line description of each kind of connection, for listing ones not yet added. */
export const CONNECTION_KINDS: Record<ConnectionKind, { label: string; description: string }> = {
  gmail: { label: "Gmail", description: "Read, draft and send email" },
  calendar: { label: "Calendar", description: "Google Calendar or any iCal address" },
  imap: { label: "Other mailbox", description: "Any IMAP account" },
  github: { label: "GitHub", description: "Repositories, issues and pull requests" },
  drive: { label: "Google Drive", description: "Docs, sheets and files" },
  slack: { label: "Slack", description: "Read and post in channels" },
  discord: { label: "Discord", description: "Read and post in servers" },
  vercel: { label: "Vercel", description: "Deploys and previews" },
  cloudflare: { label: "Cloudflare", description: "DNS, workers and pages" },
  digitalocean: { label: "DigitalOcean", description: "Droplets and apps" },
  porkbun: { label: "Porkbun", description: "Domains and DNS" },
  resend: { label: "Resend", description: "Send email from your domains" },
  basecamp: { label: "Nomad Basecamp", description: "Your own Basecamp" },
  bank: { label: "Bank accounts", description: "Balances and transactions, read only" },
  browser: { label: "Web browsing and search", description: "Search and browse any site" },
  mcp: { label: "Tool server", description: "Your own MCP server" },
};


/** Connected to the workspace once, then granted to projects and agents one by one. */
export const connectionSchema = z.object({
  id: z.string(),
  kind: z.enum(connectionKinds),
  label: z.string(),
  account: z.string(),
  status: z.enum(["connected", "needs_sign_in"]),
  /** Whether the owner signed in to it, in place of giving a token. */
  login: z.boolean().optional(),
  /** Where the owner chooses what it covers, for a service that keeps that apart from signing in. */
  page: z.string().optional(),
  /** Off means nothing uses it. Grants are kept for when it is switched back on. */
  enabled: z.boolean(),
  /** Project ids and agent ids. Chats with no project use every enabled connection. */
  grantedTo: z.array(z.string()),
});
export type Connection = z.infer<typeof connectionSchema>;

// ---------- records ----------

export const activityKinds = ["action", "approval", "rule", "crossing", "project", "agent", "director", "safety"] as const;
export const activityEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  kind: z.enum(activityKinds),
  /** "You", the Director's name, or a bot's name. */
  actor: z.string(),
  projectId: z.string().nullable(),
  botId: z.string().nullable(),
  text: z.string(),
});
export type ActivityEntry = z.infer<typeof activityEntrySchema>;

export const usageRowSchema = z.object({
  /** YYYY-MM-DD */
  date: z.string(),
  projectId: z.string().nullable(),
  /** The chat or agent the use counts under. A sub-chat's use counts under its chat. */
  botId: z.string(),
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
  /** What it looked at: a chat, an agent or a project. */
  subject: z.string(),
  action: z.enum(directorActions),
  reason: z.string(),
});
export type DirectorLogEntry = z.infer<typeof directorLogEntrySchema>;

export const directorScopes = ["all", "pinned", "custom"] as const;
export type DirectorScope = (typeof directorScopes)[number];

export const limitGuards = ["off", "auto", "80", "90"] as const;
export type LimitGuard = (typeof limitGuards)[number];

export const DEFAULT_PING_MESSAGE =
  "Look over the projects and agents that have stopped. Choose the few most worth moving and clear whatever is holding them up.";

export const directorModelSchema = z.object({
  model: z.string(),
  effort: z.enum(effortLevels),
});
export type DirectorModel = z.infer<typeof directorModelSchema>;

/** Name, icon, colour and instructions live on the Director's bot. */
export const directorSettingsSchema = z.object({
  /** Off: never wakes on its own. On: may do anything that is not an approval card. */
  enabled: z.boolean(),
  wakeEveryMin: z.number(),
  /** Fallback chain: the Director moves down it when a model or plan hits a limit. */
  models: z.array(directorModelSchema),
  scope: z.enum(directorScopes),
  /** Only read when scope is "custom". */
  scopeProjectIds: z.array(z.string()),
  pingMessage: z.string(),
  autoCompact: z.boolean(),
  autoCompactPct: z.number(),
  limitGuard: z.enum(limitGuards),
});
export type DirectorSettings = z.infer<typeof directorSettingsSchema>;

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
});
export type DirectorState = z.infer<typeof directorStateSchema>;

// ---------- workspace ----------

/** The one thing every chat and agent reads. */
export const profileSchema = z.object({
  name: z.string(),
  timeZone: z.string(),
  writingStyle: z.string(),
  standingRules: z.string(),
});
export type Profile = z.infer<typeof profileSchema>;

/** What is also sent to the owner by email, and from which connected mailbox. */
export const notifySchema = z.object({
  /** A connection of kind gmail or imap. Null sends nothing. */
  accountId: z.string().nullable(),
  /** Null sends to the mailbox's own address. */
  to: z.string().nullable(),
  cards: z.boolean(),
  brief: z.boolean(),
  /** When the daily brief is written, by the owner's clock, as HH:MM. */
  briefAt: z.string(),
});
export type Notify = z.infer<typeof notifySchema>;

export const workspaceSchema = z.object({
  /** Stop everything: nothing runs while true. */
  stopped: z.boolean(),
  subchatCapPerChat: z.number(),
  runningCapGlobal: z.number(),
  budgetMonthlyUsd: z.number().nullable(),
  planShareLimitPct: z.number().nullable(),
  parkAfterIdleDays: z.number(),
  cardExpiryDays: z.number(),
  notify: notifySchema,
  profile: profileSchema,
  /** Whether the work of sub-chats, and of chats the Director starts, is checked before it counts as done. */
  checkWork: z.boolean(),
  /** Whether notes are brought up to date with the day's conversations once a day. */
  tidyNotes: z.boolean(),
  /** Subscriptions where work moves to the next account when one reaches its limit. */
  switchAccounts: z.array(aiLoginSchema),
  /** Whether the server installs a new version by itself. */
  autoUpdate: z.boolean(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

// ---------- snapshot ----------

/** Names of the two records in `earlier`, next to the ids of conversations. */
export const ACTIVITY = "activity";
export const DIRECTOR_LOG = "director-log";

export const snapshotSchema = z.object({
  workspace: workspaceSchema,
  director: directorStateSchema,
  projects: z.array(projectSchema),
  bots: z.array(botSchema),
  machines: z.array(machineSchema),
  agentFolders: z.array(agentFolderSchema),
  templates: z.array(agentTemplateSchema),
  workItems: z.array(workItemSchema),
  routines: z.array(routineSchema),
  cards: z.array(cardSchema),
  rules: z.array(ruleSchema),
  /** The latest messages of every conversation. */
  threads: z.array(messageSchema),
  /** How many older entries the server holds that are not in here, by conversation or by the name of a record. */
  earlier: z.record(z.string(), z.number()),
  notes: z.array(noteSchema),
  files: z.array(fileEntrySchema),
  connections: z.array(connectionSchema),
  activity: z.array(activityEntrySchema),
  usage: z.array(usageRowSchema),
  /** On the Claude plan: the newest of each family first, then older ones. */
  claudeModels: z.array(z.string()),
  /** How hard each of them can be told to think, by Claude Code's own list. */
  claudeEfforts: effortsSchema.optional(),
  aiProviders: z.array(aiProviderSchema),
  aiAccounts: z.array(aiAccountSchema),
  /** Over all the Claude accounts in use. Null until it has been read, or when no Claude plan is signed in. */
  plan: planStatusSchema.nullable(),
  directorLog: z.array(directorLogEntrySchema),
});
export type Snapshot = z.infer<typeof snapshotSchema>;
