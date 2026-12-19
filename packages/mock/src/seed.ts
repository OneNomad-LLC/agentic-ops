import type {
  ActivityEntry,
  Agent,
  AgentIcon,
  Card,
  Connection,
  DirectorLogEntry,
  DirectorState,
  FileEntry,
  Project,
  Message,
  Note,
  Routine,
  Rule,
  Snapshot,
  Team,
  TeamTemplate,
  UsageRow,
  WorkItem,
  Workspace,
} from "@agentic-ops/shared";
import { DEFAULT_PING_MESSAGE } from "@agentic-ops/shared";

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

export const DIRECTOR_ID = "a_director";

// ---------- bots ----------

function bot(
  id: string,
  name: string,
  title: string,
  kind: Agent["kind"],
  teamId: string | null,
  icon: AgentIcon,
  color: string,
  extra: Partial<Agent> = {},
): Agent {
  return {
    id,
    name,
    title,
    kind,
    teamId,
    spawnedByAgentId: null,
    workItemId: null,
    state: "idle",
    currentAction: null,
    color,
    icon,
    model: kind === "worker" ? "claude-sonnet-5-5" : "claude-opus-5-5",
    createdAt: ago(20 * DAY),
    archivedAt: null,
    ...extra,
  };
}

const agents: Agent[] = [
  bot(DIRECTOR_ID, "Director", "Keeps every team moving", "director", null, "compass", "#a78bfa"),

  bot("a_jenny", "Jenny", "Assistant", "member", "t_personal", "calendar", "#f472b6", {
    state: "waiting",
    currentAction: "Holding a draft for you",
  }),
  bot("a_marcus", "Marcus", "Finance advisor", "member", "t_personal", "wallet", "#2dd4bf"),

  bot("a_priya", "Priya", "Lead engineer", "member", "t_launch", "code", "#fb923c", {
    state: "working",
    currentAction: "Reviewing the pricing page branch",
  }),
  bot("a_w_checkout", "Checkout fix", "Worker", "worker", "t_launch", "wrench", "#fb7185", {
    spawnedByAgentId: "a_priya",
    workItemId: "w1",
    state: "blocked",
    currentAction: "Waiting on a staging deploy retry",
    createdAt: ago(5 * HOUR),
  }),
  bot("a_w_pricing", "Pricing table", "Worker", "worker", "t_launch", "pen", "#38bdf8", {
    spawnedByAgentId: "a_priya",
    workItemId: "w2",
    state: "working",
    currentAction: "Redrawing the pricing table",
    createdAt: ago(3 * HOUR),
  }),
  bot("a_w_copy", "Launch copy", "Worker", "worker", "t_launch", "pen", "#c084fc", {
    spawnedByAgentId: "a_priya",
    workItemId: "w4",
    state: "done",
    createdAt: ago(2 * DAY),
    archivedAt: ago(1 * DAY),
  }),

  bot("a_ada", "Ada", "Game developer", "member", "t_game", "gamepad", "#4ade80", {
    state: "working",
    currentAction: "Splitting the wave system into tasks",
  }),
  bot("a_w_path", "Enemy pathing", "Worker", "worker", "t_game", "wrench", "#facc15", {
    spawnedByAgentId: "a_ada",
    workItemId: "w6",
    state: "working",
    currentAction: "Running the pathfinding tests",
    createdAt: ago(90 * MIN),
  }),
  bot("a_w_sprites", "Sprite pipeline", "Worker", "worker", "t_game", "wrench", "#fb923c", {
    spawnedByAgentId: "a_ada",
    workItemId: "w7",
    state: "thinking",
    currentAction: "Reading the atlas format",
    createdAt: ago(40 * MIN),
  }),

  bot("a_noor", "Noor", "Researcher", "member", "t_search", "flask", "#38bdf8"),
  bot("a_w_bench", "Benchmark run", "Worker", "worker", "t_search", "chart", "#7c83f5", {
    spawnedByAgentId: "a_noor",
    workItemId: "w9",
    state: "done",
    createdAt: ago(3 * DAY),
    archivedAt: ago(2 * DAY),
  }),

  bot("a_sol", "Sol", "Generalist", "member", "t_lisbon", "message", "#facc15"),
  bot("a_diego", "Diego", "Marketing lead", "member", "t_harvest", "megaphone", "#fb923c"),
  bot("a_iris", "Iris", "Designer", "member", "t_logo", "pen", "#c084fc"),
  bot("a_theo", "Theo", "Bookkeeper", "member", "t_tax", "wallet", "#2dd4bf"),
];

// ---------- teams ----------

const projects: Project[] = [
  { id: "p_acme", name: "Acme Inc", color: "#7c83f5" },
  { id: "p_grv", name: "Golden Road Vineyards", color: "#fb923c" },
];

function team(id: string, name: string, memberIds: string[], extra: Partial<Team> = {}): Team {
  return {
    id,
    name,
    goal: null,
    projectId: null,
    status: "active",
    paused: false,
    pinned: false,
    priority: "normal",
    memberIds,
    workerCap: 3,
    budgetMonthlyUsd: null,
    planShareLimitPct: null,
    spentMonthUsd: 0,
    planShareUsedPct: 0,
    localFolder: null,
    localOffline: false,
    lastActivityAt: ago(2 * HOUR),
    createdAt: ago(20 * DAY),
    ...extra,
  };
}

const teams: Team[] = [
  team("t_personal", "Personal", ["a_jenny", "a_marcus"], {
    pinned: true,
    priority: "high",
    planShareLimitPct: 20,
    planShareUsedPct: 6,
    lastActivityAt: ago(35 * MIN),
  }),
  team("t_launch", "Acme launch site", ["a_priya"], {
    goal: "Ship the new marketing site with pricing and a working checkout before the launch date.",
    projectId: "p_acme",
    pinned: true,
    priority: "high",
    budgetMonthlyUsd: 150,
    spentMonthUsd: 41.2,
    planShareLimitPct: 40,
    planShareUsedPct: 22,
    lastActivityAt: ago(6 * MIN),
  }),
  team("t_game", "Tower defense game", ["a_ada"], {
    goal: "A playable tower defense prototype with three enemy types and a wave editor.",
    planShareLimitPct: 30,
    planShareUsedPct: 14,
    localFolder: "~/dev/tower-defense",
    lastActivityAt: ago(12 * MIN),
  }),
  team("t_search", "Embedding search experiment", ["a_noor"], {
    goal: "Find out whether a smaller embedding model is good enough for the notes search.",
    priority: "low",
    budgetMonthlyUsd: 25,
    spentMonthUsd: 7.9,
    planShareUsedPct: 3,
    lastActivityAt: ago(2 * DAY),
  }),
  team("t_lisbon", "Trip to Lisbon", ["a_sol"], { lastActivityAt: ago(5 * HOUR), createdAt: ago(1 * DAY) }),
  team("t_harvest", "Harvest campaign", ["a_diego"], {
    goal: "Plan and draft the autumn harvest campaign for the tasting room.",
    projectId: "p_grv",
    priority: "low",
    planShareUsedPct: 2,
    lastActivityAt: ago(27 * HOUR),
  }),
  team("t_logo", "Logo ideas", ["a_iris"], { status: "parked", lastActivityAt: ago(11 * DAY), createdAt: ago(40 * DAY) }),
  team("t_tax", "Tax prep 2025", ["a_theo"], { status: "archived", lastActivityAt: ago(120 * DAY), createdAt: ago(200 * DAY) }),
];

const templates: TeamTemplate[] = [
  {
    id: "tpl_code",
    name: "Coding project",
    roles: [{ title: "Lead engineer", icon: "code" }],
    workerCap: 3,
  },
  {
    id: "tpl_office",
    name: "Personal office",
    roles: [
      { title: "Assistant", icon: "calendar" },
      { title: "Finance advisor", icon: "wallet" },
    ],
    workerCap: 1,
  },
];

// ---------- work ----------

function item(
  id: string,
  title: string,
  teamId: string,
  assigneeAgentId: string | null,
  status: WorkItem["status"],
  addedBy: WorkItem["addedBy"],
  hoursAgo: number,
): WorkItem {
  return { id, title, teamId, assigneeAgentId, addedBy, status, createdAt: ago((hoursAgo + 6) * HOUR), updatedAt: ago(hoursAgo * HOUR) };
}

const workItems: WorkItem[] = [
  item("w1", "Fix the checkout crash", "t_launch", "a_w_checkout", "blocked", "member", 2),
  item("w2", "Rebuild the pricing page", "t_launch", "a_w_pricing", "working", "member", 1),
  item("w3", "Prep the security review", "t_launch", "a_priya", "queued", "owner", 8),
  item("w4", "Write the launch copy", "t_launch", "a_w_copy", "done", "member", 26),
  item("w5", "Send the Acme follow-up", "t_personal", "a_jenny", "waiting", "owner", 20),
  item("w6", "Enemy pathfinding", "t_game", "a_w_path", "working", "member", 1),
  item("w7", "Sprite atlas pipeline", "t_game", "a_w_sprites", "working", "member", 0.5),
  item("w8", "Wave editor", "t_game", null, "queued", "member", 3),
  item("w9", "Benchmark three embedding models", "t_search", "a_w_bench", "done", "member", 50),
  item("w10", "Write up the findings", "t_search", "a_noor", "queued", "director", 46),
  item("w11", "Q3 harvest report", "t_harvest", "a_diego", "idea", "owner", 30),
  item("w12", "Review October spending", "t_personal", "a_marcus", "queued", "owner", 12),
];

const routines: Routine[] = [
  {
    id: "rt1",
    teamId: "t_personal",
    memberId: "a_jenny",
    name: "Morning inbox sweep",
    schedule: "Every weekday at 7:30",
    paused: false,
    lastRunAt: ago(18 * HOUR),
    nextRunAt: ahead(6 * HOUR),
  },
  {
    id: "rt2",
    teamId: "t_personal",
    memberId: "a_marcus",
    name: "Weekly money summary",
    schedule: "Mondays at 9:00",
    paused: false,
    lastRunAt: ago(4 * DAY),
    nextRunAt: ahead(3 * DAY),
  },
  {
    id: "rt3",
    teamId: "t_launch",
    memberId: "a_priya",
    name: "Nightly preview build check",
    schedule: "Every day at 2:00",
    paused: true,
    lastRunAt: ago(3 * DAY),
    nextRunAt: null,
  },
];

// ---------- approvals ----------

const cards: Card[] = [
  {
    id: "c_deploy",
    kind: "approval",
    teamId: "t_launch",
    agentId: "a_priya",
    raisedByAgentId: "a_w_checkout",
    action: "deploy",
    title: "Retry the staging deploy",
    summary: "The checkout fix is ready, but the last deploy to staging failed on a GitHub rate limit.",
    payload: "vercel deploy acme-web --target=staging",
    risk: "medium",
    status: "pending",
    edited: false,
    createdAt: ago(2 * HOUR),
    expiresAt: ahead(7 * DAY - 2 * HOUR),
    decidedAt: null,
    note: null,
  },
  {
    id: "c_email",
    kind: "draft_email",
    teamId: "t_personal",
    agentId: "a_jenny",
    raisedByAgentId: null,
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
    expiresAt: ahead(6 * DAY),
    decidedAt: null,
    note: null,
  },
  {
    id: "c_cross",
    kind: "approval",
    teamId: null,
    agentId: DIRECTOR_ID,
    raisedByAgentId: null,
    action: "cross_team",
    title: "Let Harvest campaign ask Acme launch site for something",
    summary: "Diego wants the colour palette Priya's team settled on. These two teams have never exchanged anything.",
    payload: "Harvest campaign -> Acme launch site: share the final colour palette file",
    risk: "low",
    status: "pending",
    edited: false,
    createdAt: ago(50 * MIN),
    expiresAt: ahead(7 * DAY - 50 * MIN),
    decidedAt: null,
    note: null,
  },
  {
    id: "c_push",
    kind: "approval",
    teamId: "t_launch",
    agentId: "a_priya",
    raisedByAgentId: "a_w_copy",
    action: "push",
    title: "Merge the launch copy into stage",
    summary: "The copy pull request passed review.",
    payload: "merge PR #42 (launch-copy) -> stage",
    risk: "medium",
    status: "approved",
    edited: false,
    createdAt: ago(28 * HOUR),
    expiresAt: ahead(6 * DAY),
    decidedAt: ago(26 * HOUR),
    note: null,
  },
];

const rules: Rule[] = [
  {
    id: "r1",
    teamId: "t_launch",
    action: "deploy",
    label: "Deploy previews to Vercel",
    uses: 14,
    createdAt: ago(9 * DAY),
  },
];

// ---------- threads ----------

const text = (
  id: string,
  threadId: string,
  author: "user" | "agent" | "director",
  agentId: string | null,
  body: string,
  msAgo: number,
): Message => ({ id, kind: "text", threadId, author, agentId, text: body, createdAt: ago(msAgo), streaming: false });

const tool = (id: string, threadId: string, name: string, summary: string, output: string, msAgo: number): Message => ({
  id,
  kind: "tool",
  threadId,
  agentId: threadId,
  call: { name, summary, status: "done", input: null, output },
  createdAt: ago(msAgo),
});

const cardMsg = (id: string, threadId: string, cardId: string, msAgo: number): Message => ({
  id,
  kind: "card",
  threadId,
  agentId: threadId,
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

const threads: Message[] = [
  text("m_d1", DIRECTOR_ID, "user", null, "What's stuck right now?", 3 * HOUR),
  text(
    "m_d2",
    DIRECTOR_ID,
    "agent",
    DIRECTOR_ID,
    "Two things are waiting on you. Acme launch site needs a staging deploy retried, and Jenny has a follow-up email drafted. The game and the search experiment are moving on their own.",
    3 * HOUR - MIN,
  ),
  text(
    "m_d3",
    DIRECTOR_ID,
    "agent",
    DIRECTOR_ID,
    "Harvest campaign wants something from Acme launch site. Those teams have never exchanged anything, so I need your say before I carry the request across.",
    50 * MIN,
  ),
  cardMsg("m_d4", DIRECTOR_ID, "c_cross", 50 * MIN),

  text("m_j1", "a_jenny", "user", null, "Draft a follow-up to Dana after Tuesday's call.", 21 * HOUR),
  tool("m_j2", "a_jenny", "read_calendar", "Checking Tuesday's meeting", "Acme sync, 45 min, 3 attendees", 21 * HOUR - MIN),
  tool("m_j3", "a_jenny", "search_mail", "Reading the last thread with Dana", "4 messages", 21 * HOUR - 2 * MIN),
  text("m_j4", "a_jenny", "agent", "a_jenny", "Here's a draft. It won't go anywhere until you send it.", 20 * HOUR),
  cardMsg("m_j5", "a_jenny", "c_email", 20 * HOUR),

  text("m_m1", "a_marcus", "user", null, "How did October look?", 13 * HOUR),
  tool("m_m2", "a_marcus", "read_transactions", "Reading October transactions", "212 transactions across 3 accounts", 13 * HOUR - MIN),
  text(
    "m_m3",
    "a_marcus",
    "agent",
    "a_marcus",
    "Spending was up 8% on September, almost all of it the annual hosting renewal. Subscriptions are flat. I've queued a fuller review and can walk through it whenever you like.",
    13 * HOUR - 2 * MIN,
  ),

  text("m_p1", "a_priya", "user", null, "Checkout is crashing on step 4. Can you sort it out, and get the pricing page rebuilt?", 6 * HOUR),
  text(
    "m_p2",
    "a_priya",
    "agent",
    "a_priya",
    "On it. I've split that into two items and put a worker on each so they run side by side.",
    6 * HOUR - MIN,
  ),
  event("m_p3", "a_priya", "Spawned worker Checkout fix", 5 * HOUR),
  event("m_p4", "a_priya", "Spawned worker Pricing table", 3 * HOUR),
  tool("m_p5", "a_priya", "shell", "Checkout fix ran the repro suite", "Step 4 fails: staging deploy is stale", 2.2 * HOUR),
  text(
    "m_p6",
    "a_priya",
    "agent",
    "a_priya",
    "The crash is fixed on the branch. It can't be verified until staging is redeployed, and the last deploy hit a rate limit, so that needs your approval.",
    2 * HOUR,
  ),
  cardMsg("m_p7", "a_priya", "c_deploy", 2 * HOUR),

  text("m_a1", "a_ada", "user", null, "Let's get enemies walking a path and sprites loading from an atlas.", 100 * MIN),
  text(
    "m_a2",
    "a_ada",
    "agent",
    "a_ada",
    "Two workers are on it in your local folder. Pathfinding has tests running now. I'll start the wave editor once one of them frees up.",
    95 * MIN,
  ),
  event("m_a3", "a_ada", "Spawned worker Enemy pathing", 90 * MIN),
  event("m_a4", "a_ada", "Spawned worker Sprite pipeline", 40 * MIN),

  text("m_n1", "a_noor", "user", null, "Is the small embedding model good enough for notes search?", 3 * DAY),
  event("m_n2", "a_noor", "Spawned worker Benchmark run", 3 * DAY - HOUR),
  event("m_n3", "a_noor", "Benchmark run finished and was archived", 2 * DAY, "good"),
  text(
    "m_n4",
    "a_noor",
    "agent",
    "a_noor",
    "Short answer: yes for notes under a page, no for long documents. The small model was within 2% on short notes and 11% worse on long ones. The numbers are in the workspace.",
    2 * DAY - MIN,
  ),

  text("m_s1", "a_sol", "user", null, "Thinking about Lisbon in March. Is that a good time to go?", 5 * HOUR),
  text(
    "m_s2",
    "a_sol",
    "agent",
    "a_sol",
    "March is a good shout. It's mild, around 17 degrees, and well before the summer crowds. Expect a few rainy days. Want me to sketch a four-day plan?",
    5 * HOUR - MIN,
  ),

  text("m_g1", "a_diego", "user", null, "Park the harvest report for now, we'll pick it up next week.", 27 * HOUR),
  text("m_g2", "a_diego", "agent", "a_diego", "Parked. It stays on the board as an idea until you say go.", 27 * HOUR - MIN),
];

// ---------- what teams hold ----------

const notes: Note[] = [
  {
    id: "n1",
    teamId: "t_launch",
    title: "Deploy rules",
    body: "Previews deploy without asking. Staging and production always ask. Never push to main.",
    authorAgentId: "a_priya",
    updatedAt: ago(9 * DAY),
  },
  {
    id: "n2",
    teamId: "t_launch",
    title: "Pricing decisions",
    body: "Three tiers. Annual billing shown by default. Enterprise has no price, just a contact link.",
    authorAgentId: "a_priya",
    updatedAt: ago(2 * DAY),
  },
  {
    id: "n3",
    teamId: "t_personal",
    title: "People",
    body: "Dana at Acme prefers short emails and Thursday afternoons.",
    authorAgentId: "a_jenny",
    updatedAt: ago(6 * DAY),
  },
  {
    id: "n4",
    teamId: "t_personal",
    title: "Accounts",
    body: "Three accounts linked: everyday, savings, business. Hosting renews every October.",
    authorAgentId: "a_marcus",
    updatedAt: ago(13 * HOUR),
  },
  {
    id: "n5",
    teamId: "t_game",
    title: "Scope",
    body: "Prototype only. Three enemy types, one map, a wave editor. No sound yet.",
    authorAgentId: "a_ada",
    updatedAt: ago(4 * DAY),
  },
  {
    id: "n6",
    teamId: "t_search",
    title: "Result",
    body: "Small model is fine for notes under a page. Long documents need the larger one.",
    authorAgentId: "a_noor",
    updatedAt: ago(2 * DAY),
  },
];

const file = (id: string, teamId: string, path: string, sizeBytes: number, byAgentId: string | null, hoursAgo: number): FileEntry => ({
  id,
  teamId,
  path,
  sizeBytes,
  byAgentId,
  updatedAt: ago(hoursAgo * HOUR),
});

const files: FileEntry[] = [
  file("fl1", "t_launch", "app/checkout/step-4.tsx", 4_812, "a_w_checkout", 2.3),
  file("fl2", "t_launch", "app/pricing/page.tsx", 7_240, "a_w_pricing", 1),
  file("fl3", "t_launch", "content/launch-copy.md", 3_105, "a_w_copy", 26),
  file("fl4", "t_launch", "docs/security-review.md", 1_480, "a_priya", 8),
  file("fl5", "t_game", "src/pathing/astar.ts", 5_660, "a_w_path", 1.2),
  file("fl6", "t_game", "src/sprites/atlas.ts", 2_210, "a_w_sprites", 0.5),
  file("fl7", "t_game", "docs/scope.md", 890, "a_ada", 96),
  file("fl8", "t_search", "results/benchmark.csv", 18_400, "a_w_bench", 49),
  file("fl9", "t_search", "results/summary.md", 2_050, "a_noor", 47),
  file("fl10", "t_personal", "money/october-review.md", 3_320, "a_marcus", 13),
  file("fl11", "t_harvest", "campaign/outline.md", 1_640, "a_diego", 30),
];

const connections: Connection[] = [
  { id: "cn_gmail", kind: "gmail", label: "Gmail", account: "you@example.com", status: "connected", teamIds: ["t_personal"] },
  { id: "cn_cal", kind: "calendar", label: "Google Calendar", account: "you@example.com", status: "connected", teamIds: ["t_personal"] },
  { id: "cn_bank", kind: "bank", label: "Bank accounts", account: "3 accounts linked", status: "connected", teamIds: ["t_personal"] },
  { id: "cn_gh", kind: "github", label: "GitHub", account: "your-handle", status: "connected", teamIds: ["t_launch", "t_game"] },
  { id: "cn_vercel", kind: "vercel", label: "Vercel", account: "acme team", status: "connected", teamIds: ["t_launch"] },
  { id: "cn_drive", kind: "drive", label: "Google Drive", account: "you@example.com", status: "connected", teamIds: ["t_harvest"] },
  { id: "cn_slack", kind: "slack", label: "Slack", account: "Golden Road workspace", status: "needs_sign_in", teamIds: ["t_harvest"] },
  { id: "cn_discord", kind: "discord", label: "Discord", account: "not connected to any team", status: "connected", teamIds: [] },
  { id: "cn_cf", kind: "cloudflare", label: "Cloudflare", account: "personal", status: "connected", teamIds: [] },
  { id: "cn_do", kind: "digitalocean", label: "DigitalOcean", account: "personal", status: "connected", teamIds: [] },
  { id: "cn_imap", kind: "imap", label: "Mailbox (IMAP)", account: "hello@yourdomain.example", status: "connected", teamIds: [] },
  { id: "cn_web", kind: "browser", label: "Web browsing and search", account: "built in", status: "connected", teamIds: ["t_personal", "t_launch", "t_game", "t_search", "t_lisbon", "t_harvest"] },
  { id: "cn_mcp", kind: "mcp", label: "Design tokens server", account: "your own tool server", status: "connected", teamIds: ["t_launch"] },
];

const act = (id: string, hoursAgo: number, kind: ActivityEntry["kind"], actor: string, teamId: string | null, body: string): ActivityEntry => ({
  id,
  at: ago(hoursAgo * HOUR),
  kind,
  actor,
  teamId,
  text: body,
});

const activity: ActivityEntry[] = [
  act("ac1", 0.8, "cross_team", "Director", null, "Asked to carry a request from Harvest campaign to Acme launch site"),
  act("ac2", 1, "action", "Pricing table", "t_launch", "Committed to branch pricing-page"),
  act("ac3", 2, "approval", "Checkout fix", "t_launch", "Asked to retry the staging deploy"),
  act("ac4", 3, "team", "Priya", "t_launch", "Spawned worker Pricing table"),
  act("ac5", 5, "team", "Priya", "t_launch", "Spawned worker Checkout fix"),
  act("ac6", 9, "rule", "Priya", "t_launch", "Deployed a preview under the rule Deploy previews to Vercel"),
  act("ac7", 20, "approval", "Jenny", "t_personal", "Drafted an email to dana@acme.example"),
  act("ac8", 26, "approval", "You", "t_launch", "Approved: merge the launch copy into stage"),
  act("ac9", 27, "director", "Director", "t_harvest", "Left Harvest campaign alone: you parked its only item"),
  act("ac10", 48, "team", "Noor", "t_search", "Archived worker Benchmark run"),
  act("ac11", 264, "team", "Director", "t_logo", "Parked Logo ideas after 7 idle days"),
];

function seedUsage(): UsageRow[] {
  const perDay: [string, string, string, number, number][] = [
    ["t_launch", "a_priya", "claude-opus-5-5", 0, 1.4],
    ["t_launch", "a_priya", "gpt-5.2", 3.1, 0],
    ["t_game", "a_ada", "claude-sonnet-5-5", 0, 1.1],
    ["t_personal", "a_jenny", "claude-sonnet-5-5", 0, 0.35],
    ["t_personal", "a_marcus", "claude-sonnet-5-5", 0, 0.15],
    ["t_search", "a_noor", "gpt-5.2", 0.7, 0.2],
    ["t_harvest", "a_diego", "claude-haiku-5-5", 0, 0.15],
  ];
  const rows: UsageRow[] = [];
  for (let day = 13; day >= 0; day -= 1) {
    const date = new Date(t0 - day * DAY).toISOString().slice(0, 10);
    perDay.forEach(([teamId, memberId, model, usd, pct], index) => {
      // A fixed wobble so the chart isn't flat and doesn't change between loads.
      const wobble = 0.55 + (((day * 7 + index * 13) % 10) / 10) * 0.9;
      rows.push({
        date,
        teamId,
        memberId,
        model,
        payPerUseUsd: Math.round(usd * wobble * 100) / 100,
        planSharePct: Math.round(pct * wobble * 100) / 100,
      });
    });
  }
  return rows;
}

// ---------- director ----------

const directorLog: DirectorLogEntry[] = [
  {
    id: "dl3",
    at: ago(50 * MIN),
    threadLabel: "Harvest campaign",
    action: "escalated",
    reason: "Wants a file from Acme launch site. First request between these teams, so it needs you.",
  },
  {
    id: "dl2",
    at: ago(95 * MIN),
    threadLabel: "Personal · Jenny",
    action: "escalated",
    reason: "The Acme follow-up draft has been waiting on you since yesterday.",
  },
  {
    id: "dl1",
    at: ago(96 * MIN),
    threadLabel: "Acme launch site · Priya",
    action: "checked",
    reason: "A worker is blocked on a deploy retry. The card is already with you.",
  },
];

const LEARNING_TEXTS: [string, string][] = [
  ["Retry a failed preview deploy once before asking. Never retry staging or production.", "Acme launch site"],
  ["Emails to clients always wait for me, however small the change.", "Personal"],
  ["Ideas older than two days get queued, not left sitting.", "Harvest campaign"],
  ["Don't nudge a member that reported progress in the last hour.", "Acme launch site"],
  ["Anything that spends more than $20 needs my approval first.", "Embedding search experiment"],
  ["Golden Road copy says guests or customers.", "Harvest campaign"],
  ["Calendar holds are fine to place. Sending invites is not.", "Personal"],
  ["If two teams are blocked on the same thing, tell me once.", "Acme launch site"],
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
    scope: "all",
    scopeProjectIds: [],
    offerOpenThread: true,
    role: [
      "You are the Director.",
      "You keep every team moving on work the owner already asked for.",
      "",
      "On each ping you get the stopped teams in your focus. Pick the ones that matter most, read them, and either unblock the member, retry what failed, or leave it for the owner with a reason.",
      "",
      "Talk to members only, never to their workers. Never decide an approval card. Carry requests between teams, and ask first when two teams have never exchanged anything.",
    ].join("\n"),
    pingMessage: DEFAULT_PING_MESSAGE,
    autoCompact: true,
    autoCompactPct: 70,
    limitGuard: "off",
  },
  status: {
    nextPingAt: null,
    lastPingAt: ago(50 * MIN),
    lastPingSummary: "Woke to pick from 3 stopped teams",
    tokenUsageWeekPct: 12,
  },
  learnings: LEARNING_TEXTS.map(([learning, source], index) => ({
    id: `l${index + 1}`,
    text: learning,
    source,
    createdAt: ago((index + 2) * 9 * HOUR),
  })),
};

const workspace: Workspace = {
  stopped: false,
  workerCapGlobal: 8,
  budgetMonthlyUsd: 300,
  planShareLimitPct: 90,
  parkAfterIdleDays: 7,
  cardExpiryDays: 7,
  profile: {
    name: "Matt",
    timeZone: "America/New_York",
    writingStyle: "Plain and direct. Short sentences. No filler.",
    standingRules: "Nothing is sent, spent, deployed or deleted without my approval unless I've set a rule for it.",
  },
};

export function seedSnapshot(): Snapshot {
  const usage = seedUsage();
  // Team totals come from the usage rows, so the team page and the usage page agree.
  const teamsWithUsage = teams.map((t) => {
    const rows = usage.filter((row) => row.teamId === t.id);
    return {
      ...t,
      spentMonthUsd: Math.round(rows.reduce((sum, row) => sum + row.payPerUseUsd, 0) * 100) / 100,
      planShareUsedPct: Math.round(rows.reduce((sum, row) => sum + row.planSharePct, 0) * 10) / 10,
    };
  });
  // Deep copy so a second backend never shares arrays with the first.
  return structuredClone({
    workspace,
    director,
    projects,
    teams: teamsWithUsage,
    agents,
    templates,
    workItems,
    routines,
    cards,
    rules,
    threads,
    notes,
    files,
    connections,
    activity,
    usage,
    directorLog,
  });
}
