import type {
  ActivityEntry,
  Bot,
  BotIcon,
  BotState,
  Card,
  CardAction,
  CreateAgentInput,
  CreateProjectInput,
  CreateRoutineInput,
  DecideCardOptions,
  DirectorLogEntry,
  DirectorSettings,
  Message,
  OpsBackend,
  OpsEvent,
  Project,
  Snapshot,
  StartChatInput,
  Upload,
  WorkItem,
  WorkStatus,
} from "@agentic-ops/shared";
import { applyEvents, CONNECTION_KINDS, fileViewOf, withFirst } from "@agentic-ops/shared";
import { DIRECTOR_ID, PALETTE, seedSnapshot } from "./seed";

let seq = 0;
const nid = (prefix: string) => `${prefix}_${(++seq).toString(36)}${Date.now().toString(36).slice(-3)}`;
const nowIso = () => new Date().toISOString();
const DAY = 24 * 3_600_000;
const CHAT_MODEL = "claude-opus-5-6";
const SUBCHAT_MODEL = "claude-sonnet-5-6";

const colorAt = (index: number) => PALETTE[index % PALETTE.length] ?? "#7c83f5";

const TRAILING = new Set(["a", "an", "the", "for", "with", "to", "of", "and", "in", "on", "at", "my", "our", "that", "from"]);

function titleFrom(message: string): string {
  const words = message
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);
  // Don't end a name on a dangling "for" or "the".
  while (words.length > 1 && TRAILING.has((words[words.length - 1] ?? "").toLowerCase())) words.pop();
  const joined = words.join(" ");
  return joined ? joined.charAt(0).toUpperCase() + joined.slice(1) : "New chat";
}

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function iconFor(role: string): BotIcon {
  const r = role.toLowerCase();
  if (/financ|money|book|tax/.test(r)) return "wallet";
  if (/assist|calendar|schedul/.test(r)) return "calendar";
  if (/writ|editor|newsletter|design/.test(r)) return "pen";
  if (/market|campaign|social/.test(r)) return "megaphone";
  if (/research|scien/.test(r)) return "search";
  if (/travel|trip/.test(r)) return "plane";
  if (/engineer|develop|code/.test(r)) return "code-xml";
  if (/secur/.test(r)) return "shield-check";
  return "sparkles";
}

function chunkWords(text: string, wordsPerChunk: number): string[] {
  const words = text.split(/(\s+)/);
  const chunks: string[] = [];
  let current = "";
  let count = 0;
  for (const word of words) {
    current += word;
    if (!/^\s+$/.test(word)) count += 1;
    if (count >= wordsPerChunk) {
      chunks.push(current);
      current = "";
      count = 0;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

const WORK_WORDS = /\b(build|fix|make|write|draft|research|find|plan|design|implement|add|create|set up|refactor|test|compare)\b/;
const NEW_PROJECT = /\b(start|new|create|spin up|set up)\b[^.?!]{0,30}?\bproject\b/i;

/** A message that lists several jobs becomes one sub-chat for each. */
function partsOf(text: string): string[] {
  const parts = text
    .split(/[;,\n]|\.\s|\band\b|\bthen\b/i)
    .map((p) => p.trim())
    .filter((p) => WORK_WORDS.test(p.toLowerCase()));
  return parts.length > 1 ? parts : [text];
}

interface Crossing {
  chatId: string;
  agentId: string;
  requests: string[];
}

export function createMockBackend(): OpsBackend {
  let snap: Snapshot = seedSnapshot();
  const listeners = new Set<(events: OpsEvent[]) => void>();
  /** Timers by the bot whose turn they belong to, so a turn can be stopped. */
  const timers = new Map<string, Set<ReturnType<typeof setTimeout>>>();
  const queued = new Map<string, string[]>();
  /** Pending crossing cards, and the pairs the owner has already let across. */
  const crossings = new Map<string, Crossing>();
  const crossed = new Set<string>();
  let pingTimer: ReturnType<typeof setTimeout> | null = null;
  let lastScanSignature = "";

  function emit(...events: OpsEvent[]) {
    snap = applyEvents(snap, events);
    for (const listener of listeners) listener(events);
  }

  function after(owner: string, ms: number, fn: () => void) {
    const set = timers.get(owner) ?? new Set();
    timers.set(owner, set);
    const timer = setTimeout(() => {
      set.delete(timer);
      fn();
    }, ms);
    set.add(timer);
  }

  function clearTimers(owner: string) {
    for (const timer of timers.get(owner) ?? []) clearTimeout(timer);
    timers.delete(owner);
  }

  const busy = (botId: string) => (timers.get(botId)?.size ?? 0) > 0;

  const botById = (id: string | null | undefined) => (id ? snap.bots.find((b) => b.id === id) : undefined);
  const projectById = (id: string | null | undefined) => (id ? snap.projects.find((p) => p.id === id) : undefined);
  const directorName = () => botById(DIRECTOR_ID)?.name ?? "Director";
  const liveSubchats = (chatId?: string) =>
    snap.bots.filter((b) => b.kind === "subchat" && !b.archivedAt && (!chatId || b.parentId === chatId));
  const pendingOwn = (botId: string) =>
    snap.cards.some((c) => c.status === "pending" && c.botId === botId && !c.raisedById);

  function setState(botId: string, state: BotState, currentAction: string | null) {
    emit({ type: "bot_state", botId, state, currentAction });
  }

  function touch(botId: string | null, projectId: string | null = botById(botId)?.projectId ?? null) {
    const at = nowIso();
    const bot = botById(botId);
    if (bot) emit({ type: "bot_upsert", bot: { ...bot, lastActivityAt: at } });
    const parent = botById(bot?.parentId);
    if (parent) emit({ type: "bot_upsert", bot: { ...parent, lastActivityAt: at } });
    const project = projectById(projectId);
    if (project) emit({ type: "project_upsert", project: { ...project, lastActivityAt: at } });
  }

  function record(kind: ActivityEntry["kind"], actor: string, projectId: string | null, botId: string | null, text: string) {
    emit({ type: "activity", entry: { id: nid("ac"), at: nowIso(), kind, actor, projectId, botId, text } });
  }

  function post(message: Message) {
    emit({ type: "message_upsert", message });
  }

  function say(threadId: string, author: "user" | "bot" | "director", botId: string | null, text: string, uploads: Upload[] = []) {
    const files = uploads.map((file) => ({ ...file, view: fileViewOf(file.name), path: `uploads/${file.name}` }));
    post({ id: nid("m"), kind: "text", threadId, author, botId, text, ...(files.length && { files }), createdAt: nowIso(), streaming: false });
  }

  function eventMessage(threadId: string, text: string, tone: "muted" | "good" | "warn" = "muted") {
    post({ id: nid("m"), kind: "event", threadId, text, tone, createdAt: nowIso() });
  }

  function toolMessage(botId: string, name: string, summary: string, output: string) {
    const base = { id: nid("m"), kind: "tool" as const, threadId: botId, botId, createdAt: nowIso() };
    post({ ...base, call: { name, summary, status: "running", input: null, output: null } });
    after(botId, 700, () => post({ ...base, call: { name, summary, status: "done", input: null, output } }));
  }

  /** Why a bot can't run right now, or null when it can. */
  function holdReason(bot: Bot): string | null {
    const project = projectById(bot.projectId);
    if (bot.archivedAt || project?.status === "archived") return "This is archived and read-only. Reopen it to carry on.";
    if (snap.workspace.stopped) return "Everything is stopped. This will be picked up when you resume.";
    if (bot.paused) return "This is paused. It will pick this up when you resume it.";
    if (project?.paused) return "This project is paused. It will pick this up when you resume it.";
    if (project?.localOffline) return `${project.localMachine?.name ?? "Your computer"} is offline. This waits until it is back.`;
    return null;
  }

  function enqueue(botId: string, text: string) {
    queued.set(botId, [...(queued.get(botId) ?? []), text]);
  }

  function drain(botId: string) {
    const bot = botById(botId);
    if (!bot || holdReason(bot)) return;
    const next = queued.get(botId)?.shift();
    if (next) after(botId, 400, () => runTurn(botId, next));
  }

  function finishTurn(botId: string) {
    if (botId !== DIRECTOR_ID && pendingOwn(botId)) setState(botId, "waiting", "Waiting on you");
    else setState(botId, "idle", null);
    drain(botId);
  }

  function stream(botId: string, body: string, then?: () => void) {
    const messageId = nid("m");
    const base: Message = {
      id: messageId,
      kind: "text",
      threadId: botId,
      author: "bot",
      botId,
      text: "",
      createdAt: nowIso(),
      streaming: true,
    };
    post(base);
    setState(botId, "working", "Writing a reply");
    const chunks = chunkWords(body, 6);
    chunks.forEach((chunk, index) => {
      after(botId, 30 + index * 30, () => {
        emit({ type: "text_delta", messageId, text: chunk });
        if (index === chunks.length - 1) {
          post({ ...base, text: body, streaming: false });
          then?.();
          finishTurn(botId);
        }
      });
    });
  }

  /** Close off whatever a cut-off turn left half done. */
  function settleThread(botId: string) {
    for (const message of snap.threads.filter((m) => m.threadId === botId)) {
      if (message.kind === "text" && message.streaming) post({ ...message, streaming: false });
      if (message.kind === "tool" && message.call.status === "running") {
        post({ ...message, call: { ...message.call, status: "error", output: "Cut off" } });
      }
    }
  }

  // ---------- freezing ----------

  /** What each bot was doing when it was paused or stopped, so resuming puts it back. */
  const frozen = new Map<string, { state: BotState; currentAction: string | null }>();
  /** Sub-chats started at runtime finish on a timer, which has to be re-armed after a resume. */
  const selfFinishing = new Set<string>();

  function freeze(bots: Bot[], label: string) {
    for (const { id } of bots) {
      const running = busy(id);
      clearTimers(id);
      if (running) settleThread(id);
      const bot = botById(id);
      if (!bot || (bot.state !== "thinking" && bot.state !== "working")) continue;
      if (!frozen.has(id)) frozen.set(id, { state: bot.state, currentAction: bot.currentAction });
      setState(id, "idle", label);
    }
  }

  function thaw(bots: Bot[]) {
    for (const { id } of bots) {
      const bot = botById(id);
      if (!bot || holdReason(bot)) continue;
      const before = frozen.get(id);
      frozen.delete(id);
      if (bot.kind === "subchat") {
        if (before) setState(id, before.state, before.currentAction);
        if (selfFinishing.has(id) && bot.state !== "blocked") after(id, 6000, () => finishSubchat(id));
      } else {
        // A turn was cut off, so it comes back idle and ready.
        if (before) setState(id, "idle", null);
        drain(id);
      }
    }
    startQueued();
  }

  /** A chat and its live sub-chats, or just the bot. */
  const family = (bot: Bot) => [bot, ...(bot.kind === "chat" ? liveSubchats(bot.id) : [])];

  // ---------- cards ----------

  const expiry = () => new Date(Date.now() + snap.workspace.cardExpiryDays * DAY).toISOString();

  function showCard(card: Card) {
    emit({ type: "card_upsert", card });
    post({ id: nid("m"), kind: "card", threadId: card.botId, botId: card.botId, cardId: card.id, createdAt: nowIso() });
  }

  /** An agent's card belongs to the agent; anything else belongs to its project. */
  function ruleScope(botId: string, projectId: string | null) {
    return botById(botId)?.kind === "agent" ? { projectId: null, agentId: botId } : { projectId, agentId: null };
  }

  /** Raises a card, unless a standing rule already allows this kind of card here. */
  function askApproval(
    bot: Bot,
    action: CardAction,
    title: string,
    summary: string,
    payload: string,
    risk: "low" | "medium" | "high",
    raisedBy: Bot | null,
    onAllowed: () => void,
  ): boolean {
    const scope = ruleScope(bot.id, bot.projectId);
    const rule = snap.rules.find(
      (r) => r.action === action && r.label === title && r.projectId === scope.projectId && r.agentId === scope.agentId,
    );
    if (rule) {
      emit({ type: "rule_upsert", rule: { ...rule, uses: rule.uses + 1 } });
      eventMessage(bot.id, `Allowed by your rule: ${rule.label}`, "good");
      record("rule", (raisedBy ?? bot).name, bot.projectId, bot.id, `${title} ran under the rule ${rule.label}`);
      onAllowed();
      return false;
    }
    showCard({
      id: nid("k"),
      kind: "approval",
      projectId: bot.projectId,
      botId: bot.id,
      raisedById: raisedBy?.id ?? null,
      action,
      title,
      summary,
      payload,
      risk,
      status: "pending",
      edited: false,
      createdAt: nowIso(),
      expiresAt: expiry(),
      decidedAt: null,
      note: null,
    });
    record("approval", (raisedBy ?? bot).name, bot.projectId, bot.id, `Asked: ${title}`);
    return true;
  }

  // ---------- sub-chats ----------

  function hasRoom(chatId: string): boolean {
    const running = snap.bots.filter(
      (b) =>
        !b.archivedAt &&
        (b.kind === "subchat" || (b.kind === "chat" && (b.state === "working" || b.state === "thinking"))),
    ).length;
    return liveSubchats(chatId).length < snap.workspace.subchatCapPerChat && running < snap.workspace.runningCapGlobal;
  }

  function finishSubchat(id: string) {
    const sub = botById(id);
    if (!sub || sub.archivedAt) return;
    selfFinishing.delete(id);
    const workItem = snap.workItems.find((w) => w.id === sub.workItemId);
    if (workItem) emit({ type: "work_item_upsert", item: { ...workItem, status: "done", updatedAt: nowIso() } });
    emit({ type: "bot_upsert", bot: { ...sub, state: "done", currentAction: null, archivedAt: nowIso() } });
    emit({
      type: "file_upsert",
      file: {
        id: nid("fl"),
        projectId: sub.projectId,
        botId: null,
        path: `work/${sub.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`,
        sizeBytes: 1_200 + Math.round(Math.random() * 4_000),
        byId: sub.id,
        updatedAt: nowIso(),
      },
    });
    const chat = botById(sub.parentId);
    if (chat) {
      eventMessage(chat.id, `${sub.name} finished and was archived`, "good");
      record("action", chat.name, chat.projectId, chat.id, `Finished sub-chat ${sub.name}`);
    }
    touch(chat?.id ?? null, sub.projectId);
    startQueued();
  }

  function workSubchat(id: string) {
    const sub = botById(id);
    const chat = botById(sub?.parentId);
    if (!sub || !chat) return;
    setState(id, "working", "Working through the item");
    toolMessage(id, "read_file", "Reading the files involved", "Found what it needs");
    const lower = sub.name.toLowerCase();
    const risky = /\b(delete|remove|clean up)\b/.test(lower)
      ? { action: "delete" as const, title: "Delete files", payload: "rm -r build/old", risk: "high" as const }
      : /\b(push|test)\b/.test(lower)
        ? { action: "push" as const, title: "Push to a protected branch", payload: "git push origin main", risk: "medium" as const }
        : null;
    after(id, 3000, () => {
      if (!risky) {
        after(id, 4000, () => finishSubchat(id));
        return;
      }
      const asked = askApproval(
        chat,
        risky.action,
        risky.title,
        `${sub.name} needs this to finish.`,
        risky.payload,
        risky.risk,
        sub,
        () => after(id, 3000, () => finishSubchat(id)),
      );
      if (!asked) return;
      setState(id, "blocked", "Waiting on your approval");
      const workItem = snap.workItems.find((w) => w.id === sub.workItemId);
      if (workItem) emit({ type: "work_item_upsert", item: { ...workItem, status: "blocked", updatedAt: nowIso() } });
    });
  }

  function launch(chat: Bot, item: WorkItem) {
    const id = nid("s");
    const sub: Bot = {
      id,
      kind: "subchat",
      name: short(item.title, 26),
      title: item.title,
      projectId: chat.projectId,
      parentId: chat.id,
      workItemId: item.id,
      state: "thinking",
      currentAction: "Reading the brief",
      color: chat.color,
      icon: "wrench",
      model: SUBCHAT_MODEL,
      instructions: "",
      pinned: false,
      paused: false,
      priority: "normal",
      budgetMonthlyUsd: null,
      planShareLimitPct: null,
      spentMonthUsd: 0,
      planShareUsedPct: 0,
      lastActivityAt: nowIso(),
      createdAt: nowIso(),
      archivedAt: null,
    };
    emit({ type: "bot_upsert", bot: sub });
    emit({ type: "work_item_upsert", item: { ...item, assigneeId: id, status: "working", updatedAt: nowIso() } });
    eventMessage(chat.id, `Started sub-chat ${sub.name}`);
    record("action", chat.name, chat.projectId, chat.id, `Started sub-chat ${sub.name}`);
    selfFinishing.add(id);
    after(id, 1800, () => workSubchat(id));
  }

  /** Returns false when the caps are full and the item was queued on the board. */
  function startSubchat(chat: Bot, title: string): boolean {
    const item: WorkItem = {
      id: nid("w"),
      title,
      projectId: chat.projectId,
      assigneeId: chat.id,
      addedBy: "chat",
      status: "queued",
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    emit({ type: "work_item_upsert", item });
    if (!hasRoom(chat.id)) {
      eventMessage(chat.id, `At the sub-chat cap, so "${title}" is queued on the board`, "warn");
      return false;
    }
    launch(chat, item);
    return true;
  }

  function startQueued() {
    for (const item of snap.workItems.filter((w) => w.status === "queued" && w.addedBy === "chat")) {
      const chat = botById(item.assigneeId);
      if (chat?.kind === "chat" && !holdReason(chat) && hasRoom(chat.id)) launch(chat, item);
    }
  }

  // ---------- turns ----------

  function botTurn(bot: Bot, text: string) {
    const id = bot.id;
    const lower = text.toLowerCase();
    const project = projectById(bot.projectId);
    setState(id, "thinking", "Reading your message");

    if (/\b(email|reply to|write to)\b/.test(lower)) {
      after(id, 600, () => toolMessage(id, "search_mail", "Reading the recent thread", "3 messages"));
      after(id, 1900, () =>
        stream(id, "Here's a draft. It won't go anywhere until you send it.", () => {
          showCard({
            id: nid("k"),
            kind: "draft_email",
            projectId: bot.projectId,
            botId: id,
            raisedById: null,
            action: "message",
            title: "Draft email",
            summary: "Drafted from your last message.",
            from: "you@example.com",
            to: "someone@example.com",
            subject: titleFrom(text),
            body: `Hi,\n\n${text}\n\n${snap.workspace.profile.name}`,
            status: "pending",
            edited: false,
            createdAt: nowIso(),
            expiresAt: expiry(),
            decidedAt: null,
            note: null,
          });
          record("approval", bot.name, bot.projectId, id, "Asked: Draft email");
        }),
      );
      return;
    }

    if (/\b(deploy|publish|release)\b/.test(lower)) {
      after(id, 600, () => toolMessage(id, "shell", "Checking the build", "Build passed"));
      after(id, 1900, () =>
        stream(id, "The build is green. Deploying needs your say.", () => {
          askApproval(
            bot,
            "deploy",
            "Deploy to production",
            "The build passed and is ready to go out.",
            `deploy ${(project?.name ?? bot.name).toLowerCase().replace(/\s+/g, "-")} --prod`,
            "high",
            null,
            () => eventMessage(id, "Deployed.", "good"),
          );
        }),
      );
      return;
    }

    if (/\b(pay|transfer|buy|purchase)\b/.test(lower)) {
      after(id, 600, () => toolMessage(id, "read_transactions", "Checking balances", "Enough to cover it"));
      after(id, 1900, () =>
        stream(id, "I can set that up. Moving money always comes to you first.", () => {
          askApproval(bot, "spend", "Make a payment", "Requested in chat.", `payment: ${text.slice(0, 80)}`, "high", null, () =>
            eventMessage(id, "Payment sent.", "good"),
          );
        }),
      );
      return;
    }

    if (bot.kind === "chat" && WORK_WORDS.test(lower)) {
      after(id, 600, () => toolMessage(id, "read_file", "Checking the workspace", "Workspace is clean"));
      after(id, 1700, () => {
        const current = botById(id);
        if (!current) return;
        const parts = partsOf(text);
        const started = parts.filter((part) => startSubchat(current, titleFrom(part))).length;
        const waiting = parts.length - started;
        stream(
          id,
          [
            started ? `I've started ${started === 1 ? "a sub-chat" : `${started} sub-chats`} on that. I'll tell you when the work is done.` : "",
            waiting
              ? `We're at the sub-chat cap, so ${waiting === 1 ? "one item is" : `${waiting} items are`} queued on the board until a slot frees up.`
              : "",
          ]
            .filter(Boolean)
            .join(" "),
        );
      });
      return;
    }

    const source = bot.kind === "agent" ? "my memory" : project ? "the project's notes" : "my notes";
    after(id, 500, () => toolMessage(id, "search_notes", `Checking ${source}`, "2 notes matched"));
    after(id, 1700, () => stream(id, `Got it. I've checked ${source} and I'm happy to take that further. Tell me what you'd like done.`));
  }

  function directorTurn(text: string) {
    const id = DIRECTOR_ID;
    setState(id, "thinking", "Reading every project's state");
    if (NEW_PROJECT.test(text)) {
      after(id, 600, () => toolMessage(id, "create_project", "Setting up the project", "Project created"));
      after(id, 1700, () => startProjectFor(text));
      return;
    }
    const active = snap.projects.filter((p) => p.status === "active");
    after(id, 500, () => toolMessage(id, "read_projects", "Reading every project's state", `${active.length} active projects`));
    after(id, 1700, () => {
      const pending = snap.cards.filter((c) => c.kind !== "info" && c.status === "pending");
      const from = [
        ...new Set(pending.map((c) => projectById(c.projectId)?.name ?? botById(c.botId)?.name ?? "the workspace")),
      ];
      const moving = active
        .filter((p) => snap.bots.some((b) => b.projectId === p.id && !b.archivedAt && (b.state === "working" || b.state === "thinking")))
        .map((p) => p.name);
      stream(
        id,
        [
          pending.length
            ? `${pending.length} ${pending.length === 1 ? "thing is" : "things are"} waiting on you, from ${from.join(" and ")}.`
            : "Nothing is waiting on you.",
          moving.length
            ? `${moving.join(" and ")} ${moving.length === 1 ? "is" : "are"} moving on ${moving.length === 1 ? "its" : "their"} own.`
            : "No project is running right now.",
        ].join(" "),
      );
    });
  }

  function startProjectFor(text: string) {
    const match = NEW_PROJECT.exec(text);
    const repo = /(?:https?:\/\/|git@)\S+|\bgithub\.com\/\S+|~\/\S+/.exec(text)?.[0]?.replace(/[.,;]+$/, "") ?? null;
    const rest = text.slice(match ? match.index + match[0].length : 0).replace(/^[\s,:.-]*(?:(?:for|to|called|named|about|on)\b)?[\s,:-]*/i, "");
    const goal = rest.trim();
    if (!goal) {
      stream(DIRECTOR_ID, "Tell me what the project is for and I'll set it up and start the first chat.");
      return;
    }
    const project = makeProject({ name: titleFrom(goal.replace(/^(?:a|an|the)\s+/i, "")), brief: goal.charAt(0).toUpperCase() + goal.slice(1), repo }, directorName());
    const chat = openChat({ projectId: project.id, firstMessage: goal }, directorName());
    const card: Card = {
      id: nid("k"),
      kind: "info",
      projectId: project.id,
      botId: DIRECTOR_ID,
      raisedById: null,
      icon: "project",
      title: `Created project ${project.name}`,
      summary: "Set up from your message. You can change any of it on the project page.",
      lines: [`Brief: ${short(project.brief, 120)}`, ...(repo ? [`Repo: ${repo}`] : []), `First chat: ${chat.name}`],
      status: "info",
      createdAt: nowIso(),
    };
    showCard(card);
    stream(DIRECTOR_ID, `I created ${project.name}, wrote its brief and started the chat "${chat.name}" on it.`);
  }

  function runTurn(botId: string, text: string) {
    const bot = botById(botId);
    if (!bot || holdReason(bot)) return;
    if (bot.kind === "director") directorTurn(text);
    else botTurn(bot, text);
  }

  // ---------- crossing ----------

  const pairKey = (chat: Bot, agentId: string) => `${chat.projectId ?? chat.id}>${agentId}`;

  function relay(chat: Bot, agent: Bot, request: string) {
    record("crossing", directorName(), chat.projectId, agent.id, `Carried a request from ${chat.name} to ${agent.name}: ${short(request, 100)}`);
    eventMessage(chat.id, `${directorName()} passed your request to ${agent.name}`);
    const hold = holdReason(agent);
    if (hold) {
      eventMessage(chat.id, `${agent.name} can't run right now: ${hold}`, "warn");
      return;
    }
    say(agent.id, "director", DIRECTOR_ID, `From ${chat.name}: ${request}`);
    const answer = () => {
      // Wait for the agent's current turn rather than cutting across it.
      if (busy(agent.id)) {
        after(`${agent.id}>relay`, 800, answer);
        return;
      }
      setState(agent.id, "thinking", `Answering ${chat.name}`);
      after(agent.id, 700, () => toolMessage(agent.id, "search_notes", "Checking memory", "Found the figures"));
      after(agent.id, 1900, () =>
        stream(agent.id, `Here is what ${chat.name} asked for. I've kept it to what the request needs.`, () => {
          eventMessage(chat.id, `${agent.name} answered in its own thread`, "good");
          touch(agent.id);
        }),
      );
    };
    after(`${agent.id}>relay`, 600, answer);
  }

  function carry(chat: Bot, agent: Bot, request: string) {
    if (crossed.has(pairKey(chat, agent.id))) {
      relay(chat, agent, request);
      return;
    }
    const open = [...crossings].find(([, c]) => c.agentId === agent.id && pairKey(botById(c.chatId) ?? chat, agent.id) === pairKey(chat, agent.id));
    if (open) {
      open[1].requests.push(request);
      eventMessage(chat.id, `Waiting on your approval before ${agent.name} is asked`);
      return;
    }
    const cardId = nid("k");
    const from = projectById(chat.projectId)?.name ?? chat.name;
    crossings.set(cardId, { chatId: chat.id, agentId: agent.id, requests: [request] });
    showCard({
      id: cardId,
      kind: "approval",
      projectId: chat.projectId,
      botId: DIRECTOR_ID,
      raisedById: chat.id,
      action: "crossing",
      title: `Let ${from} ask ${agent.name}`,
      summary: `${chat.name} needs something from ${agent.name}. After this first approval I relay and log each request.`,
      payload: request,
      risk: "medium",
      status: "pending",
      edited: false,
      createdAt: nowIso(),
      expiresAt: expiry(),
      decidedAt: null,
      note: null,
    });
    record("approval", directorName(), chat.projectId, DIRECTOR_ID, `Asked: Let ${from} ask ${agent.name}`);
    eventMessage(chat.id, `${directorName()} needs your approval before asking ${agent.name}`, "warn");
  }

  /** A seeded crossing card has no entry in the map, so work out who it was between. */
  function crossingOf(card: Card): Crossing | null {
    const known = crossings.get(card.id);
    if (known) return known;
    if (card.kind !== "approval") return null;
    const words = `${card.title} ${card.summary} ${card.payload}`;
    const agent = snap.bots.find((b) => b.kind === "agent" && words.includes(b.name));
    const chats = snap.bots.filter((b) => b.kind === "chat" && b.projectId === card.projectId && !b.archivedAt);
    const chat = botById(card.raisedById) ?? chats.find((c) => words.includes(c.name)) ?? chats[0];
    return agent && chat ? { chatId: chat.id, agentId: agent.id, requests: [card.payload] } : null;
  }

  // ---------- director ----------

  function setStatus(patch: Partial<Snapshot["director"]["status"]>) {
    emit({ type: "director_status", status: { ...snap.director.status, ...patch } });
  }

  function schedulePing() {
    if (pingTimer) clearTimeout(pingTimer);
    pingTimer = null;
    const { enabled, wakeEveryMin } = snap.director.settings;
    if (!enabled || snap.workspace.stopped) {
      setStatus({ nextPingAt: null });
      return;
    }
    const ms = Math.max(1, wakeEveryMin) * 60_000;
    setStatus({ nextPingAt: new Date(Date.now() + ms).toISOString() });
    pingTimer = setTimeout(() => wake("timer"), ms);
  }

  function inFocus(subject: Project | Bot): boolean {
    const { scope, scopeProjectIds } = snap.director.settings;
    if ("kind" in subject ? subject.archivedAt : subject.status !== "active") return false;
    if (scope === "pinned") return subject.pinned;
    if (scope === "custom") return !("kind" in subject) && scopeProjectIds.includes(subject.id);
    return true;
  }

  interface ScanStep {
    entry: Omit<DirectorLogEntry, "id" | "at">;
    effect?: () => void;
  }

  function planScan(): ScanStep[] {
    const steps: ScanStep[] = [];
    const subjects = [
      ...snap.projects.filter(inFocus),
      ...snap.bots.filter((b) => b.kind === "agent" && inFocus(b)),
    ];
    for (const subject of subjects) {
      const isAgent = "kind" in subject;
      const openItems = snap.workItems.filter(
        (w) => w.status !== "done" && (isAgent ? !w.projectId && w.assigneeId === subject.id : w.projectId === subject.id),
      );
      if (openItems.length === 0) continue; // nothing open, so it is left alone
      const pending = snap.cards.find(
        (c) => c.status === "pending" && (isAgent ? c.botId === subject.id : c.projectId === subject.id),
      );
      const idea = openItems.find((w) => w.status === "idea");
      const running = snap.bots.some(
        (b) =>
          !b.archivedAt &&
          (isAgent ? b.id === subject.id : b.projectId === subject.id) &&
          (b.kind === "subchat" || b.state === "working" || b.state === "thinking"),
      );
      const entry = (action: DirectorLogEntry["action"], reason: string) => ({ subject: subject.name, action, reason });
      if (subject.paused) {
        steps.push({ entry: entry("skipped", "Paused by you.") });
      } else if (!isAgent && subject.localOffline) {
        steps.push({ entry: entry("skipped", "Its linked machine is offline.") });
      } else if (pending) {
        steps.push({ entry: entry("escalated", `"${pending.title}" needs you. Left the card with you.`) });
      } else if (idea) {
        steps.push({
          entry: entry("nudged", `Queued "${idea.title}" so it doesn't sit as an idea.`),
          effect: () => {
            emit({ type: "work_item_upsert", item: { ...idea, status: "queued", addedBy: "director", updatedAt: nowIso() } });
            record("director", directorName(), idea.projectId, isAgent ? subject.id : null, `Queued "${idea.title}"`);
          },
        });
      } else if (running) {
        steps.push({ entry: entry("skipped", "Work is running and nothing is needed from you.") });
      } else {
        steps.push({ entry: entry("checked", "Open work, nothing running on it.") });
      }
    }
    return steps;
  }

  function runScan() {
    const director = botById(DIRECTOR_ID);
    if (!director || holdReason(director) || busy(DIRECTOR_ID)) return;
    const steps = planScan();
    const signature = JSON.stringify(steps.map((s) => s.entry));
    if (signature === lastScanSignature) {
      // The cheap check: nothing in focus changed, so no model turn is spent.
      emit({
        type: "director_log",
        entry: { id: nid("dl"), at: nowIso(), subject: "Everything", action: "checked", reason: "Nothing changed since the last scan. No turn spent." },
      });
      eventMessage(DIRECTOR_ID, "Scanned. Nothing changed, so no turn was spent.");
      return;
    }
    setState(DIRECTOR_ID, "thinking", "Scanning what is in focus");
    steps.forEach((step, index) => {
      after(DIRECTOR_ID, 600 + index * 700, () => {
        emit({ type: "director_log", entry: { id: nid("dl"), at: nowIso(), ...step.entry } });
        step.effect?.();
      });
    });
    after(DIRECTOR_ID, 600 + steps.length * 700 + 300, () => {
      lastScanSignature = signature;
      const count = (action: string) => steps.filter((s) => s.entry.action === action).length;
      const bits = [
        `Checked ${steps.length} with open work.`,
        count("escalated") ? `${count("escalated")} need${count("escalated") === 1 ? "s" : ""} you.` : "",
        count("nudged") ? `Queued ${count("nudged")} idle ${count("nudged") === 1 ? "item" : "items"}.` : "",
        count("skipped") ? `${count("skipped")} left alone.` : "",
        "Details are in the log.",
      ];
      stream(DIRECTOR_ID, bits.filter(Boolean).join(" "));
    });
  }

  function wake(reason: "timer" | "manual") {
    if (!botById(DIRECTOR_ID)) return;
    const stopped = new Set(
      snap.cards
        .filter((c) => {
          const subject = projectById(c.projectId) ?? botById(c.botId);
          return c.status === "pending" && subject && inFocus(subject);
        })
        .map((c) => c.projectId ?? c.botId),
    ).size;
    eventMessage(DIRECTOR_ID, reason === "timer" ? "Woke on the timer" : "Woke on your ping");
    setStatus({ lastPingAt: nowIso(), lastPingSummary: `Woke with ${stopped} waiting on you` });
    runScan();
    schedulePing();
  }

  // ---------- creating ----------

  function makeProject(input: CreateProjectInput, actor: string): Project {
    const repo = input.repo?.trim() || null;
    const project: Project = {
      id: nid("p"),
      name: input.name.trim() || "New project",
      color: colorAt(snap.projects.length * 3),
      brief: input.brief?.trim() ?? "",
      repo,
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
      lastActivityAt: nowIso(),
      createdAt: nowIso(),
    };
    const lead = newBot({ id: nid("c"), kind: "chat", name: "Lead", title: "Project lead", projectId: project.id, color: project.color, icon: "flag", model: CHAT_MODEL, effort: null, instructions: "" });
    project.leadId = lead.id;
    emit({ type: "project_upsert", project }, { type: "bot_upsert", bot: lead });
    record("project", actor, project.id, null, `Created project ${project.name}`);
    return project;
  }

  function newBot(base: Pick<Bot, "id" | "kind" | "name" | "title" | "projectId" | "color" | "icon" | "model" | "effort" | "instructions">): Bot {
    return {
      ...base,
      parentId: null,
      workItemId: null,
      state: "idle",
      currentAction: null,
      pinned: false,
      paused: false,
      priority: "normal",
      budgetMonthlyUsd: null,
      planShareLimitPct: null,
      spentMonthUsd: 0,
      planShareUsedPct: 0,
      lastActivityAt: nowIso(),
      createdAt: nowIso(),
      archivedAt: null,
    };
  }

  /** The owner's words in a chat or agent thread: carry, queue or run them. */
  function deliver(bot: Bot, text: string, files?: Upload[]) {
    say(bot.id, "user", null, text, files);
    touch(bot.id);
    const hold = holdReason(bot);
    if (hold) {
      if (!bot.archivedAt) enqueue(bot.id, text);
      eventMessage(bot.id, hold, "warn");
      return;
    }
    if (bot.kind === "chat") {
      const mentioned = snap.bots.filter((b) => b.kind === "agent" && !b.archivedAt && text.includes(`@${b.name}`));
      if (mentioned.length > 0) {
        for (const agent of mentioned) carry(bot, agent, text);
        if (!busy(bot.id) && pendingCrossing(bot.id)) setState(bot.id, "waiting", "Waiting on you");
        return;
      }
    }
    if (busy(bot.id)) {
      enqueue(bot.id, text);
      eventMessage(bot.id, "Queued. It runs when the current turn finishes.");
      return;
    }
    runTurn(bot.id, text);
  }

  const pendingCrossing = (chatId: string) => [...crossings.values()].some((c) => c.chatId === chatId);

  function openChat(input: StartChatInput, actor: string): Bot {
    const project = projectById(input.projectId);
    if (project?.status === "parked") emit({ type: "project_upsert", project: { ...project, status: "active" } });
    const chat = newBot({
      id: nid("c"),
      kind: "chat",
      name: titleFrom(input.firstMessage),
      title: short(input.firstMessage.replace(/\s+/g, " ").trim(), 90),
      projectId: project?.id ?? null,
      color: project?.color ?? colorAt(snap.bots.length),
      icon: "message-square",
      model: input.model ?? CHAT_MODEL,
      effort: input.effort ?? null,
      instructions: "",
    });
    emit({ type: "bot_upsert", bot: chat });
    record("action", actor, chat.projectId, chat.id, `Started the chat ${chat.name}`);
    // The first turn starts on a delay, so the page is up before it streams.
    after(chat.id, 500, () => {
      const current = botById(chat.id);
      if (current) deliver(current, input.firstMessage, input.files);
    });
    return chat;
  }

  for (const card of snap.cards) {
    const crossing = card.kind === "approval" && card.action === "crossing" && card.status === "pending" ? crossingOf(card) : null;
    if (crossing) crossings.set(card.id, crossing);
  }
  schedulePing();

  // ---------- the contract ----------

  return {
    snapshot() {
      return snap;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    sendMessage(botId, text, goal, files) {
      const bot = botById(botId);
      if (!bot || bot.kind === "subchat") return;
      if (goal) emit({ type: "bot_upsert", bot: { ...bot, goal: { objective: text, status: "active", reason: null, rounds: 0, stalls: 0, since: nowIso() } } });
      deliver(bot, text, files);
    },

    setGoal(botId, action) {
      const bot = botById(botId);
      if (bot?.goal) emit({ type: "bot_upsert", bot: { ...bot, goal: action === "clear" ? null : { ...bot.goal, status: "active", reason: null } } });
    },

    stopTurn(botId) {
      if (!botById(botId)) return;
      clearTimers(botId);
      queued.delete(botId);
      settleThread(botId);
      setState(botId, "idle", null);
      eventMessage(botId, "Stopped by you.", "warn");
    },

    undoChanges(messageId) {
      const message = snap.threads.find((entry) => entry.id === messageId);
      if (message?.kind === "event" && message.changes) emit({ type: "message_upsert", message: { ...message, changes: { ...message.changes, undone: true } } });
    },

    decideCard(cardId, decision, options: DecideCardOptions = {}) {
      const card = snap.cards.find((c) => c.id === cardId);
      if (!card || card.kind === "info" || card.status !== "pending") return;
      const bot = botById(card.botId);
      const approved = decision === "approved";
      const edited = approved && options.editedPayload !== undefined;
      const common = { status: decision, decidedAt: nowIso(), note: options.note ?? null, edited };
      const updated: Card =
        card.kind === "approval"
          ? { ...card, ...common, payload: edited ? (options.editedPayload ?? card.payload) : card.payload }
          : { ...card, ...common, body: edited ? (options.editedPayload ?? card.body) : card.body };
      const crossing = card.action === "crossing" ? crossingOf(card) : null;
      emit({ type: "card_upsert", card: updated });
      record("approval", "You", card.projectId, card.botId, `${approved ? (edited ? "Edited and approved" : "Approved") : "Rejected"}: ${card.title}`);

      if (approved && options.always && card.action !== "crossing") {
        const rule = {
          id: nid("r"),
          ...ruleScope(card.botId, card.projectId),
          action: card.action,
          label: card.title,
          uses: 0,
          createdAt: nowIso(),
        };
        emit({ type: "rule_upsert", rule });
        record("rule", "You", card.projectId, card.botId, `Set a standing rule: always allow "${card.title}"`);
      }

      if (!bot) return;
      const label = approved
        ? card.kind === "draft_email"
          ? `Sent to ${card.to}${edited ? " with your edits" : ""}.`
          : `Approved${edited ? " with your edits" : ""}${options.always && card.action !== "crossing" ? ", and always allowed from now on" : ""}.`
        : `Rejected${options.note ? `: "${options.note}"` : "."}`;
      eventMessage(bot.id, label, approved ? "good" : "warn");
      if (bot.state === "waiting" && !pendingOwn(bot.id)) setState(bot.id, "idle", null);

      if (crossing) {
        crossings.delete(card.id);
        const chat = botById(crossing.chatId);
        const agent = botById(crossing.agentId);
        if (!chat || !agent) return;
        if (chat.state === "waiting" && !pendingOwn(chat.id) && !pendingCrossing(chat.id)) setState(chat.id, "idle", null);
        if (approved) {
          crossed.add(pairKey(chat, agent.id));
          const requests = edited ? [options.editedPayload ?? "", ...crossing.requests.slice(1)] : crossing.requests;
          for (const request of requests) relay(chat, agent, request);
        } else {
          eventMessage(chat.id, `You didn't let this go to ${agent.name}${options.note ? `: "${options.note}"` : "."}`, "warn");
        }
        return;
      }

      const raiser = botById(card.raisedById);
      if (raiser?.kind === "subchat" && !raiser.archivedAt) {
        const state: BotState = approved ? "working" : "thinking";
        const action = approved ? "Carrying on after your approval" : "Rethinking after your note";
        const item = snap.workItems.find((w) => w.id === raiser.workItemId);
        if (item) emit({ type: "work_item_upsert", item: { ...item, status: "working", updatedAt: nowIso() } });
        selfFinishing.add(raiser.id);
        if (holdReason(raiser)) frozen.set(raiser.id, { state, currentAction: action });
        else {
          setState(raiser.id, state, action);
          after(raiser.id, 6000, () => finishSubchat(raiser.id));
        }
        return;
      }
      if (!approved && options.note && bot.kind !== "director" && !holdReason(bot) && !busy(bot.id)) {
        after(bot.id, 900, () => stream(bot.id, "Understood. I'll take another run at it with that in mind."));
      }
    },

    removeRule(ruleId) {
      const rule = snap.rules.find((r) => r.id === ruleId);
      emit({ type: "rule_removed", id: ruleId });
      if (rule) record("rule", "You", rule.projectId, rule.agentId, `Removed the rule ${rule.label}`);
    },

    createProject(input) {
      return makeProject(input, "You");
    },

    updateProject(projectId, patch) {
      const project = projectById(projectId);
      if (!project) return;
      emit({ type: "project_upsert", project: { ...project, ...patch } });
      const changed = <K extends keyof typeof patch>(key: K) => patch[key] !== undefined && patch[key] !== project[key];
      const bots = () =>
        snap.bots.filter((b) => b.projectId === projectId && (b.kind === "chat" || b.kind === "subchat") && !b.archivedAt);
      if (changed("pinned")) record("project", "You", projectId, null, `${patch.pinned ? "Pinned" : "Unpinned"} ${project.name}`);
      if (changed("paused")) {
        record("safety", "You", projectId, null, `${patch.paused ? "Paused" : "Resumed"} ${project.name}`);
        if (patch.paused) freeze(bots(), "Paused");
        else thaw(bots());
      }
      if (changed("status")) {
        const verb = patch.status === "archived" ? "Archived" : patch.status === "parked" ? "Parked" : "Reopened";
        record("project", "You", projectId, null, `${verb} ${project.name}`);
        if (patch.status === "archived") {
          freeze(bots(), "Archived");
        } else if (project.status === "archived") {
          thaw(bots());
        }
      }
    },

    unlinkFolder(id) {
      if (snap.agentFolders.some((folder) => folder.id === id)) emit({ type: "agent_folder_removed", id });
      const project = projectById(id);
      if (project) emit({ type: "project_upsert", project: { ...project, localFolder: null, localMachine: null, localOffline: false } });
    },

    addProjectSecret(projectId, service, label) {
      const project = projectById(projectId);
      if (!project) return;
      const secret = { id: nid("sec"), service, label, addedAt: nowIso() };
      emit({ type: "project_upsert", project: { ...project, secrets: [...project.secrets, secret] } });
      record("safety", "You", projectId, null, `Added the ${service} secret ${label} to ${project.name}`);
    },

    removeProjectSecret(projectId, secretId) {
      const project = projectById(projectId);
      const secret = project?.secrets.find((s) => s.id === secretId);
      if (!project || !secret) return;
      emit({ type: "project_upsert", project: { ...project, secrets: project.secrets.filter((s) => s.id !== secretId) } });
      record("safety", "You", projectId, null, `Removed the ${secret.service} secret ${secret.label} from ${project.name}`);
    },

    startChat(input) {
      return openChat(input, "You");
    },

    createAgent(input: CreateAgentInput) {
      const template = snap.templates.find((t) => t.id === input.templateId);
      const title = input.title.trim() || template?.title || "Agent";
      const agent = newBot({
        id: nid("b"),
        ...(input.projectId ? { kind: "chat", projectAgent: true } : { kind: "agent" }),
        name: input.name.trim() || template?.name || "New agent",
        title,
        projectId: input.projectId ?? null,
        color: input.color ?? colorAt(snap.bots.filter((b) => b.kind === "agent").length * 3 + 2),
        icon: input.icon ?? template?.icon ?? iconFor(title),
        model: input.model ?? template?.model ?? CHAT_MODEL,
        effort: input.effort === undefined ? template?.effort : input.effort,
        instructions: input.instructions ?? template?.instructions ?? "",
      });
      emit({ type: "bot_upsert", bot: agent });
      record("agent", "You", agent.projectId, agent.id, `Created the agent ${agent.name}`);
      return agent;
    },

    updateBot(botId, patch) {
      const bot = botById(botId);
      if (!bot) return;
      emit({ type: "bot_upsert", bot: { ...bot, ...patch } });
      if (patch.paused !== undefined && patch.paused !== bot.paused) {
        record("safety", "You", bot.projectId, botId, `${patch.paused ? "Paused" : "Resumed"} ${bot.name}`);
        if (patch.paused) freeze(family(bot), "Paused");
        else thaw(family(bot));
      }
    },

    setBotArchived(botId, archived) {
      const bot = botById(botId);
      if (!bot || bot.kind === "director" || Boolean(bot.archivedAt) === archived) return;
      const kind = bot.kind === "agent" ? "agent" : "action";
      if (!archived) {
        emit({ type: "bot_upsert", bot: { ...bot, archivedAt: null, state: "idle", currentAction: null } });
        record(kind, "You", bot.projectId, botId, `Reopened ${bot.name}`);
        return;
      }
      const members = family(bot);
      for (const member of members) {
        clearTimers(member.id);
        clearTimers(`${member.id}>relay`);
        queued.delete(member.id);
        frozen.delete(member.id);
        selfFinishing.delete(member.id);
        settleThread(member.id);
        const current = botById(member.id);
        if (current) emit({ type: "bot_upsert", bot: { ...current, state: "idle", currentAction: null, archivedAt: nowIso() } });
      }
      const ids = new Set(members.map((m) => m.id));
      for (const card of snap.cards) {
        if (card.kind === "info" || card.status !== "pending") continue;
        const crossing = crossings.get(card.id);
        if (ids.has(card.botId) || ids.has(card.raisedById ?? "") || (crossing && (ids.has(crossing.chatId) || ids.has(crossing.agentId)))) {
          crossings.delete(card.id);
          emit({ type: "card_upsert", card: { ...card, status: "expired" } });
        }
      }
      record(kind, "You", bot.projectId, botId, `Archived ${bot.name}`);
      startQueued();
    },

    removeBot(botId) {
      const bot = botById(botId);
      if (bot?.archivedAt) emit({ type: "bot_removed", botIds: snap.bots.filter((entry) => entry.id === botId || entry.parentId === botId).map((entry) => entry.id) });
    },

    removeProject(projectId) {
      if (projectById(projectId)?.status !== "archived") return;
      emit({ type: "project_removed", projectId, botIds: snap.bots.filter((bot) => bot.projectId === projectId).map((bot) => bot.id) });
    },

    saveAgentAsTemplate(agentId, name) {
      const agent = botById(agentId);
      if (!agent) return;
      const { title, icon, instructions, model, effort } = agent;
      emit({ type: "template_upsert", template: { id: nid("tpl"), name, title, icon, instructions, model, effort } });
    },

    addWorkItem({ projectId, assigneeId, title }) {
      emit({
        type: "work_item_upsert",
        item: {
          id: nid("w"),
          title,
          projectId,
          assigneeId,
          addedBy: "owner",
          status: "queued",
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
      });
      touch(assigneeId, projectId);
    },

    moveWorkItem(itemId, status: WorkStatus) {
      const item = snap.workItems.find((w) => w.id === itemId);
      if (!item || item.status === status) return;
      emit({ type: "work_item_upsert", item: { ...item, status, updatedAt: nowIso() } });
      touch(item.assigneeId, item.projectId);
      const assignee = botById(item.assigneeId);
      if (status === "working" && assignee && !holdReason(assignee) && !busy(assignee.id)) {
        setState(assignee.id, "working", `Picking up "${item.title}"`);
        if (assignee.kind !== "subchat") after(assignee.id, 4000, () => finishTurn(assignee.id));
      }
    },

    createRoutine(input: CreateRoutineInput) {
      const agent = botById(input.agentId);
      const project = projectById(input.projectId);
      if (Boolean(agent) === Boolean(project) || (agent && agent.kind !== "agent" && agent.kind !== "director")) return;
      const name = input.name.trim() || "New routine";
      const schedule = input.schedule.trim() || "Every day at 9:00";
      emit({
        type: "routine_upsert",
        routine: {
          id: nid("rt"),
          projectId: project?.id ?? null,
          agentId: agent?.id ?? null,
          name,
          schedule,
          paused: false,
          lastRunAt: null,
          nextRunAt: new Date(Date.now() + DAY).toISOString(),
        },
      });
      if (agent) eventMessage(agent.id, `You set up a routine: ${name} (${schedule})`);
      record(agent ? "agent" : "project", "You", project?.id ?? null, agent?.id ?? null, `Set up the routine ${name} for ${agent?.name ?? project?.name}`);
    },

    setRoutinePaused(routineId, paused) {
      const routine = snap.routines.find((r) => r.id === routineId);
      if (!routine) return;
      emit({
        type: "routine_upsert",
        routine: { ...routine, paused, nextRunAt: paused ? null : new Date(Date.now() + DAY).toISOString() },
      });
    },

    removeRoutine(routineId) {
      emit({ type: "routine_removed", id: routineId });
    },

    saveNote(note) {
      const existing = note.id ? snap.notes.find((n) => n.id === note.id) : undefined;
      emit({
        type: "note_upsert",
        note: {
          id: existing?.id ?? nid("n"),
          projectId: note.projectId,
          botId: note.botId,
          title: note.title,
          body: note.body,
          authorId: existing?.authorId ?? null,
          updatedAt: nowIso(),
        },
      });
    },

    removeNote(noteId) {
      emit({ type: "note_removed", id: noteId });
    },

    addConnection(kind) {
      const { label } = CONNECTION_KINDS[kind];
      const account =
        kind === "browser" ? "built in"
        : kind === "bank" ? "1 account linked"
        : kind === "mcp" ? "your own tool server"
        : ["gmail", "calendar", "drive", "imap"].includes(kind) ? "you@example.com"
        : "your account";
      emit({
        type: "connection_upsert",
        connection: { id: nid("cn"), kind, label, account, status: "connected", enabled: true, grantedTo: [] },
      });
      record("safety", "You", null, null, `Connected ${label}`);
    },

    renameMachine(machineId, name) {
      const machine = snap.machines.find(({ id }) => id === machineId);
      if (!machine || !name.trim()) return;
      emit({ type: "machine_upsert", machine: { ...machine, name: name.trim(), named: true } });
      for (const provider of snap.aiProviders) if (provider.machine?.id === machineId) emit({ type: "ai_provider_upsert", provider: { ...provider, machine: { ...provider.machine, name: name.trim() } } });
      for (const project of snap.projects) if (project.localMachine?.id === machineId) emit({ type: "project_upsert", project: { ...project, localMachine: { id: machineId, name: name.trim() } } });
      for (const folder of snap.agentFolders) if (folder.machine.id === machineId) emit({ type: "agent_folder_upsert", folder: { ...folder, machine: { id: machineId, name: name.trim() } } });
    },

    removeMachine(machineId) {
      emit({ type: "machine_removed", id: machineId });
    },

    setConnectionEnabled(connectionId, enabled) {
      const connection = snap.connections.find((c) => c.id === connectionId);
      if (!connection || connection.enabled === enabled) return;
      emit({ type: "connection_upsert", connection: { ...connection, enabled } });
      record("safety", "You", null, null, `${enabled ? "Switched on" : "Switched off"} ${connection.label}`);
    },

    setConnectionGranted(connectionId, targetId, granted) {
      const connection = snap.connections.find((c) => c.id === connectionId);
      const project = projectById(targetId);
      const agent = botById(targetId);
      const name = project?.name ?? agent?.name;
      if (!connection || !name) return;
      const grantedTo = granted
        ? [...new Set([...connection.grantedTo, targetId])]
        : connection.grantedTo.filter((id) => id !== targetId);
      emit({ type: "connection_upsert", connection: { ...connection, grantedTo } });
      record(
        "safety",
        "You",
        project?.id ?? null,
        agent?.id ?? null,
        `${granted ? "Granted" : "Removed"} ${connection.label} ${granted ? "to" : "from"} ${name}`,
      );
    },

    useAccountFirst(accountId) {
      emit({ type: "ai_accounts", accounts: withFirst(snap.aiAccounts, accountId) });
    },

    updateWorkspace(patch) {
      const before = snap.workspace;
      emit({ type: "workspace", workspace: { ...before, ...patch } });
      if (patch.stopped !== undefined && patch.stopped !== before.stopped) {
        record("safety", "You", null, null, patch.stopped ? "Stopped everything" : "Resumed everything");
        const bots = snap.bots.filter((b) => !b.archivedAt);
        if (patch.stopped) {
          // Relays in flight are dropped along with the turns.
          for (const bot of bots) clearTimers(`${bot.id}>relay`);
          freeze(bots, "Stopped");
        } else thaw(bots);
        schedulePing();
      } else if (!snap.workspace.stopped) {
        startQueued();
      }
    },

    runDirectorScan() {
      if (!snap.workspace.stopped) runScan();
    },

    pingDirector() {
      if (!snap.workspace.stopped) wake("manual");
    },

    updateDirectorSettings(patch: Partial<DirectorSettings>) {
      const prev = snap.director.settings;
      const settings = { ...prev, ...patch };
      emit({ type: "director_settings", settings });
      if (settings.enabled !== prev.enabled) {
        record("director", "You", null, DIRECTOR_ID, `Turned ${directorName()} ${settings.enabled ? "on" : "off"}`);
      }
      if (settings.enabled !== prev.enabled || settings.wakeEveryMin !== prev.wakeEveryMin) schedulePing();
    },

    resetDirectorChat() {
      clearTimers(DIRECTOR_ID);
      queued.delete(DIRECTOR_ID);
      setState(DIRECTOR_ID, "idle", null);
      emit({ type: "thread_cleared", threadId: DIRECTOR_ID });
      eventMessage(DIRECTOR_ID, "Chat reset. Memory and settings kept.");
      // Open cards stay answerable from the thread.
      for (const card of snap.cards.filter((c) => c.botId === DIRECTOR_ID && c.status === "pending")) showCard(card);
    },
  };
}
