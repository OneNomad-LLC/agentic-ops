import type {
  ActivityEntry,
  AgentTemplate,
  Bot,
  BotIcon,
  Card,
  Connection,
  DirectorLogEntry,
  DirectorState,
  FileEntry,
  Message,
  Note,
  Project,
  Routine,
  Rule,
  Snapshot,
  UsageRow,
  WorkItem,
  Workspace,
} from "@agentic-ops/shared";
import { DEFAULT_PING_MESSAGE, effortLevels, FIRST_CLAUDE_MODELS } from "@agentic-ops/shared";

export const PALETTE = [
  "#7c83f5",
  "#a78bfa",
  "#f472b6",
  "#fb7185",
  "#fb923c",
  "#facc15",
  "#4ade80",
  "#2dd4bf",
  "#38bdf8",
  "#c084fc",
];

const t0 = Date.now();
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(t0 - ms).toISOString();
const ahead = (ms: number) => new Date(t0 + ms).toISOString();

export const DIRECTOR_ID = "b_director";

// ---------- bots ----------

function bot(
  id: string,
  kind: Bot["kind"],
  name: string,
  title: string,
  icon: BotIcon,
  color: string,
  extra: Partial<Bot> = {},
): Bot {
  return {
    id,
    kind,
    name,
    title,
    projectId: null,
    parentId: null,
    workItemId: null,
    state: "idle",
    currentAction: null,
    color,
    icon,
    model: kind === "subchat" ? "claude-sonnet-5-6" : "claude-opus-5-6",
    instructions: "",
    pinned: false,
    paused: false,
    priority: "normal",
    budgetMonthlyUsd: null,
    planShareLimitPct: null,
    spentMonthUsd: 0,
    planShareUsedPct: 0,
    lastActivityAt: ago(2 * HOUR),
    createdAt: ago(20 * DAY),
    archivedAt: null,
    ...extra,
  };
}

const DIRECTOR_INSTRUCTIONS = [
  "You are the Director.",
  "You keep every chat and agent moving on work the owner already asked for.",
  "",
  "On each ping you get the stopped chats and agents in your focus. Pick the ones that matter most, read them, and either unblock them, retry what failed, or leave it for the owner with a reason.",
  "",
  "Never message a sub-chat. Never decide an approval card. Ask first before carrying a request between two places that have never exchanged anything.",
].join("\n");

const bots: Bot[] = [
  bot(DIRECTOR_ID, "director", "Director", "Keeps everything moving", "compass", "#a78bfa", {
    instructions: DIRECTOR_INSTRUCTIONS,
    lastActivityAt: ago(50 * MIN),
    createdAt: ago(60 * DAY),
  }),

  bot("b_jenny", "agent", "Jenny", "Personal assistant", "calendar", "#f472b6", {
    state: "waiting",
    currentAction: "Holding a draft for you",
    instructions: "Keep the inbox and calendar in order. Draft replies, never send them without a card. Hold times freely, but ask before inviting anyone.",
    model: "claude-sonnet-5-6",
    pinned: true,
    priority: "high",
    planShareLimitPct: 20,
    lastActivityAt: ago(35 * MIN),
    createdAt: ago(45 * DAY),
  }),
  bot("b_marcus", "agent", "Marcus", "Finance advisor", "wallet", "#2dd4bf", {
    instructions: "Watch spending across the linked accounts and report on Mondays. Read only unless a card says otherwise.",
    model: "claude-sonnet-5-6",
    budgetMonthlyUsd: 20,
    lastActivityAt: ago(13 * HOUR),
    createdAt: ago(40 * DAY),
  }),
  bot("b_scribe", "agent", "Scribe", "Newsletter writer", "pen", "#c084fc", {
    instructions: "Draft the monthly newsletter from what shipped. Keep it short.",
    model: "claude-haiku-5-5",
    priority: "low",
    lastActivityAt: ago(90 * DAY),
    createdAt: ago(150 * DAY),
    archivedAt: ago(60 * DAY),
  }),

  bot("c_pricing", "chat", "Build the pricing page", "Ship a pricing page with three tiers that passes review", "code-xml", "#fb923c", {
    projectId: "p_acme",
    workItemId: "w1",
    state: "working",
    currentAction: "Reviewing the pricing page branch",
    lastActivityAt: ago(6 * MIN),
    createdAt: ago(8 * HOUR),
  }),
  bot("s_pricing_ui", "subchat", "Pricing table", "Build the three-tier pricing table", "pen", "#38bdf8", {
    projectId: "p_acme",
    parentId: "c_pricing",
    workItemId: "w2",
    state: "working",
    currentAction: "Redrawing the pricing table",
    lastActivityAt: ago(6 * MIN),
    createdAt: ago(3 * HOUR),
  }),
  bot("s_pricing_tests", "subchat", "Pricing tests", "Cover the pricing page with tests", "shield", "#fb7185", {
    projectId: "p_acme",
    parentId: "c_pricing",
    workItemId: "w3",
    state: "blocked",
    currentAction: "Waiting to push its test branch",
    lastActivityAt: ago(2 * HOUR),
    createdAt: ago(4 * HOUR),
  }),
  bot("s_pricing_copy", "subchat", "Pricing copy", "Write the tier descriptions", "pen", "#c084fc", {
    projectId: "p_acme",
    parentId: "c_pricing",
    workItemId: "w4",
    state: "done",
    lastActivityAt: ago(5 * HOUR),
    createdAt: ago(7 * HOUR),
    archivedAt: ago(5 * HOUR),
  }),
  bot("c_sitemap", "chat", "Fix the sitemap", "Get every page into the sitemap", "wrench", "#38bdf8", {
    projectId: "p_acme",
    workItemId: "w5",
    state: "done",
    model: "claude-sonnet-5-6",
    lastActivityAt: ago(2 * DAY),
    createdAt: ago(3 * DAY),
  }),
  ...(
    [
      ["c_acme_email", "Write the launch email", "One email to the waiting list on launch day", "mail", "#a78bfa", 4],
      ["c_acme_speed", "Check page speed", "Get the home page under two seconds on mobile", "gauge", "#f472b6", 5],
      ["c_acme_analytics", "Set up analytics", "Track sign-ups from the pricing page", "chart-column", "#34d399", 6],
      ["c_acme_nav", "Fix the mobile menu", "The menu covers the logo on small phones", "smartphone", "#fbbf24", 8],
      ["c_acme_og", "Add social previews", "Share images for every page", "image", "#60a5fa", 9],
    ] as const
  ).map(([id, name, title, icon, color, days]) =>
    bot(id, "chat", name, title, icon, color, {
      projectId: "p_acme",
      state: "done",
      model: "claude-sonnet-5-6",
      lastActivityAt: ago(days * DAY),
      createdAt: ago((days + 1) * DAY),
    }),
  ),
  bot("c_harvest", "chat", "Plan the autumn harvest emails", "Three emails that bring guests in for harvest weekend", "megaphone", "#fb923c", {
    projectId: "p_grv",
    workItemId: "w6",
    state: "waiting",
    currentAction: "Holding a social post for you",
    model: "claude-sonnet-5-6",
    lastActivityAt: ago(3 * HOUR),
    createdAt: ago(3 * DAY),
  }),
  bot("c_waves", "chat", "Add the wave editor", "Edit enemy waves without touching code", "gamepad", "#4ade80", {
    projectId: "p_tower",
    workItemId: "w8",
    state: "working",
    currentAction: "Splitting the editor into two parts",
    lastActivityAt: ago(12 * MIN),
    createdAt: ago(2 * HOUR),
  }),
  bot("s_waves_ui", "subchat", "Editor screen", "Build the wave editor screen", "pen", "#facc15", {
    projectId: "p_tower",
    parentId: "c_waves",
    workItemId: "w9",
    state: "working",
    currentAction: "Laying out the timeline",
    lastActivityAt: ago(12 * MIN),
    createdAt: ago(90 * MIN),
  }),
  bot("s_waves_data", "subchat", "Wave data format", "Define how waves are saved", "wrench", "#fb923c", {
    projectId: "p_tower",
    parentId: "c_waves",
    workItemId: "w10",
    state: "working",
    currentAction: "Running the loader tests",
    lastActivityAt: ago(20 * MIN),
    createdAt: ago(80 * MIN),
  }),
  bot("c_embed", "chat", "Compare embedding models", "Find out whether a smaller model is good enough for notes search", "flask-conical", "#38bdf8", {
    projectId: "p_embed",
    workItemId: "w11",
    lastActivityAt: ago(2 * DAY),
    createdAt: ago(4 * DAY),
  }),
  bot("c_logo", "chat", "Logo sketches", "Try a few directions for a logo", "sparkles", "#c084fc", {
    projectId: "p_logo",
    model: "claude-sonnet-5-6",
    lastActivityAt: ago(11 * DAY),
    createdAt: ago(14 * DAY),
  }),
  bot("c_lisbon", "chat", "Trip to Lisbon", "Plan four days in Lisbon in March", "plane", "#facc15", {
    model: "claude-sonnet-5-6",
    pinned: true,
    lastActivityAt: ago(5 * HOUR),
    createdAt: ago(1 * DAY),
  }),
  bot("c_desk", "chat", "Standing desk options", "Pick a standing desk under $600", "search", "#2dd4bf", {
    state: "done",
    model: "claude-haiku-5-5",
    lastActivityAt: ago(3 * DAY),
    createdAt: ago(4 * DAY),
  }),
  bot("c_bio", "chat", "Rewrite my bio", "A shorter bio for the website", "pen", "#f472b6", {
    model: "claude-sonnet-5-6",
    lastActivityAt: ago(27 * HOUR),
    createdAt: ago(28 * HOUR),
  }),
];

const templates: AgentTemplate[] = [
  {
    id: "tpl_assistant",
    name: "Personal assistant",
    title: "Personal assistant",
    icon: "calendar",
    instructions: "Keep the inbox and calendar in order. Draft replies and ask before anything is sent.",
    model: "claude-sonnet-5-6",
  },
  {
    id: "tpl_finance",
    name: "Finance advisor",
    title: "Finance advisor",
    icon: "wallet",
    instructions: "Watch spending and report weekly. Read only unless approved.",
    model: "claude-sonnet-5-6",
  },
];

// ---------- projects ----------

function project(id: string, name: string, color: string, brief: string, extra: Partial<Project> = {}): Project {
  return {
    id,
    name,
    color,
    brief,
    repo: null,
    localFolder: null,
    localMachine: null,
    localOffline: false,
    status: "active",
    paused: false,
    pinned: false,
    priority: "normal",
    secrets: [],
    budgetMonthlyUsd: null,
    planShareLimitPct: null,
    spentMonthUsd: 0,
    planShareUsedPct: 0,
    lastActivityAt: ago(2 * HOUR),
    createdAt: ago(20 * DAY),
    ...extra,
  };
}

const projects: Project[] = [
  project("p_acme", "Acme launch site", "#7c83f5", "Ship the new marketing site with pricing and a working checkout before the launch date.", {
    repo: "github.com/acme/launch-site",
    pinned: true,
    priority: "high",
    secrets: [{ id: "sec_stripe", service: "Stripe", label: "Test mode key", addedAt: ago(10 * DAY) }],
    budgetMonthlyUsd: 150,
    planShareLimitPct: 40,
    lastActivityAt: ago(6 * MIN),
  }),
  project("p_grv", "Golden Road harvest campaign", "#fb923c", "Plan and draft the autumn harvest campaign for the tasting room.", {
    lastActivityAt: ago(3 * HOUR),
  }),
  project("p_tower", "Tower defense game", "#4ade80", "A playable tower defense prototype with three enemy types and a wave editor.", {
    localFolder: "~/Development/tower-defense",
    localMachine: { id: "mc_laptop", name: "MacBook" },
    planShareLimitPct: 30,
    lastActivityAt: ago(12 * MIN),
  }),
  project("p_embed", "Embedding search experiment", "#38bdf8", "Find out whether a smaller embedding model is good enough for the notes search.", {
    priority: "low",
    budgetMonthlyUsd: 25,
    lastActivityAt: ago(2 * DAY),
  }),
  project("p_logo", "Logo ideas", "#c084fc", "Directions for a new logo.", {
    status: "parked",
    lastActivityAt: ago(11 * DAY),
    createdAt: ago(40 * DAY),
  }),
  project("p_tax", "Tax prep 2025", "#2dd4bf", "Gather what the accountant needs for the 2025 return.", {
    status: "archived",
    lastActivityAt: ago(120 * DAY),
    createdAt: ago(200 * DAY),
  }),
];

// ---------- work ----------

function item(
  id: string,
  title: string,
  projectId: string | null,
  assigneeId: string | null,
  status: WorkItem["status"],
  addedBy: WorkItem["addedBy"],
  hoursAgo: number,
): WorkItem {
  return { id, title, projectId, assigneeId, addedBy, status, createdAt: ago((hoursAgo + 6) * HOUR), updatedAt: ago(hoursAgo * HOUR) };
}

const workItems: WorkItem[] = [
  item("w1", "Build the pricing page", "p_acme", "c_pricing", "working", "owner", 0.1),
  item("w2", "Three-tier pricing table", "p_acme", "s_pricing_ui", "working", "chat", 0.1),
  item("w3", "Pricing page tests", "p_acme", "s_pricing_tests", "blocked", "chat", 2),
  item("w4", "Tier descriptions", "p_acme", "s_pricing_copy", "done", "chat", 5),
  item("w5", "Fix the sitemap", "p_acme", "c_sitemap", "done", "owner", 48),
  item("w6", "Harvest email plan", "p_grv", "c_harvest", "waiting", "owner", 3),
  item("w7", "Tasting room photos", "p_grv", null, "idea", "owner", 30),
  item("w8", "Wave editor", "p_tower", "c_waves", "working", "owner", 0.2),
  item("w9", "Editor screen", "p_tower", "s_waves_ui", "working", "chat", 0.2),
  item("w10", "Wave data format", "p_tower", "s_waves_data", "working", "chat", 0.3),
  item("w11", "Write up the model comparison", "p_embed", "c_embed", "queued", "director", 46),
  item("w12", "Send the Acme follow-up", null, "b_jenny", "waiting", "owner", 20),
  item("w13", "Review October spending", null, "b_marcus", "queued", "agent", 12),
];

const routine = (
  id: string,
  projectId: string | null,
  agentId: string | null,
  name: string,
  schedule: string,
  lastRunAt: string | null,
  nextRunAt: string | null,
): Routine => ({ id, projectId, agentId, name, schedule, paused: nextRunAt === null, lastRunAt, nextRunAt });

const routines: Routine[] = [
  routine("rt1", null, "b_jenny", "Morning inbox sweep", "Every weekday at 7:30", ago(18 * HOUR), ahead(6 * HOUR)),
  routine("rt2", null, "b_jenny", "Week ahead", "Fridays at 16:00", ago(1 * DAY), ahead(6 * DAY)),
  routine("rt3", null, "b_marcus", "Monday finance summary", "Mondays at 9:00", ago(5 * DAY), ahead(2 * DAY)),
  routine("rt4", "p_acme", null, "Nightly link check", "Every day at 2:00", ago(9 * HOUR), ahead(15 * HOUR)),
  routine("rt5", "p_grv", null, "Weekly content calendar", "Mondays at 10:00", ago(12 * DAY), null),
];

// ---------- approvals ----------

type Approval = Extract<Card, { kind: "approval" }>;

const approval = (
  c: Pick<Approval, "id" | "projectId" | "botId" | "action" | "title" | "summary" | "payload" | "risk"> & Partial<Approval>,
  msAgo: number,
): Approval => ({
  kind: "approval",
  raisedById: null,
  status: "pending",
  edited: false,
  createdAt: ago(msAgo),
  expiresAt: ahead(7 * DAY - msAgo),
  decidedAt: null,
  note: null,
  ...c,
});

const cards: Card[] = [
  {
    id: "k_draft",
    kind: "draft_email",
    projectId: null,
    botId: "b_jenny",
    raisedById: null,
    action: "message",
    title: "Follow-up to Acme",
    summary: "A short follow-up after Tuesday's call.",
    from: "you@example.com",
    to: "dana@acme.example",
    subject: "Next steps after Tuesday",
    body: "Hi Dana,\n\nThanks for the time on Tuesday. The pricing page will be on staging by Friday, and I'll send a link as soon as it is.\n\nIs Thursday at 2 still good for the security review?\n\nMatt",
    status: "pending",
    edited: false,
    createdAt: ago(20 * HOUR),
    expiresAt: ahead(7 * DAY - 20 * HOUR),
    decidedAt: null,
    note: null,
  },
  approval(
    {
      id: "k_push",
      projectId: "p_acme",
      botId: "c_pricing",
      raisedById: "s_pricing_tests",
      action: "push",
      title: "Push the pricing tests",
      summary: "The tests pass locally. Pushing the branch lets the pipeline run them.",
      payload: "git push origin pricing-tests",
      risk: "medium",
    },
    2 * HOUR,
  ),
  approval(
    {
      id: "k_post",
      projectId: "p_grv",
      botId: "c_harvest",
      action: "message",
      title: "Post the harvest weekend teaser",
      summary: "A teaser to go out ahead of the first email.",
      payload: "Harvest weekend is nearly here. Join us at the tasting room on the 3rd and 4th for new pours and food from the field.",
      risk: "low",
    },
    3 * HOUR,
  ),
  approval(
    {
      id: "k_crossing",
      projectId: "p_acme",
      botId: DIRECTOR_ID,
      raisedById: "c_pricing",
      action: "crossing",
      title: "Let the pricing page chat ask Marcus for invoice totals",
      summary: "The pricing chat wants last quarter's invoice totals. These two have never exchanged anything.",
      payload: "Build the pricing page -> Marcus: share last quarter's invoice totals by plan",
      risk: "low",
    },
    50 * MIN,
  ),
  approval(
    {
      id: "k_spend",
      projectId: null,
      botId: "b_marcus",
      action: "spend",
      title: "Renew the hosting plan",
      summary: "The annual hosting renewal is due this week.",
      payload: "Pay $214.00 to the hosting provider from the business account",
      risk: "medium",
      status: "approved",
      expiresAt: ahead(4 * DAY),
      decidedAt: ago(2 * DAY),
    },
    3 * DAY,
  ),
  {
    id: "k_info",
    kind: "info",
    projectId: "p_tower",
    botId: DIRECTOR_ID,
    raisedById: null,
    title: "Created project Tower defense game",
    summary: "Set up from your message.",
    icon: "project",
    lines: ["Folder ~/Development/tower-defense", "First chat: Add the wave editor"],
    status: "info",
    createdAt: ago(4 * HOUR),
  },
];

const rules: Rule[] = [
  { id: "r1", projectId: "p_acme", agentId: null, action: "deploy", label: "Deploy previews to Vercel", uses: 14, createdAt: ago(9 * DAY) },
  { id: "r2", projectId: null, agentId: "b_jenny", action: "message", label: "Send calendar invites", uses: 6, createdAt: ago(12 * DAY) },
];

// ---------- conversations ----------

const user = (id: string, threadId: string, body: string, msAgo: number): Message => ({
  id,
  kind: "text",
  threadId,
  author: "user",
  botId: null,
  text: body,
  createdAt: ago(msAgo),
  streaming: false,
});

const say = (id: string, threadId: string, body: string, msAgo: number): Message => ({
  id,
  kind: "text",
  threadId,
  author: threadId === DIRECTOR_ID ? "director" : "bot",
  botId: threadId,
  text: body,
  createdAt: ago(msAgo),
  streaming: false,
});

const tool = (id: string, threadId: string, name: string, summary: string, output: string, msAgo: number): Message => ({
  id,
  kind: "tool",
  threadId,
  botId: threadId,
  call: { name, summary, status: "done", input: null, output },
  createdAt: ago(msAgo),
});

const cardMsg = (id: string, threadId: string, cardId: string, msAgo: number): Message => ({
  id,
  kind: "card",
  threadId,
  botId: threadId,
  cardId,
  createdAt: ago(msAgo),
});

const event = (id: string, threadId: string, body: string, msAgo: number, tone: "muted" | "good" | "warn" = "muted"): Message => ({
  id,
  kind: "event",
  threadId,
  text: body,
  tone,
  createdAt: ago(msAgo),
});

const LAUNCH_PLAN = `# Launch plan

Everything that has to be true before the pricing page goes live. **Target: Friday.**

## Tiers

| Tier | Price | Seats |
| --- | ---: | ---: |
| Starter | $19 | 3 |
| Team | $49 | 10 |
| Studio | $129 | Unlimited |

## Left to do

- [x] Copy for all three tiers
- [x] Table on small screens
- [ ] Checkout test with a real card
- [ ] Redirect from \`/plans\`

> The Team price is not final. Marcus is checking the margin.

\`\`\`ts
export const tiers = ["starter", "team", "studio"] as const;
\`\`\`
`;

const threads: Message[] = [
  user("m_d1", DIRECTOR_ID, "Set up a project for the tower defense game, it lives in ~/Development/tower-defense.", 4 * HOUR + MIN),
  cardMsg("m_d2", DIRECTOR_ID, "k_info", 4 * HOUR),
  say(
    "m_d3",
    DIRECTOR_ID,
    "Morning. Three things are waiting on you: a test push on the pricing page, a harvest post, and Jenny's follow-up to Dana. The wave editor is moving on its own.",
    3 * HOUR,
  ),
  say("m_d4", DIRECTOR_ID, "The pricing page chat wants something from Marcus. They have never exchanged anything, so I need your say first.", 50 * MIN),
  cardMsg("m_d5", DIRECTOR_ID, "k_crossing", 50 * MIN),

  user("m_j1", "b_jenny", "Draft a follow-up to Dana after Tuesday's call.", 21 * HOUR),
  tool("m_j2", "b_jenny", "read_calendar", "Checking Tuesday's meeting", "Acme sync, 45 min, 3 attendees", 21 * HOUR - MIN),
  tool("m_j3", "b_jenny", "search_mail", "Reading the last thread with Dana", "4 messages", 21 * HOUR - 2 * MIN),
  say("m_j4", "b_jenny", "Here's a draft. It won't go anywhere until you send it.", 20 * HOUR),
  cardMsg("m_j5", "b_jenny", "k_draft", 20 * HOUR),
  say("m_j6", "b_jenny", "Inbox swept: 14 new, 2 need you, the rest are filed.", 35 * MIN),

  user("m_m1", "b_marcus", "How did spending look last month?", 3 * DAY + HOUR),
  tool("m_m2", "b_marcus", "read_transactions", "Reading last month's transactions", "212 transactions across 3 accounts", 3 * DAY + 50 * MIN),
  say("m_m3", "b_marcus", "Up 8% on the month before. Subscriptions are flat. The annual hosting renewal is due, so here is the payment to approve.", 3 * DAY + MIN),
  cardMsg("m_m4", "b_marcus", "k_spend", 3 * DAY),
  event("m_m5", "b_marcus", "Approved: renew the hosting plan", 2 * DAY, "good"),

  user("m_p1", "c_pricing", "Build the pricing page. Three tiers, annual billing shown by default.", 8 * HOUR),
  say("m_p2", "c_pricing", "Plan: one sub-chat for the copy, one for the table and one for tests. I'll review each branch before anything is pushed.", 8 * HOUR - MIN),
  event("m_p3", "c_pricing", "Started sub-chat Pricing copy", 7 * HOUR),
  event("m_p4", "c_pricing", "Pricing copy finished and was archived", 5 * HOUR, "good"),
  event("m_p5", "c_pricing", "Started sub-chat Pricing tests", 4 * HOUR),
  event("m_p6", "c_pricing", "Started sub-chat Pricing table", 3 * HOUR),
  tool("m_p7", "c_pricing", "read_file", "Reading the current pricing page", "app/pricing/page.tsx, 84 lines", 3 * HOUR - MIN),
  tool("m_p8", "c_pricing", "shell", "Running the pricing tests", "12 passed", 2 * HOUR + MIN),
  { id: "m_pf", kind: "file", threadId: "c_pricing", botId: "c_pricing", path: "docs/launch-plan.md", sizeBytes: LAUNCH_PLAN.length, view: "markdown", preview: LAUNCH_PLAN, createdAt: ago(2 * HOUR + 30_000) },
  cardMsg("m_p9", "c_pricing", "k_push", 2 * HOUR),
  event("m_p10", "c_pricing", "Pricing tests is blocked until you decide on the push", 2 * HOUR - MIN, "warn"),

  user("m_su1", "s_pricing_ui", "Build the three-tier table with an annual and monthly toggle.", 3 * HOUR),
  tool("m_su2", "s_pricing_ui", "edit_file", "Editing the pricing table", "app/pricing/table.tsx", 6 * MIN),
  user("m_st1", "s_pricing_tests", "Cover the pricing page with tests.", 4 * HOUR),
  tool("m_st2", "s_pricing_tests", "shell", "Running the pricing tests", "12 passed", 2 * HOUR + MIN),
  user("m_sc1", "s_pricing_copy", "Write the tier descriptions.", 7 * HOUR),
  say("m_sc2", "s_pricing_copy", "Three descriptions are in content/pricing.md.", 5 * HOUR),

  user("m_h1", "c_harvest", "Plan the autumn harvest emails for our guests.", 3 * DAY),
  say("m_h2", "c_harvest", "Three emails: save the date, the weekend itself, and a thank you. The outline is in the project files. Here's a teaser post to go first.", 3 * HOUR + MIN),
  cardMsg("m_h3", "c_harvest", "k_post", 3 * HOUR),

  user("m_w1", "c_waves", "Add a wave editor so I can tune enemies without touching code.", 2 * HOUR),
  say("m_w2", "c_waves", "Splitting it into the editor screen and the save format so they run side by side.", 100 * MIN),
  event("m_w3", "c_waves", "Started sub-chat Editor screen", 90 * MIN),
  event("m_w4", "c_waves", "Started sub-chat Wave data format", 80 * MIN),
  user("m_wu1", "s_waves_ui", "Build the wave editor screen.", 90 * MIN),
  tool("m_wu2", "s_waves_ui", "edit_file", "Laying out the timeline", "src/editor/Timeline.tsx", 12 * MIN),
  user("m_wd1", "s_waves_data", "Define how waves are saved.", 80 * MIN),
  tool("m_wd2", "s_waves_data", "shell", "Running the loader tests", "8 passed", 20 * MIN),

  user("m_l1", "c_lisbon", "Thinking about Lisbon in March. Is that a good time to go?", 5 * HOUR),
  say("m_l2", "c_lisbon", "It is. Mild, around 17 degrees, and well before the summer crowds. Expect a few rainy days. Want a four-day plan?", 5 * HOUR - MIN),

  user("m_k1", "c_desk", "Find me a standing desk under $600.", 3 * DAY + HOUR),
  say("m_k2", "c_desk", "Three good ones are compared in the file in your personal folder. I'd take the dual-motor one at $549.", 3 * DAY),

  user("m_b1", "c_bio", "Make my website bio shorter.", 28 * HOUR),
  say("m_b2", "c_bio", "Cut it to two sentences. Tell me if it reads too plain.", 27 * HOUR),

  user("m_s1", "c_sitemap", "The sitemap is missing the blog pages.", 3 * DAY),
  say("m_s2", "c_sitemap", "Fixed. All 31 pages are listed now.", 2 * DAY),

  user("m_e1", "c_embed", "Is the small embedding model good enough for notes search?", 4 * DAY),
  say("m_e2", "c_embed", "Yes for notes under a page, no for long documents. The numbers are in results/benchmark.csv.", 2 * DAY),

  user("m_g1", "c_logo", "Sketch a few logo directions.", 12 * DAY),
  say("m_g2", "c_logo", "Three rough directions are in the project files. Parking here until you pick one.", 11 * DAY),
];

// ---------- notes and files ----------

const note = (
  id: string,
  projectId: string | null,
  botId: string | null,
  title: string,
  body: string,
  authorId: string | null,
  hoursAgo: number,
): Note => ({ id, projectId, botId, title, body, authorId, updatedAt: ago(hoursAgo * HOUR) });

const notes: Note[] = [
  note("n1", "p_acme", null, "Deploy rules", "Previews deploy without asking. Staging and production always ask. Never push to main.", "c_sitemap", 216),
  note("n2", "p_acme", null, "Pricing decisions", "Three tiers. Annual billing shown by default. Enterprise has no price, just a contact link.", "c_pricing", 8),
  note("n3", "p_tower", null, "Scope", "Prototype only. Three enemy types, one map, a wave editor. No sound yet.", "c_waves", 96),
  note("n4", "p_grv", null, "Voice", "Say guests or customers. Warm and short, no discounts in the subject line.", "c_harvest", 72),
  note("n5", null, "b_jenny", "People", "Dana at Acme prefers short emails and Thursday afternoons.", "b_jenny", 144),
  note("n6", null, "b_jenny", "Calendar", "Keep Friday afternoons clear. No meetings before 9.", "b_jenny", 48),
  note("n7", null, "b_marcus", "Accounts", "Three accounts linked: everyday, savings, business. Hosting renews every year.", "b_marcus", 72),
  note("n8", null, DIRECTOR_ID, "Client email", "Emails to clients always wait for the owner, however small the change.", DIRECTOR_ID, 100),
  note("n9", null, DIRECTOR_ID, "Retries", "Retry a failed preview deploy once before asking. Never retry staging or production.", DIRECTOR_ID, 30),
];

const file = (
  id: string,
  projectId: string | null,
  botId: string | null,
  path: string,
  sizeBytes: number,
  byId: string | null,
  hoursAgo: number,
): FileEntry => ({ id, projectId, botId, path, sizeBytes, byId, updatedAt: ago(hoursAgo * HOUR) });

const files: FileEntry[] = [
  file("fl1", "p_acme", null, "app/pricing/page.tsx", 7_240, "s_pricing_ui", 0.2),
  file("fl2", "p_acme", null, "tests/pricing.test.ts", 3_410, "s_pricing_tests", 2),
  file("fl3", "p_acme", null, "content/pricing.md", 1_480, "s_pricing_copy", 5),
  file("fl4", "p_grv", null, "campaign/outline.md", 1_640, "c_harvest", 4),
  file("fl5", "p_tower", null, "src/editor/Timeline.tsx", 5_660, "s_waves_ui", 0.2),
  file("fl6", "p_tower", null, "src/waves/format.ts", 2_210, "s_waves_data", 0.3),
  file("fl7", "p_embed", null, "results/benchmark.csv", 18_400, "c_embed", 49),
  file("fl8", "p_logo", null, "sketches/directions.png", 84_200, "c_logo", 264),
  file("fl9", "p_tax", null, "2025/receipts.csv", 12_900, null, 2_900),
  file("fl10", null, "b_jenny", "week-ahead.md", 1_210, "b_jenny", 24),
  file("fl11", null, "b_marcus", "money/monthly-review.md", 3_320, "b_marcus", 72),
  file("fl12", null, "b_scribe", "drafts/newsletter.md", 2_600, "b_scribe", 2_160),
  file("fl13", null, null, "desk-comparison.md", 2_050, "c_desk", 72),
  file("fl14", null, null, "bio.md", 420, "c_bio", 27),
];

const connection = (
  id: string,
  kind: Connection["kind"],
  label: string,
  account: string,
  grantedTo: string[],
  status: Connection["status"] = "connected",
  enabled = true,
): Connection => ({ id, kind, label, account, status, enabled, grantedTo });

const connections: Connection[] = [
  connection("cn_gmail", "gmail", "Gmail", "you@example.com", ["b_jenny"]),
  connection("cn_cal", "calendar", "Google Calendar", "you@example.com", ["b_jenny"]),
  connection("cn_gh", "github", "GitHub", "your-handle", ["p_acme", "p_tower"]),
  connection("cn_vercel", "vercel", "Vercel", "acme team", ["p_acme"]),
  connection("cn_bank", "bank", "Bank accounts", "3 accounts linked", ["b_marcus"]),
  connection("cn_drive", "drive", "Google Drive", "you@example.com", ["b_jenny", "p_grv"]),
  connection("cn_web", "browser", "Web browsing and search", "built in", ["p_grv", "p_embed"]),
  connection("cn_slack", "slack", "Slack", "Golden Road workspace", [], "connected", false),
  connection("cn_mcp", "mcp", "Design tokens server", "your own tool server", ["p_acme"], "needs_sign_in"),
];

// ---------- records ----------

const act = (
  id: string,
  hoursAgo: number,
  kind: ActivityEntry["kind"],
  actor: string,
  projectId: string | null,
  botId: string | null,
  body: string,
): ActivityEntry => ({ id, at: ago(hoursAgo * HOUR), kind, actor, projectId, botId, text: body });

const activity: ActivityEntry[] = [
  act("ac1", 0.8, "crossing", "Director", "p_acme", DIRECTOR_ID, "Asked to carry a request from Build the pricing page to Marcus"),
  act("ac2", 1, "action", "Pricing table", "p_acme", "s_pricing_ui", "Committed to branch pricing-page"),
  act("ac3", 2, "approval", "Pricing tests", "p_acme", "c_pricing", "Asked to push the pricing tests"),
  act("ac4", 3, "approval", "Plan the autumn harvest emails", "p_grv", "c_harvest", "Asked to post the harvest teaser"),
  act("ac5", 4, "project", "Director", "p_tower", DIRECTOR_ID, "Created project Tower defense game"),
  act("ac6", 9, "rule", "Fix the sitemap", "p_acme", "c_sitemap", "Deployed a preview under the rule Deploy previews to Vercel"),
  act("ac7", 20, "approval", "Jenny", null, "b_jenny", "Drafted an email to dana@acme.example"),
  act("ac8", 48, "approval", "You", null, "b_marcus", "Approved: renew the hosting plan"),
  act("ac9", 95, "director", "Director", "p_embed", "c_embed", "Added the model comparison write-up to the board"),
  act("ac10", 264, "project", "Director", "p_logo", null, "Parked Logo ideas after 7 idle days"),
  act("ac11", 1440, "agent", "You", null, "b_scribe", "Archived Scribe"),
];

const log = (id: string, msAgo: number, subject: string, action: DirectorLogEntry["action"], reason: string): DirectorLogEntry => ({
  id,
  at: ago(msAgo),
  subject,
  action,
  reason,
});

const directorLog: DirectorLogEntry[] = [
  log("dl4", 50 * MIN, "Build the pricing page", "escalated", "Wants invoice totals from Marcus. First request between them, so it needs you."),
  log("dl3", 95 * MIN, "Jenny", "escalated", "The Acme follow-up draft has been waiting on you since yesterday."),
  log("dl2", 96 * MIN, "Tower defense game", "checked", "Both sub-chats are running. Nothing to do."),
  log("dl1", 3 * HOUR, "Plan the autumn harvest emails", "skipped", "Waiting on your approval of the post."),
];

// Chat or agent, project, model, pay per use, plan share: a typical day.
const DAILY_USE: [string, string | null, string, number, number][] = [
  ["c_pricing", "p_acme", "claude-opus-5-6", 0, 1.4],
  ["c_pricing", "p_acme", "openrouter/openai/gpt-5.2", 2.6, 0],
  ["c_sitemap", "p_acme", "claude-sonnet-5-6", 0, 0.1],
  ["c_harvest", "p_grv", "claude-sonnet-5-6", 0, 0.15],
  ["c_waves", "p_tower", "claude-opus-5-6", 0, 1.1],
  ["c_embed", "p_embed", "openrouter/openai/gpt-5.2", 0.55, 0.2],
  ["c_logo", "p_logo", "claude-sonnet-5-6", 0, 0.02],
  ["c_lisbon", null, "claude-sonnet-5-6", 0, 0.08],
  ["c_desk", null, "claude-haiku-5-5", 0, 0.02],
  ["c_bio", null, "claude-sonnet-5-6", 0, 0.02],
  ["b_jenny", null, "claude-sonnet-5-6", 0, 0.35],
  ["b_marcus", null, "claude-sonnet-5-6", 0.12, 0.15],
];

function seedUsage(): UsageRow[] {
  const rows: UsageRow[] = [];
  for (let day = 13; day >= 0; day -= 1) {
    const date = new Date(t0 - day * DAY).toISOString().slice(0, 10);
    DAILY_USE.forEach(([botId, projectId, model, usd, pct], index) => {
      // A fixed wobble so the chart isn't flat and doesn't change between loads.
      const wobble = 0.55 + (((day * 7 + index * 13) % 10) / 10) * 0.9;
      rows.push({
        date,
        projectId,
        botId,
        model,
        payPerUseUsd: Math.round(usd * wobble * 100) / 100,
        planSharePct: Math.round(pct * wobble * 100) / 100,
      });
    });
  }
  return rows;
}

function totals(rows: UsageRow[]) {
  return {
    spentMonthUsd: Math.round(rows.reduce((sum, row) => sum + row.payPerUseUsd, 0) * 100) / 100,
    planShareUsedPct: Math.round(rows.reduce((sum, row) => sum + row.planSharePct, 0) * 10) / 10,
  };
}

// ---------- director ----------

const director: DirectorState = {
  settings: {
    enabled: true,
    wakeEveryMin: 15,
    models: [
      { model: "claude-opus-5-6", effort: "xhigh" },
      { model: "claude-sonnet-5-6", effort: "high" },
      { model: "openrouter/openai/gpt-5.2", effort: "high" },
    ],
    scope: "all",
    scopeProjectIds: [],
    pingMessage: DEFAULT_PING_MESSAGE,
    autoCompact: true,
    autoCompactPct: 70,
    limitGuard: "off",
  },
  status: {
    nextPingAt: null,
    lastPingAt: ago(50 * MIN),
    lastPingSummary: "Woke to pick from 3 stopped chats and agents",
    tokenUsageWeekPct: 12,
  },
};

const workspace: Workspace = {
  stopped: false,
  subchatCapPerChat: 3,
  runningCapGlobal: 8,
  budgetMonthlyUsd: 300,
  planShareLimitPct: 90,
  parkAfterIdleDays: 7,
  cardExpiryDays: 7,
  notify: { accountId: null, to: null, cards: true, brief: true, briefAt: "08:00" },
  profile: {
    name: "Matt",
    timeZone: "America/New_York",
    writingStyle: "Plain and direct. Short sentences. No filler.",
    standingRules: "Nothing is sent, spent, deployed or deleted without my approval unless I've set a rule for it.",
  },
  checkWork: true,
  tidyNotes: true,
  switchAccounts: [],
  autoUpdate: false,
};

export function seedSnapshot(): Snapshot {
  const usage = seedUsage();
  // Totals come from the usage rows, so project pages and the usage page agree.
  // The deep copy keeps a second backend from sharing arrays with the first.
  return structuredClone({
    workspace,
    director,
    projects: projects.map((p) => ({ ...p, leadId: bots.find((b) => b.kind === "chat" && b.projectId === p.id && !b.archivedAt)?.id ?? null, ...totals(usage.filter((row) => row.projectId === p.id)) })),
    bots: bots.map((b) => (b.kind === "agent" || b.kind === "chat" ? { ...b, ...totals(usage.filter((row) => row.botId === b.id)) } : b)),
    machines: [
      { id: "mc_laptop", name: "MacBook", named: false, system: "macOS", online: true, seenAt: null },
      { id: "mc_tower", name: "Office tower", named: true, system: "Windows", online: true, seenAt: null },
      { id: "mc_old", name: "old-thinkpad", named: false, system: "Linux", online: false, seenAt: new Date(Date.now() - 9 * 86_400_000).toISOString() },
    ],
    agentFolders: [
      { id: "fl_statements", agentId: "b_marcus", name: "Statements", path: "/Users/sam/Documents/Statements", readOnly: true, machine: { id: "mc_laptop", name: "MacBook" }, offline: false },
      { id: "fl_notes", agentId: "b_jenny", name: "Notes", path: "/Users/sam/Documents/Notes", readOnly: false, machine: { id: "mc_laptop", name: "MacBook" }, offline: true },
    ],
    templates,
    workItems,
    routines,
    cards,
    rules,
    threads,
    notes,
    files,
    connections,
    earlier: {},
    activity,
    usage,
    aiAccounts: [],
    claudeModels: FIRST_CLAUDE_MODELS,
    claudeEfforts: Object.fromEntries(FIRST_CLAUDE_MODELS.map((model) => [model, [...effortLevels]])),
    aiProviders: [
      { id: "openrouter", kind: "openrouter" as const, label: "OpenRouter", models: ["openai/gpt-5.2", "x-ai/grok-4.1"], paid: true },
      { id: "llama-cpp", kind: "server" as const, label: "llama.cpp", models: ["qwen4-35b"], paid: false, machine: { id: "mc_tower", name: "Office tower", port: 8080, away: false } },
    ],
    plan: {
      weekPct: 41.5,
      weekResetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      sessionPct: 22,
      sessionResetsAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
      readAt: new Date().toISOString(),
    },
    directorLog,
  });
}
