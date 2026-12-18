import type {
  Agent,
  Business,
  Card,
  DirectorLogEntry,
  DirectorState,
  Message,
  Snapshot,
  Team,
  WorkItem,
} from "@agentic-ops/shared";
import { DEFAULT_PING_MESSAGE } from "@agentic-ops/shared";

export const PALETTE = [
  "#6366f1",
  "#8b5cf6",
  "#ec4899",
  "#f43f5e",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#0ea5e9",
  "#a855f7",
];

export const AVATAR_SHAPES = ["circle", "squircle", "hex"] as const;

const t0 = Date.now();
const MIN = 60_000;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(t0 - ms).toISOString();

const text = (
  id: string,
  threadId: string,
  author: "user" | "agent",
  agentId: string | null,
  body: string,
  minsAgo: number,
): Message => ({
  id,
  kind: "text",
  threadId,
  author,
  agentId,
  text: body,
  createdAt: ago(minsAgo * MIN),
  streaming: false,
});

const tool = (
  id: string,
  threadId: string,
  agentId: string,
  name: string,
  summary: string,
  output: string,
  minsAgo: number,
): Message => ({
  id,
  kind: "tool",
  threadId,
  agentId,
  createdAt: ago(minsAgo * MIN),
  call: { name, summary, status: "done", input: null, output },
});

const cardMsg = (id: string, threadId: string, agentId: string, cardId: string, minsAgo: number): Message => ({
  id,
  kind: "card",
  threadId,
  agentId,
  cardId,
  createdAt: ago(minsAgo * MIN),
});

const event = (id: string, threadId: string, body: string, minsAgo: number, tone: "muted" | "good" | "warn" = "muted"): Message => ({
  id,
  kind: "event",
  threadId,
  text: body,
  tone,
  createdAt: ago(minsAgo * MIN),
});

const businesses: Business[] = [
  { id: "biz_acme", name: "Acme Inc", color: "#7c6ff2" },
  { id: "biz_grv", name: "Golden Road Vineyards", color: "#d97706" },
  { id: "biz_personal", name: "Personal", color: "#64748b" },
];

const agents: Agent[] = [
  {
    id: "a_kenji",
    name: "Kenji",
    title: "Chief of Staff",
    kind: "director",
    businessId: null,
    teamId: null,
    state: "idle",
    currentAction: null,
    color: "#6366f1",
    shape: "circle",
    model: "claude-sonnet-5-5",
    tools: ["Notes", "Calendar", "Email"],
    budgetDailyUsd: 10,
    pinned: true,
    hidden: false,
    createdAt: ago(30 * 24 * HOUR),
  },
  {
    id: "a_jenny",
    name: "Jenny",
    title: "Executive Assistant",
    kind: "assistant",
    businessId: "biz_personal",
    teamId: null,
    state: "waiting",
    currentAction: "Holding a draft for you",
    color: "#ec4899",
    shape: "squircle",
    model: "claude-haiku-5-5",
    tools: ["Email", "Calendar"],
    budgetDailyUsd: 3,
    pinned: true,
    hidden: false,
    createdAt: ago(28 * 24 * HOUR),
  },
  {
    id: "a_marcus",
    name: "Marcus",
    title: "Research",
    kind: "assistant",
    businessId: "biz_personal",
    teamId: null,
    state: "idle",
    currentAction: null,
    color: "#14b8a6",
    shape: "hex",
    model: "claude-haiku-5-5",
    tools: ["Search", "Notes"],
    budgetDailyUsd: 2,
    pinned: false,
    hidden: false,
    createdAt: ago(21 * 24 * HOUR),
  },
  {
    id: "a_priya",
    name: "Priya",
    title: "Engineer",
    kind: "worker",
    businessId: "biz_acme",
    teamId: "team_acme",
    state: "idle",
    currentAction: null,
    color: "#f97316",
    shape: "squircle",
    model: "claude-sonnet-5-5",
    tools: ["GitHub", "Shell", "Files"],
    budgetDailyUsd: 5,
    pinned: false,
    hidden: false,
    createdAt: ago(9 * 24 * HOUR),
  },
  {
    id: "a_sofia",
    name: "Sofia",
    title: "Designer",
    kind: "worker",
    businessId: "biz_acme",
    teamId: "team_acme",
    state: "working",
    currentAction: "Redrawing the pricing table",
    color: "#a855f7",
    shape: "circle",
    model: "claude-sonnet-5-5",
    tools: ["Figma", "Files"],
    budgetDailyUsd: 4,
    pinned: false,
    hidden: false,
    createdAt: ago(9 * 24 * HOUR),
  },
  {
    id: "a_omar",
    name: "Omar",
    title: "QA",
    kind: "worker",
    businessId: "biz_acme",
    teamId: "team_acme",
    state: "blocked",
    currentAction: "Waiting on a deploy retry",
    color: "#f43f5e",
    shape: "hex",
    model: "claude-sonnet-5-5",
    tools: ["GitHub", "Shell", "Browser"],
    budgetDailyUsd: 4,
    pinned: false,
    hidden: false,
    createdAt: ago(9 * 24 * HOUR),
  },
  {
    id: "a_diego",
    name: "Diego",
    title: "Marketing",
    kind: "worker",
    businessId: "biz_grv",
    teamId: "team_grv",
    state: "idle",
    currentAction: null,
    color: "#eab308",
    shape: "circle",
    model: "claude-haiku-5-5",
    tools: ["Email", "Browser", "Files"],
    budgetDailyUsd: 3,
    pinned: false,
    hidden: false,
    createdAt: ago(14 * 24 * HOUR),
  },
];

const teams: Team[] = [
  {
    id: "team_acme",
    businessId: "biz_acme",
    directorAgentId: "a_kenji",
    name: "Acme Launch",
    goal: "Ship the Acme checkout rebuild",
    memberAgentIds: ["a_priya", "a_sofia", "a_omar"],
    budgetSliceUsd: 13,
    createdAt: ago(9 * 24 * HOUR),
  },
  {
    id: "team_grv",
    businessId: "biz_grv",
    directorAgentId: "a_kenji",
    name: "GRV Marketing",
    goal: "Run the Q3 harvest campaign",
    memberAgentIds: ["a_diego"],
    budgetSliceUsd: 3,
    createdAt: ago(14 * 24 * HOUR),
  },
];

const workItems: WorkItem[] = [
  {
    id: "w1",
    title: "Fix checkout crash",
    businessId: "biz_acme",
    teamId: "team_acme",
    assigneeAgentId: "a_omar",
    status: "blocked",
    createdAt: ago(2 * 24 * HOUR),
    updatedAt: ago(3 * HOUR),
  },
  {
    id: "w2",
    title: "Draft follow-up to Acme",
    businessId: "biz_acme",
    teamId: null,
    assigneeAgentId: "a_jenny",
    status: "waiting",
    createdAt: ago(1 * 24 * HOUR),
    updatedAt: ago(5 * HOUR),
  },
  {
    id: "w3",
    title: "Rewrite the pricing one-pager",
    businessId: "biz_acme",
    teamId: "team_acme",
    assigneeAgentId: "a_sofia",
    status: "working",
    createdAt: ago(2 * 24 * HOUR),
    updatedAt: ago(40 * MIN),
  },
  {
    id: "w4",
    title: "Prep the security review",
    businessId: "biz_acme",
    teamId: "team_acme",
    assigneeAgentId: "a_priya",
    status: "queued",
    createdAt: ago(1 * 24 * HOUR),
    updatedAt: ago(6 * HOUR),
  },
  {
    id: "w5",
    title: "Q3 harvest report",
    businessId: "biz_grv",
    teamId: "team_grv",
    assigneeAgentId: "a_diego",
    status: "idea",
    createdAt: ago(3 * 24 * HOUR),
    updatedAt: ago(3 * 24 * HOUR),
  },
  {
    id: "w6",
    title: "Competitor deck comparison",
    businessId: "biz_grv",
    teamId: "team_grv",
    assigneeAgentId: "a_diego",
    status: "done",
    createdAt: ago(6 * 24 * HOUR),
    updatedAt: ago(26 * HOUR),
  },
  {
    id: "w7",
    title: "Book next week's interviews",
    businessId: "biz_personal",
    teamId: null,
    assigneeAgentId: "a_jenny",
    status: "working",
    createdAt: ago(8 * HOUR),
    updatedAt: ago(2 * HOUR),
  },
];

const cards: Card[] = [
  {
    id: "c1",
    kind: "approval",
    agentId: "a_omar",
    businessId: "biz_acme",
    title: "Retry the staging deploy",
    summary: "The checkout crash fix is ready, but the deploy failed on a rate limit.",
    action: "deploy: acme-web -> staging",
    detail: "Retry the deploy to staging. The last attempt failed at 2:32 PM ET on a GitHub rate limit.",
    risk: "medium",
    status: "pending",
    decidedAt: null,
    note: null,
  },
  {
    id: "c2",
    kind: "draft_email",
    agentId: "a_jenny",
    businessId: "biz_acme",
    title: "Follow-up email to Acme",
    summary: "Drafted from your thread with Chad.",
    from: "matt@onenomad.dev",
    to: "chad@acme.com",
    subject: "Design review moved to 2 PM",
    body: "Hi Chad,\n\nQuick note that Friday's design review moved to 2 PM. The pricing one-pager will be there, and Sofia is bringing the revised checkout flow.\n\nSee you Friday,\nMatt",
    status: "pending",
    decidedAt: null,
  },
];

const threads: Message[] = [
  // Director thread
  text("m_d1", "a_kenji", "user", null, "How's the Acme launch looking?", 26 * HOUR / MIN),
  text(
    "m_d2",
    "a_kenji",
    "agent",
    "a_kenji",
    "On track. Sofia is on the pricing one-pager, Priya preps the security review, and Omar is stuck on a deploy retry, so I've got a card for you. Nothing else needs a decision right now.",
    26 * HOUR / MIN - 2,
  ),

  // Omar thread
  text("m_o1", "a_omar", "user", null, "Can you re-run the checkout crash repro?", 5 * HOUR),
  tool("m_o2", "a_omar", "a_omar", "shell", "Running the repro suite", "5 steps, 3 reproduce; step 4 fails on the stale deploy", 4.8 * HOUR),
  text(
    "m_o3",
    "a_omar",
    "agent",
    "a_omar",
    "Repro'd it. Step 4 fails because the staging deploy is stale. I've asked to retry it.",
    4.7 * HOUR,
  ),
  cardMsg("m_o4", "a_omar", "a_omar", "c1", 4.6 * HOUR),

  // Jenny thread
  text("m_j1", "a_jenny", "user", null, "Draft the Acme follow-up for Chad.", 6 * HOUR),
  tool("m_j2", "a_jenny", "a_jenny", "gmail_search", "Searching sent mail for the thread with Chad", "3 matching threads", 5.9 * HOUR),
  text("m_j3", "a_jenny", "agent", "a_jenny", "Draft is ready for your look. I kept it short and linked the pricing doc.", 5.8 * HOUR),
  cardMsg("m_j4", "a_jenny", "a_jenny", "c2", 5.7 * HOUR),

  // Sofia thread
  text(
    "m_s1",
    "a_sofia",
    "agent",
    "a_sofia",
    "Redrawing the pricing table now. The three-tier layout reads better on mobile. Want a preview when it's done?",
    50 * MIN,
  ),

  // Priya thread
  text("m_p1", "a_priya", "user", null, "Start on the security review prep.", 7 * HOUR),
  text(
    "m_p2",
    "a_priya",
    "agent",
    "a_priya",
    "Queued. I'll pull the last audit's findings first and flag anything that changed since.",
    6.9 * HOUR,
  ),

  // Diego thread
  text(
    "m_g1",
    "a_diego",
    "agent",
    "a_diego",
    "The competitor comparison is filed in the shared drive. The Q3 harvest report is still an idea, so say the word and I'll start.",
    27 * HOUR,
  ),

  // Marcus thread
  text("m_r1", "a_marcus", "user", null, "Find me the 2024 pricing study.", 30 * HOUR),
  tool("m_r2", "a_marcus", "a_marcus", "search_notes", "Searching your research notebook", "1 result", 29.9 * HOUR),
  text("m_r3", "a_marcus", "agent", "a_marcus", "Found it: 'Pricing & Packaging 2024', in your research notebook.", 29.8 * HOUR),
];

const directorLog: DirectorLogEntry[] = [
  {
    id: "dl2",
    at: ago(95 * MIN),
    threadLabel: "Jenny — Acme follow-up",
    action: "escalated",
    reason: "The draft has been waiting on you since yesterday.",
  },
  {
    id: "dl1",
    at: ago(96 * MIN),
    threadLabel: "Omar — checkout crash",
    action: "checked",
    reason: "Blocked on a deploy retry. The card is already with you.",
  },
];

const LEARNING_TEXTS: [string, string][] = [
  ["Retry a failed staging deploy once before asking. Never retry production.", "Omar, checkout crash"],
  ["Client emails always wait for me, however small the change.", "Jenny, Acme follow-up"],
  ["Ideas older than two days get queued, not left sitting.", "Diego, Q3 harvest report"],
  ["Don't nudge a bot that reported progress in the last hour.", "Priya, security review prep"],
  ["Anything that spends more than $20 needs my approval first.", "Acme Launch"],
  ["Golden Road copy says guests or customers.", "Diego, tasting room page"],
  ["Calendar holds are fine to place. Sending invites is not.", "Jenny, interview scheduling"],
  ["If two bots are blocked on the same thing, tell me once.", "Acme Launch"],
];

const director: DirectorState = {
  settings: {
    mode: "learning",
    wakeEveryMin: 15,
    models: [
      { model: "claude-opus-5-5", effort: "xhigh" },
      { model: "claude-sonnet-5-5", effort: "high" },
      { model: "gpt-5.2", effort: "high" },
    ],
    scope: "pinned",
    scopeBusinessIds: [],
    offerOpenThread: true,
    role: [
      "You are the Director.",
      "You keep the rest of the roster moving on work the user already asked for.",
      "",
      "On each ping you get the stopped threads in your focus. Pick the ones that matter most, read them, and either unblock the bot, retry what failed, or leave it for the user with a reason.",
      "",
      "Never approve something on the user's behalf. If a thread is waiting on a card, escalate it and move on.",
    ].join("\n"),
    pingMessage: DEFAULT_PING_MESSAGE,
    autoCompact: true,
    autoCompactPct: 70,
    limitGuard: "off",
  },
  status: {
    nextPingAt: null,
    lastPingAt: ago(95 * MIN),
    lastPingSummary: "Woke to pick from 4 threads",
    tokenUsageWeekPct: 12,
  },
  learnings: LEARNING_TEXTS.map(([text, source], index) => ({
    id: `l${index + 1}`,
    text,
    source,
    createdAt: ago((index + 2) * 9 * HOUR),
  })),
};

export function seedSnapshot(): Snapshot {
  return {
    director: {
      settings: { ...director.settings, models: director.settings.models.map((m) => ({ ...m })) },
      status: { ...director.status },
      learnings: director.learnings.map((l) => ({ ...l })),
    },
    businesses: businesses.map((b) => ({ ...b })),
    agents: agents.map((a) => ({ ...a, tools: [...a.tools] })),
    teams: teams.map((t) => ({ ...t, memberAgentIds: [...t.memberAgentIds] })),
    workItems: workItems.map((w) => ({ ...w })),
    cards: cards.map((c) => ({ ...c })),
    threads: threads.map((m) => ({ ...m })),
    directorLog: directorLog.map((e) => ({ ...e })),
  };
}