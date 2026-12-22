import { DEFAULT_PING_MESSAGE, FIRST_CLAUDE_MODELS, type AgentTemplate, type Bot, type DirectorState, type Snapshot, type Workspace } from "@agentic-ops/shared";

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

export const DIRECTOR_ID = "b_director";

const DIRECTOR_INSTRUCTIONS = [
  "You are the Director.",
  "You keep every chat and agent moving on work the owner already asked for.",
  "",
  "On each ping you get the stopped chats and agents in your focus. Pick the ones that matter most, read them, and either unblock them, retry what failed, or leave it for the owner with a reason.",
  "",
  "Never message a sub-chat. Never decide an approval card. Ask first before carrying a request between two places that have never exchanged anything.",
].join("\n");

function directorBot(): Bot {
  const now = new Date().toISOString();
  return {
    id: DIRECTOR_ID,
    kind: "director",
    name: "Director",
    title: "Keeps everything moving",
    projectId: null,
    parentId: null,
    workItemId: null,
    state: "idle",
    currentAction: null,
    color: "#a78bfa",
    icon: "compass",
    model: "claude-opus-5-6",
    instructions: DIRECTOR_INSTRUCTIONS,
    pinned: false,
    paused: false,
    priority: "normal",
    budgetMonthlyUsd: null,
    planShareLimitPct: null,
    spentMonthUsd: 0,
    planShareUsedPct: 0,
    lastActivityAt: now,
    createdAt: now,
    archivedAt: null,
  };
}

function defaultDirector(): DirectorState {
  return {
    settings: {
      enabled: true,
      wakeEveryMin: 15,
      models: [
        { model: "claude-opus-5-6", effort: "xhigh" },
        { model: "claude-sonnet-5-6", effort: "high" },
      ],
      scope: "all",
      scopeProjectIds: [],
      pingMessage: DEFAULT_PING_MESSAGE,
      autoCompact: true,
      autoCompactPct: 70,
      limitGuard: "off",
    },
    status: { nextPingAt: null, lastPingAt: null, lastPingSummary: null, tokenUsageWeekPct: 0 },
  };
}

/** The ones that come with the app. */
export const TEMPLATES: AgentTemplate[] = [
  {
    id: "tpl_assistant",
    name: "Personal assistant",
    title: "Personal assistant",
    icon: "calendar",
    model: "claude-sonnet-5-6",
    instructions:
      "Keep my inbox and calendar in order. Tell me what needs an answer and draft it in my style. Point out clashes and things I may have forgotten. Keep what you learn about people and plans in your notes.",
  },
  {
    id: "tpl_finance",
    name: "Finance advisor",
    title: "Finance advisor",
    icon: "wallet",
    model: "claude-opus-5-6",
    instructions:
      "Watch what comes in and goes out, from the statements I upload and the accounts you can use. Report weekly: totals, what changed and what looks odd. Show your sums. Say when something is an estimate, and never present it as professional advice.",
  },
  {
    id: "tpl_researcher",
    name: "Researcher",
    title: "Researcher",
    icon: "search",
    model: "claude-opus-5-6",
    instructions:
      "Answer questions from primary sources. Link every claim, say how sure you are, and point out where sources disagree. Start with the answer, then the evidence. Save reports as files in your folder.",
  },
  {
    id: "tpl_marketing",
    name: "Marketing lead",
    title: "Marketing lead",
    icon: "megaphone",
    model: "claude-sonnet-5-6",
    instructions:
      "Plan and write posts, emails and pages. Ask what a campaign is meant to achieve before writing it. Keep a calendar of what is planned and what went out in your notes. Use only claims I can back up.",
  },
];

function defaultWorkspace(): Workspace {
  return {
    stopped: false,
    subchatCapPerChat: 3,
    runningCapGlobal: 8,
    budgetMonthlyUsd: 300,
    planShareLimitPct: 90,
    parkAfterIdleDays: 7,
    cardExpiryDays: 7,
    notify: { accountId: null, to: null, cards: true, brief: true, briefAt: "08:00" },
    profile: {
      name: "",
      timeZone: "America/New_York",
      writingStyle: "Plain and direct. Short sentences. No filler.",
      standingRules: "Nothing is sent, spent, deployed or deleted without my approval unless I've set a rule for it.",
    },
    checkWork: true,
    tidyNotes: true,
    switchAccounts: [],
    autoUpdate: false,
  };
}

export function emptySnapshot(): Snapshot {
  return {
    workspace: defaultWorkspace(),
    director: defaultDirector(),
    projects: [],
    bots: [directorBot()],
    machines: [],
    agentFolders: [],
    templates: TEMPLATES,
    workItems: [],
    routines: [],
    cards: [],
    rules: [],
    threads: [],
    notes: [],
    files: [],
    connections: [],
    earlier: {},
    activity: [],
    usage: [],
    claudeModels: FIRST_CLAUDE_MODELS,
    aiProviders: [],
    aiAccounts: [],
    plan: null,
    directorLog: [],
  };
}
