import type {
  ActivityEntry,
  Agent,
  AgentIcon,
  AgentPatch,
  AgentState,
  Card,
  CardAction,
  CreateRoutineInput,
  CreateTeamInput,
  DecideCardOptions,
  DirectorLogEntry,
  DirectorSettings,
  Message,
  OpsBackend,
  OpsEvent,
  Project,
  Snapshot,
  Team,
  TeamPatch,
  WorkItem,
  WorkStatus,
} from "@agentic-ops/shared";
import { applyEvents } from "@agentic-ops/shared";
import { DIRECTOR_ID, PALETTE, seedSnapshot } from "./seed";

let seq = 0;
const nid = (prefix: string) => `${prefix}_${(++seq).toString(36)}${Date.now().toString(36).slice(-3)}`;
const nowIso = () => new Date().toISOString();
const DAY = 24 * 3_600_000;

const MEMBER_NAMES = ["Mira", "Kai", "Lena", "Owen", "Zoe", "Ravi", "Tess", "Hugo", "Nell", "Arlo"];

interface Staffing {
  title: string;
  icon: AgentIcon;
  why: string;
}

/** Stand-in for the Director reading a first message and choosing who to staff. */
function staffFor(message: string): Staffing {
  const m = message.toLowerCase();
  if (/\b(game|app|site|website|code|bug|build|api|repo|deploy)\b/.test(m)) {
    return { title: "Lead engineer", icon: "code", why: "this is building work, so it needs someone who can split it and run workers" };
  }
  if (/\b(research|compare|find out|experiment|benchmark|evaluate|study|test whether)\b/.test(m)) {
    return { title: "Researcher", icon: "flask", why: "this is a question to answer with evidence" };
  }
  if (/\b(money|budget|invoice|tax|spend|bank|finance)\b/.test(m)) {
    return { title: "Finance advisor", icon: "wallet", why: "this is about money, which stays read only unless you approve a payment" };
  }
  if (/\b(campaign|marketing|post|launch|copy|newsletter|brand)\b/.test(m)) {
    return { title: "Marketing lead", icon: "megaphone", why: "this is campaign and copy work" };
  }
  return { title: "Generalist", icon: "message", why: "this reads as a conversation, so one generalist is enough for now" };
}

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
  return joined ? joined.charAt(0).toUpperCase() + joined.slice(1) : "New team";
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

export function createMockBackend(): OpsBackend {
  let snap: Snapshot = seedSnapshot();
  const listeners = new Set<(events: OpsEvent[]) => void>();
  /** Timers by the bot whose turn they belong to, so a turn can be stopped. */
  const timers = new Map<string, Set<ReturnType<typeof setTimeout>>>();
  const queued = new Map<string, string[]>();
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

  const agentById = (id: string | null | undefined) => (id ? snap.agents.find((a) => a.id === id) : undefined);
  const teamById = (id: string | null | undefined) => (id ? snap.teams.find((t) => t.id === id) : undefined);
  const liveWorkers = (teamId?: string) =>
    snap.agents.filter((a) => a.kind === "worker" && !a.archivedAt && (!teamId || a.teamId === teamId));

  function setState(agentId: string, state: AgentState, currentAction: string | null) {
    emit({ type: "agent_state", agentId, state, currentAction });
  }

  /** What each bot was doing when it was paused or stopped, so resuming puts it back. */
  const frozen = new Map<string, { state: AgentState; currentAction: string | null }>();
  /** Workers spawned at runtime finish on a timer, which has to be re-armed after a resume. */
  const selfFinishing = new Set<string>();

  function freeze(bots: Agent[], label: string) {
    for (const bot of bots) {
      clearTimers(bot.id);
      if (bot.state !== "thinking" && bot.state !== "working") continue;
      if (!frozen.has(bot.id)) frozen.set(bot.id, { state: bot.state, currentAction: bot.currentAction });
      setState(bot.id, "idle", label);
    }
  }

  function thaw(bots: Agent[]) {
    for (const bot of bots) {
      const before = frozen.get(bot.id);
      if (!before) continue;
      const team = teamById(bot.teamId);
      if (snap.workspace.stopped || team?.paused) continue;
      frozen.delete(bot.id);
      if (bot.kind === "worker") {
        setState(bot.id, before.state, before.currentAction);
        if (selfFinishing.has(bot.id)) after(bot.id, 6000, () => finishWorker(bot.id));
      } else {
        // A member's turn was cut off, so it comes back idle and ready.
        setState(bot.id, "idle", null);
      }
    }
  }

  function touch(teamId: string | null | undefined) {
    const team = teamById(teamId);
    if (team) emit({ type: "team_upsert", team: { ...team, lastActivityAt: nowIso() } });
  }

  function record(kind: ActivityEntry["kind"], actor: string, teamId: string | null, text: string) {
    emit({ type: "activity", entry: { id: nid("ac"), at: nowIso(), kind, actor, teamId, text } });
  }

  function post(message: Message) {
    emit({ type: "message_upsert", message });
  }

  function eventMessage(threadId: string, text: string, tone: "muted" | "good" | "warn" = "muted") {
    post({ id: nid("m"), kind: "event", threadId, text, tone, createdAt: nowIso() });
  }

  function toolMessage(agent: Agent, name: string, summary: string, output: string) {
    const id = nid("m");
    const base = { id, kind: "tool" as const, threadId: agent.id, agentId: agent.id, createdAt: nowIso() };
    post({ ...base, call: { name, summary, status: "running", input: null, output: null } });
    after(agent.id, 700, () => post({ ...base, call: { name, summary, status: "done", input: null, output } }));
  }

  function finishTurn(agent: Agent) {
    setState(agent.id, "idle", null);
    const next = queued.get(agent.id)?.shift();
    if (next) after(agent.id, 400, () => runTurn(agent.id, next));
  }

  function stream(agent: Agent, body: string, then?: () => void) {
    const messageId = nid("m");
    const base: Message = {
      id: messageId,
      kind: "text",
      threadId: agent.id,
      author: "agent",
      agentId: agent.id,
      text: "",
      createdAt: nowIso(),
      streaming: true,
    };
    post(base);
    setState(agent.id, "working", "Writing a reply");
    const chunks = chunkWords(body, 6);
    chunks.forEach((chunk, index) => {
      after(agent.id, 30 + index * 30, () => {
        emit({ type: "text_delta", messageId, text: chunk });
        if (index === chunks.length - 1) {
          post({ ...base, text: body, streaming: false });
          then?.();
          finishTurn(agent);
        }
      });
    });
  }

  // ---------- cards ----------

  function raiseCard(card: Card, actorName: string) {
    emit({ type: "card_upsert", card });
    post({ id: nid("m"), kind: "card", threadId: card.agentId, agentId: card.agentId, cardId: card.id, createdAt: nowIso() });
    record("approval", actorName, card.teamId, `Asked: ${card.title}`);
  }

  /** Raises a card, unless a standing rule already allows this action for the team. */
  function askApproval(
    agent: Agent,
    action: CardAction,
    title: string,
    summary: string,
    payload: string,
    risk: "low" | "medium" | "high",
    raisedBy: Agent | null,
    onAllowed: () => void,
  ) {
    // A rule covers the kind of card it was made from, not every card with the same action.
    const rule = snap.rules.find((r) => r.action === action && r.label === title && (r.teamId === agent.teamId || r.teamId === null));
    if (rule) {
      emit({ type: "rule_upsert", rule: { ...rule, uses: rule.uses + 1 } });
      eventMessage(agent.id, `Allowed by your rule: ${rule.label}`, "good");
      record("rule", (raisedBy ?? agent).name, agent.teamId, `${title} ran under the rule ${rule.label}`);
      onAllowed();
      return;
    }
    raiseCard(
      {
        id: nid("c"),
        kind: "approval",
        teamId: agent.teamId,
        agentId: agent.id,
        raisedByAgentId: raisedBy?.id ?? null,
        action,
        title,
        summary,
        payload,
        risk,
        status: "pending",
        edited: false,
        createdAt: nowIso(),
        expiresAt: new Date(Date.now() + snap.workspace.cardExpiryDays * DAY).toISOString(),
        decidedAt: null,
        note: null,
      },
      (raisedBy ?? agent).name,
    );
  }

  // ---------- workers ----------

  function finishWorker(workerId: string) {
    const worker = agentById(workerId);
    if (!worker || worker.archivedAt) return;
    const member = agentById(worker.spawnedByAgentId);
    const workItem = snap.workItems.find((w) => w.id === worker.workItemId);
    if (workItem) emit({ type: "work_item_upsert", item: { ...workItem, status: "done", updatedAt: nowIso() } });
    emit({ type: "agent_upsert", agent: { ...worker, state: "done", currentAction: null, archivedAt: nowIso() } });
    if (worker.teamId) {
      emit({
        type: "file_upsert",
        file: {
          id: nid("fl"),
          teamId: worker.teamId,
          path: `work/${worker.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`,
          sizeBytes: 1_200 + Math.round(Math.random() * 4_000),
          byAgentId: worker.id,
          updatedAt: nowIso(),
        },
      });
    }
    if (member) {
      eventMessage(member.id, `${worker.name} finished and was archived`, "good");
      record("team", member.name, worker.teamId, `Archived worker ${worker.name}`);
    }
    touch(worker.teamId);
  }

  function spawnWorker(member: Agent, title: string): Agent | null {
    const team = teamById(member.teamId);
    if (!team) return null;
    const workItem: WorkItem = {
      id: nid("w"),
      title,
      teamId: team.id,
      assigneeAgentId: null,
      addedBy: "member",
      status: "queued",
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    const atCap = liveWorkers(team.id).length >= team.workerCap || liveWorkers().length >= snap.workspace.workerCapGlobal;
    if (atCap) {
      emit({ type: "work_item_upsert", item: workItem });
      eventMessage(member.id, `At the worker cap, so "${title}" is queued on the board`, "warn");
      return null;
    }
    const worker: Agent = {
      id: nid("a"),
      name: title.length > 26 ? `${title.slice(0, 24).trimEnd()}…` : title,
      title: "Worker",
      kind: "worker",
      teamId: team.id,
      spawnedByAgentId: member.id,
      workItemId: workItem.id,
      state: "thinking",
      currentAction: "Reading the brief",
      color: PALETTE[snap.agents.length % PALETTE.length] ?? "#7c83f5",
      icon: "wrench",
      model: "claude-sonnet-5-5",
      createdAt: nowIso(),
      archivedAt: null,
    };
    emit({ type: "agent_upsert", agent: worker });
    emit({ type: "work_item_upsert", item: { ...workItem, assigneeAgentId: worker.id, status: "working" } });
    eventMessage(member.id, `Spawned worker ${worker.name}`);
    record("team", member.name, team.id, `Spawned worker ${worker.name}`);
    selfFinishing.add(worker.id);
    after(worker.id, 1800, () => setState(worker.id, "working", "Working through the item"));
    after(worker.id, 9000, () => finishWorker(worker.id));
    return worker;
  }

  // ---------- turns ----------

  function memberTurn(member: Agent, text: string) {
    const lower = text.toLowerCase();
    const team = teamById(member.teamId);
    setState(member.id, "thinking", "Reading your message");

    if (/\b(email|reply to|write to)\b/.test(lower)) {
      after(member.id, 600, () => toolMessage(member, "search_mail", "Reading the recent thread", "3 messages"));
      after(member.id, 1900, () =>
        stream(member, "Here's a draft. It won't go anywhere until you send it.", () =>
          raiseCard(
            {
              id: nid("c"),
              kind: "draft_email",
              teamId: member.teamId,
              agentId: member.id,
              raisedByAgentId: null,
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
              expiresAt: new Date(Date.now() + snap.workspace.cardExpiryDays * DAY).toISOString(),
              decidedAt: null,
              note: null,
            },
            member.name,
          ),
        ),
      );
      return;
    }

    if (/\b(deploy|publish|release)\b/.test(lower)) {
      after(member.id, 600, () => toolMessage(member, "shell", "Checking the build", "Build passed"));
      after(member.id, 1900, () =>
        stream(member, "The build is green. Deploying needs your say.", () =>
          askApproval(
            member,
            "deploy",
            "Deploy to production",
            "The build passed and is ready to go out.",
            `deploy ${team?.name.toLowerCase().replace(/\s+/g, "-") ?? "project"} --prod`,
            "high",
            null,
            () => eventMessage(member.id, "Deployed.", "good"),
          ),
        ),
      );
      return;
    }

    if (/\b(pay|transfer|buy|purchase)\b/.test(lower)) {
      after(member.id, 600, () => toolMessage(member, "read_transactions", "Checking balances", "Enough to cover it"));
      after(member.id, 1900, () =>
        stream(member, "I can set that up. Moving money always comes to you first.", () =>
          askApproval(
            member,
            "spend",
            "Make a payment",
            "Requested in chat.",
            `payment: ${text.slice(0, 80)}`,
            "high",
            null,
            () => eventMessage(member.id, "Payment sent.", "good"),
          ),
        ),
      );
      return;
    }

    if (team && WORK_WORDS.test(lower)) {
      after(member.id, 600, () => toolMessage(member, "read_file", "Checking the workspace", "Workspace is clean"));
      after(member.id, 1700, () => {
        const worker = spawnWorker(member, titleFrom(text));
        stream(
          member,
          worker
            ? `I've put a worker on that and added it to the board. I'll tell you when it's done.`
            : `We're at the worker cap, so I've queued that on the board. It starts as soon as a worker frees up.`,
        );
      });
      return;
    }

    after(member.id, 500, () => toolMessage(member, "search_notes", "Checking the team's notes", "2 notes matched"));
    after(member.id, 1700, () =>
      stream(member, "Got it. I've checked what the team already knows and I'm happy to take that further. Tell me what you'd like done and I'll split it into work."),
    );
  }

  function directorTurn(director: Agent, text: string) {
    setState(director.id, "thinking", "Reading every team's state");
    after(director.id, 500, () => toolMessage(director, "read_teams", "Reading every team's state", `${snap.teams.filter((t) => t.status === "active").length} active teams`));
    after(director.id, 1700, () => {
      const pending = snap.cards.filter((c) => c.status === "pending");
      const moving = snap.teams.filter((t) => t.status === "active" && liveWorkers(t.id).length > 0).map((t) => t.name);
      const waiting = pending
        .map((c) => teamById(c.teamId)?.name ?? "the workspace")
        .filter((name, index, all) => all.indexOf(name) === index);
      const parts = [
        pending.length
          ? `${pending.length} ${pending.length === 1 ? "thing is" : "things are"} waiting on you, from ${waiting.join(" and ")}.`
          : "Nothing is waiting on you.",
        moving.length ? `${moving.join(" and ")} ${moving.length === 1 ? "is" : "are"} moving on ${moving.length === 1 ? "its" : "their"} own.` : "No team has workers running right now.",
      ];
      if (/\b(start|new|create|spin up)\b.*\bteam\b/.test(text.toLowerCase())) {
        parts.push("To start a team, use New team and give it a first message. I'll staff it from that.");
      }
      stream(director, parts.join(" "));
    });
  }

  function runTurn(agentId: string, text: string) {
    const agent = agentById(agentId);
    if (!agent) return;
    if (agent.kind === "director") directorTurn(agent, text);
    else memberTurn(agent, text);
  }

  // ---------- director ----------

  function setStatus(patch: Partial<Snapshot["director"]["status"]>) {
    emit({ type: "director_status", status: { ...snap.director.status, ...patch } });
  }

  function schedulePing() {
    if (pingTimer) clearTimeout(pingTimer);
    pingTimer = null;
    const { mode, wakeEveryMin } = snap.director.settings;
    if (mode === "off" || snap.workspace.stopped) {
      setStatus({ nextPingAt: null });
      return;
    }
    const ms = Math.max(1, wakeEveryMin) * 60_000;
    setStatus({ nextPingAt: new Date(Date.now() + ms).toISOString() });
    pingTimer = setTimeout(() => wake("timer"), ms);
  }

  function inFocus(team: Team): boolean {
    const { scope, scopeProjectIds } = snap.director.settings;
    if (team.status !== "active") return false;
    if (scope === "pinned") return team.pinned;
    if (scope === "custom") return team.projectId !== null && scopeProjectIds.includes(team.projectId);
    return true;
  }

  interface ScanStep {
    entry: Omit<DirectorLogEntry, "id" | "at">;
    effect?: () => void;
  }

  function planScan(): ScanStep[] {
    const learning = snap.director.settings.mode === "learning";
    const steps: ScanStep[] = [];
    for (const team of snap.teams.filter(inFocus)) {
      const openItems = snap.workItems.filter((w) => w.teamId === team.id && w.status !== "done");
      if (openItems.length === 0) continue; // a team with no open work is left alone
      const pending = snap.cards.filter((c) => c.teamId === team.id && c.status === "pending");
      const idea = openItems.find((w) => w.status === "idea");
      if (team.paused) {
        steps.push({ entry: { threadLabel: team.name, action: "skipped", reason: "Paused by you." } });
      } else if (team.localOffline) {
        steps.push({ entry: { threadLabel: team.name, action: "skipped", reason: "Its linked machine is offline." } });
      } else if (pending[0]) {
        steps.push({
          entry: { threadLabel: team.name, action: "escalated", reason: `"${pending[0].title}" needs you. Left the card with you.` },
        });
      } else if (idea) {
        steps.push(
          learning
            ? {
                entry: {
                  threadLabel: team.name,
                  action: "escalated",
                  reason: `I'd queue "${idea.title}" so it doesn't sit. Asking first, since I'm still learning.`,
                },
              }
            : {
                entry: { threadLabel: team.name, action: "nudged", reason: `Queued "${idea.title}" so it doesn't sit as an idea.` },
                effect: () => {
                  emit({ type: "work_item_upsert", item: { ...idea, status: "queued", addedBy: "director", updatedAt: nowIso() } });
                  record("director", "Director", team.id, `Queued "${idea.title}"`);
                },
              },
        );
      } else if (liveWorkers(team.id).length > 0) {
        steps.push({ entry: { threadLabel: team.name, action: "skipped", reason: "Workers are running and nothing is needed from you." } });
      } else {
        steps.push({ entry: { threadLabel: team.name, action: "checked", reason: "Open work, no one running. Told its member." } });
      }
    }
    return steps;
  }

  function runScan() {
    const director = agentById(DIRECTOR_ID);
    if (!director) return;
    const steps = planScan();
    const signature = JSON.stringify(steps.map((s) => s.entry));
    if (signature === lastScanSignature) {
      // The cheap check: nothing in focus changed, so no model turn is spent.
      emit({
        type: "director_log",
        entry: { id: nid("dl"), at: nowIso(), threadLabel: "All teams", action: "checked", reason: "Nothing changed since the last scan. No turn spent." },
      });
      eventMessage(director.id, "Scanned. Nothing changed, so no turn was spent.");
      return;
    }
    lastScanSignature = signature;
    setState(director.id, "thinking", "Scanning the teams in focus");
    steps.forEach((step, index) => {
      after(director.id, 600 + index * 700, () => {
        emit({ type: "director_log", entry: { id: nid("dl"), at: nowIso(), ...step.entry } });
        step.effect?.();
      });
    });
    after(director.id, 600 + steps.length * 700 + 300, () => {
      const count = (action: string) => steps.filter((s) => s.entry.action === action).length;
      const bits = [
        `Checked ${steps.length} ${steps.length === 1 ? "team" : "teams"} with open work.`,
        count("escalated") ? `${count("escalated")} need${count("escalated") === 1 ? "s" : ""} you.` : "",
        count("nudged") ? `Queued ${count("nudged")} idle ${count("nudged") === 1 ? "item" : "items"}.` : "",
        count("skipped") ? `${count("skipped")} left alone.` : "",
        "Details are in the log.",
      ];
      stream(director, bits.filter(Boolean).join(" "));
    });
  }

  function wake(reason: "timer" | "manual") {
    const director = agentById(DIRECTOR_ID);
    if (!director) return;
    const stopped = snap.teams.filter(
      (t) => inFocus(t) && snap.cards.some((c) => c.teamId === t.id && c.status === "pending"),
    ).length;
    eventMessage(director.id, reason === "timer" ? "Woke on the timer" : "Woke on your ping");
    setStatus({
      lastPingAt: nowIso(),
      lastPingSummary: `Woke to pick from ${stopped} stopped ${stopped === 1 ? "team" : "teams"}`,
    });
    runScan();
    schedulePing();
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

    sendMessage(agentId, text) {
      const agent = agentById(agentId);
      if (!agent || agent.kind === "worker") return;
      post({ id: nid("m"), kind: "text", threadId: agent.id, author: "user", agentId: null, text, createdAt: nowIso(), streaming: false });
      touch(agent.teamId);
      const team = teamById(agent.teamId);
      for (const mate of snap.agents.filter((a) => a.kind === "member" && a.teamId === agent.teamId && a.id !== agent.id)) {
        if (agent.teamId && text.includes(`@${mate.name}`)) eventMessage(agent.id, `${mate.name} was brought into this thread`);
      }
      if (snap.workspace.stopped) {
        eventMessage(agent.id, "Everything is stopped. This will be picked up when you resume.", "warn");
        return;
      }
      if (team?.paused) {
        eventMessage(agent.id, "This team is paused. It will pick this up when you resume it.", "warn");
        return;
      }
      if (agent.state === "thinking" || agent.state === "working") {
        queued.set(agent.id, [...(queued.get(agent.id) ?? []), text]);
        eventMessage(agent.id, "Queued. It runs when the current turn finishes.");
        return;
      }
      runTurn(agent.id, text);
    },

    stopTurn(agentId) {
      const agent = agentById(agentId);
      if (!agent) return;
      clearTimers(agentId);
      queued.delete(agentId);
      for (const message of snap.threads) {
        if (message.threadId === agentId && message.kind === "text" && message.streaming) post({ ...message, streaming: false });
      }
      setState(agentId, "idle", null);
      eventMessage(agentId, "Stopped by you.", "warn");
    },

    decideCard(cardId, decision, options: DecideCardOptions = {}) {
      const card = snap.cards.find((c) => c.id === cardId);
      if (!card || card.kind === "info" || card.status !== "pending") return;
      const agent = agentById(card.agentId);
      const raiser = agentById(card.raisedByAgentId);
      const approved = decision === "approved";
      const edited = approved && options.editedPayload !== undefined;
      const decidedAt = nowIso();

      const updated: Card =
        card.kind === "approval"
          ? {
              ...card,
              status: decision,
              decidedAt,
              note: options.note ?? null,
              edited,
              payload: edited ? (options.editedPayload ?? card.payload) : card.payload,
            }
          : {
              ...card,
              status: decision,
              decidedAt,
              note: options.note ?? null,
              edited,
              body: edited ? (options.editedPayload ?? card.body) : card.body,
            };
      emit({ type: "card_upsert", card: updated });
      record("approval", "You", card.teamId, `${approved ? (edited ? "Edited and approved" : "Approved") : "Rejected"}: ${card.title}`);

      if (approved && options.always) {
        const rule = { id: nid("r"), teamId: card.teamId, action: card.action, label: card.title, uses: 0, createdAt: nowIso() };
        emit({ type: "rule_upsert", rule });
        record("rule", "You", card.teamId, `Set a standing rule: always allow "${card.title}"`);
      }

      if (!agent) return;
      const label = approved
        ? card.kind === "draft_email"
          ? `Sent to ${card.to}${edited ? " with your edits" : ""}.`
          : `Approved${edited ? " with your edits" : ""}${options.always ? ", and always allowed from now on" : ""}.`
        : `Rejected${options.note ? `: "${options.note}"` : "."}`;
      eventMessage(agent.id, label, approved ? "good" : "warn");

      if (approved && card.action === "go_autonomous") {
        emit({ type: "director_settings", settings: { ...snap.director.settings, mode: "autonomous" } });
      }
      if (approved && card.action === "cross_team") {
        after(agent.id, 900, () => stream(agent, "Carried the request across and logged it. From now on I'll relay between these two teams without asking."));
        record("cross_team", "Director", null, card.payload);
      }
      if (raiser && raiser.kind === "worker" && !raiser.archivedAt) {
        if (approved) {
          setState(raiser.id, "working", "Carrying on after your approval");
          const blocked = snap.workItems.find((w) => w.id === raiser.workItemId);
          if (blocked) emit({ type: "work_item_upsert", item: { ...blocked, status: "working", updatedAt: nowIso() } });
          after(raiser.id, 6000, () => finishWorker(raiser.id));
        } else {
          setState(raiser.id, "thinking", "Rethinking after your note");
        }
      }
      if (!approved && options.note && agent.kind !== "director") {
        after(agent.id, 900, () => stream(agent, "Understood. I'll take another run at it with that in mind."));
      }
    },

    removeRule(ruleId) {
      const rule = snap.rules.find((r) => r.id === ruleId);
      emit({ type: "rule_removed", id: ruleId });
      if (rule) record("rule", "You", rule.teamId, `Removed the rule ${rule.label}`);
    },

    createProject(name: string): Project {
      const project: Project = {
        id: nid("p"),
        name: name.trim() || "New project",
        color: PALETTE[(snap.projects.length * 3) % PALETTE.length] ?? "#7c83f5",
      };
      emit({ type: "project_upsert", project });
      record("team", "You", null, `Created project ${project.name}`);
      return project;
    },

    createTeam(input: CreateTeamInput): Team {
      const teamId = nid("t");
      const template = snap.templates.find((t) => t.id === input.templateId);
      const guess = staffFor(input.firstMessage);
      const roles = template ? template.roles : [{ title: guess.title, icon: guess.icon }];
      const members: Agent[] = roles.map((role, index) => ({
        id: nid("a"),
        name: MEMBER_NAMES[(snap.agents.length + index) % MEMBER_NAMES.length] ?? "Mira",
        title: role.title,
        kind: "member",
        teamId,
        spawnedByAgentId: null,
        workItemId: null,
        state: "idle",
        currentAction: null,
        color: PALETTE[(snap.agents.length + index) % PALETTE.length] ?? "#7c83f5",
        icon: role.icon,
        model: "claude-opus-5-5",
        createdAt: nowIso(),
        archivedAt: null,
      }));
      const isChat = !template && guess.title === "Generalist";
      const team: Team = {
        id: teamId,
        name: input.name?.trim() || titleFrom(input.firstMessage),
        goal: isChat ? null : input.firstMessage,
        projectId: input.projectId ?? null,
        status: "active",
        paused: false,
        pinned: false,
        priority: "normal",
        memberIds: members.map((m) => m.id),
        workerCap: template?.workerCap ?? 3,
        budgetMonthlyUsd: null,
        planShareLimitPct: null,
        spentMonthUsd: 0,
        planShareUsedPct: 0,
        localFolder: null,
        localOffline: false,
        lastActivityAt: nowIso(),
        createdAt: nowIso(),
      };
      emit({ type: "team_upsert", team });
      for (const member of members) emit({ type: "agent_upsert", agent: member });
      record("team", "You", team.id, `Created team ${team.name}`);

      const first = members[0];
      const names = members.map((m) => `${m.name} (${m.title})`).join(" and ");
      const why = template ? `you picked the ${template.name} template` : guess.why;
      const director = agentById(DIRECTOR_ID);
      if (director) {
        post({
          id: nid("m"),
          kind: "text",
          threadId: director.id,
          author: "agent",
          agentId: director.id,
          text: `Staffed ${team.name} with ${names}, because ${why}. It has started. You can change the line-up on the team page.`,
          createdAt: nowIso(),
          streaming: false,
        });
        record("director", "Director", team.id, `Staffed ${team.name} with ${names}`);
      }
      if (first) {
        eventMessage(first.id, `The Director staffed this team with ${names}`);
        post({ id: nid("m"), kind: "text", threadId: first.id, author: "user", agentId: null, text: input.firstMessage, createdAt: nowIso(), streaming: false });
        after(first.id, 500, () => runTurn(first.id, input.firstMessage));
      }
      return team;
    },

    updateTeam(teamId, patch: TeamPatch) {
      const team = teamById(teamId);
      if (!team) return;
      emit({ type: "team_upsert", team: { ...team, ...patch } });
      if (patch.paused !== undefined && patch.paused !== team.paused) {
        record("safety", "You", teamId, patch.paused ? `Paused ${team.name}` : `Resumed ${team.name}`);
        const bots = snap.agents.filter((a) => a.teamId === teamId && !a.archivedAt);
        if (patch.paused) freeze(bots, "Paused");
        else thaw(bots);
      }
      if (patch.projectId !== undefined && patch.projectId !== team.projectId) {
        const project = snap.projects.find((p) => p.id === patch.projectId);
        record("team", "You", teamId, project ? `Moved ${team.name} into ${project.name}` : `Took ${team.name} out of its project`);
      }
      if (patch.status && patch.status !== team.status) {
        const verb = patch.status === "archived" ? "Archived" : patch.status === "parked" ? "Parked" : "Reopened";
        record("team", "You", teamId, `${verb} ${team.name}`);
        if (patch.status === "archived") {
          for (const connection of snap.connections.filter((c) => c.teamIds.includes(teamId))) {
            emit({ type: "connection_upsert", connection: { ...connection, teamIds: connection.teamIds.filter((id) => id !== teamId) } });
          }
        }
      }
    },

    saveTeamAsTemplate(teamId, name) {
      const team = teamById(teamId);
      if (!team) return;
      const roles = team.memberIds
        .map((id) => agentById(id))
        .filter((a): a is Agent => Boolean(a))
        .map((a) => ({ title: a.title, icon: a.icon }));
      emit({ type: "template_upsert", template: { id: nid("tpl"), name, roles, workerCap: team.workerCap } });
    },

    updateAgent(agentId, patch: AgentPatch) {
      const agent = agentById(agentId);
      if (agent) emit({ type: "agent_upsert", agent: { ...agent, ...patch } });
    },

    promoteWorker(agentId) {
      const worker = agentById(agentId);
      const team = teamById(worker?.teamId);
      if (!worker || !team || worker.kind !== "worker") return;
      clearTimers(worker.id);
      emit({
        type: "agent_upsert",
        agent: {
          ...worker,
          kind: "member",
          title: "Specialist",
          state: "idle",
          currentAction: null,
          archivedAt: null,
          name: MEMBER_NAMES[snap.agents.length % MEMBER_NAMES.length] ?? worker.name,
        },
      });
      emit({ type: "team_upsert", team: { ...team, memberIds: [...team.memberIds, worker.id] } });
      eventMessage(worker.id, `Kept on as a permanent member. Previously the worker "${worker.name}".`, "good");
      record("team", "You", team.id, `Promoted worker ${worker.name} to a member`);
    },

    addWorkItem(teamId, title) {
      const team = teamById(teamId);
      if (!team) return;
      emit({
        type: "work_item_upsert",
        item: {
          id: nid("w"),
          title,
          teamId,
          assigneeAgentId: team.memberIds[0] ?? null,
          addedBy: "owner",
          status: "queued",
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
      });
      touch(teamId);
    },

    moveWorkItem(itemId, status: WorkStatus) {
      const workItem = snap.workItems.find((w) => w.id === itemId);
      if (!workItem || workItem.status === status) return;
      emit({ type: "work_item_upsert", item: { ...workItem, status, updatedAt: nowIso() } });
      touch(workItem.teamId);
      const assignee = agentById(workItem.assigneeAgentId);
      const team = teamById(workItem.teamId);
      if (status === "working" && assignee && !assignee.archivedAt && !team?.paused && !snap.workspace.stopped) {
        setState(assignee.id, "working", `Picking up "${workItem.title}"`);
        if (assignee.kind === "member") after(assignee.id, 4000, () => setState(assignee.id, "idle", null));
      }
    },

    createRoutine(input: CreateRoutineInput) {
      const team = teamById(input.teamId);
      const member = agentById(input.memberId);
      if (!team || !member || member.teamId !== team.id || member.kind !== "member") return;
      emit({
        type: "routine_upsert",
        routine: {
          id: nid("rt"),
          teamId: team.id,
          memberId: member.id,
          name: input.name.trim() || "New routine",
          schedule: input.schedule.trim() || "Every day at 9:00",
          paused: false,
          lastRunAt: null,
          nextRunAt: new Date(Date.now() + DAY).toISOString(),
        },
      });
      eventMessage(member.id, `You set up a routine: ${input.name.trim()} (${input.schedule.trim()})`);
      record("team", "You", team.id, `Set up the routine ${input.name.trim()} for ${member.name}`);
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
          teamId: note.teamId,
          title: note.title,
          body: note.body,
          authorAgentId: existing?.authorAgentId ?? null,
          updatedAt: nowIso(),
        },
      });
    },

    removeNote(noteId) {
      emit({ type: "note_removed", id: noteId });
    },

    setConnectionGranted(connectionId, teamId, granted) {
      const connection = snap.connections.find((c) => c.id === connectionId);
      const team = teamById(teamId);
      if (!connection || !team) return;
      const teamIds = granted
        ? [...new Set([...connection.teamIds, teamId])]
        : connection.teamIds.filter((id) => id !== teamId);
      emit({ type: "connection_upsert", connection: { ...connection, teamIds } });
      record("safety", "You", teamId, `${granted ? "Granted" : "Removed"} ${connection.label} ${granted ? "to" : "from"} ${team.name}`);
    },

    updateWorkspace(patch) {
      const before = snap.workspace;
      emit({ type: "workspace", workspace: { ...before, ...patch } });
      if (patch.stopped !== undefined && patch.stopped !== before.stopped) {
        record("safety", "You", null, patch.stopped ? "Stopped everything" : "Resumed everything");
        const bots = snap.agents.filter((a) => !a.archivedAt);
        if (patch.stopped) freeze(bots, "Stopped");
        else thaw(bots);
        schedulePing();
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
      if (settings.mode !== prev.mode) record("director", "You", null, `Set the Director to ${settings.mode}`);
      if (settings.mode !== prev.mode || settings.wakeEveryMin !== prev.wakeEveryMin) schedulePing();
    },

    removeDirectorLearning(learningId) {
      emit({ type: "learning_removed", id: learningId });
    },

    resetDirectorChat() {
      emit({ type: "thread_cleared", threadId: DIRECTOR_ID });
      eventMessage(DIRECTOR_ID, "Chat reset. Learnings and settings kept.");
    },
  };
}
