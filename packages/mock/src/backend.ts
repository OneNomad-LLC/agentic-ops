import type {
  Agent,
  AgentKind,
  AgentState,
  Card,
  CreateAgentInput,
  DirectorLogEntry,
  DirectorSettings,
  Message,
  OpsBackend,
  OpsEvent,
  Snapshot,
  SpawnTeamInput,
  Team,
  ToolCall,
  WorkItem,
  WorkStatus,
} from "@agentic-ops/shared";
import { applyEvents } from "@agentic-ops/shared";
import { AVATAR_SHAPES, PALETTE, seedSnapshot } from "./seed";

let seq = 0;
const nid = (prefix: string) => `${prefix}_${(++seq).toString(36)}${Date.now().toString(36).slice(-3)}`;
const nowIso = () => new Date().toISOString();

interface ToolSpec {
  name: string;
  summary: string;
  input?: string;
  output?: string;
}

interface ResponseSpec {
  tools: ToolSpec[];
  text: string;
  card?: Card;
}

const TOOL_POOLS: Record<AgentKind, ToolSpec[]> = {
  director: [
    { name: "read_threads", summary: "Reading your open threads", output: "7 threads, 2 need a decision" },
    { name: "check_work", summary: "Checking the work board", output: "4 items moving, 1 blocked" },
  ],
  assistant: [
    { name: "search_notes", summary: "Searching your notes", output: "3 results across 2 notebooks" },
    { name: "read_calendar", summary: "Checking your calendar", output: "Nothing conflicting this week" },
  ],
  worker: [
    { name: "read_file", summary: "Opening the project brief", output: "brief.md, 2.1 KB" },
    { name: "shell", summary: "Running the check suite", output: "14 passed, 0 failed" },
  ],
};

const REPLY_POOLS: Record<AgentKind, string[]> = {
  director: [
    "Checked your focus. Nothing is on fire: four items are moving and one is waiting on you. I'll keep watching and ping you when something needs a decision.",
    "Here's the state of play. The Acme team is mid-flight, Jenny's draft is with you, and Diego's harvest report is queued. Want me to nudge anything?",
  ],
  assistant: [
    "Done. I pulled the context together and left the result here. Tell me if you want it filed somewhere.",
    "On it. I'll draft something you can react to instead of rewriting from scratch.",
  ],
  worker: [
    "Making progress. I'll post what I find here and flag anything that needs your call.",
    "Started on it. The first pass looks clean, so I'll keep going and report when it's ready for review.",
  ],
};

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

export function createMockBackend(): OpsBackend {
  let snap: Snapshot = seedSnapshot();
  const listeners = new Set<(events: OpsEvent[]) => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let scans = 0;
  let pingTimer: ReturnType<typeof setTimeout> | null = null;

  function emit(...events: OpsEvent[]) {
    snap = applyEvents(snap, events);
    for (const listener of listeners) listener(events);
  }

  function after(ms: number, fn: () => void) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  }

  function findAgent(id: string): Agent | undefined {
    return snap.agents.find((agent) => agent.id === id);
  }

  function director(): Agent | undefined {
    return snap.agents.find((agent) => agent.kind === "director");
  }

  function setState(agentId: string, state: AgentState, currentAction: string | null) {
    emit({ type: "agent_state", agentId, state, currentAction });
  }

  function textMessage(threadId: string, author: "user" | "agent", agentId: string | null, body: string): Message {
    return {
      id: nid("m"),
      kind: "text",
      threadId,
      author,
      agentId,
      text: body,
      createdAt: nowIso(),
      streaming: false,
    };
  }

  function eventMessage(threadId: string, body: string, tone: "muted" | "good" | "warn" = "muted"): Message {
    return { id: nid("m"), kind: "event", threadId, text: body, tone, createdAt: nowIso() };
  }

  function streamAgent(agent: Agent, body: string, card?: Card) {
    const messageId = nid("m");
    const createdAt = nowIso();
    const base: Message = {
      id: messageId,
      kind: "text",
      threadId: agent.id,
      author: "agent",
      agentId: agent.id,
      text: "",
      createdAt,
      streaming: true,
    };
    emit({ type: "message_upsert", message: base });
    setState(agent.id, "working", "Writing a reply");
    const chunks = chunkWords(body, 6);
    chunks.forEach((chunk, index) => {
      after(30 + index * 30, () => {
        emit({ type: "text_delta", messageId, text: chunk });
        if (index === chunks.length - 1) {
          emit({ type: "message_upsert", message: { ...base, text: body, streaming: false } });
          if (card) {
            emit({ type: "card_upsert", card });
            emit({
              type: "message_upsert",
              message: {
                id: nid("m"),
                kind: "card",
                threadId: agent.id,
                agentId: agent.id,
                cardId: card.id,
                createdAt: nowIso(),
              },
            });
          }
          setState(agent.id, "done", null);
          after(2600, () => setState(agent.id, "idle", null));
        }
      });
    });
  }

  function pickResponse(agent: Agent, userText: string): ResponseSpec {
    const lower = userText.toLowerCase();
    const pool = TOOL_POOLS[agent.kind];
    const tool = pool[Math.floor(Math.random() * pool.length)] ?? { name: "read_file", summary: "Reading your notes" };

    if (/email|draft/.test(lower) && agent.kind !== "director") {
      return {
        tools: [{ name: "gmail_search", summary: "Searching sent mail for context", output: "2 matching threads" }],
        text: "Here's a draft for your look. Send it when you're happy with it.",
        card: {
          id: nid("c"),
          kind: "draft_email",
          agentId: agent.id,
          businessId: agent.businessId,
          title: `Draft from "${userText.slice(0, 40)}"`,
          summary: "Written in your voice. Edit or discard before it sends.",
          from: "matt@onenomad.dev",
          to: "chad@acme.com",
          subject: "Quick follow-up",
          body: "Hi,\n\nFollowing up on this with the details you asked for. Happy to walk through anything.\n\nMatt",
          status: "pending",
          decidedAt: null,
        },
      };
    }

    if (/deploy|retry|stuck/.test(lower)) {
      return {
        tools: [tool],
        text: "I've asked for a retry. It's on a card for you, so nothing runs until you say so.",
        card: {
          id: nid("c"),
          kind: "approval",
          agentId: agent.id,
          businessId: agent.businessId,
          title: "Retry the action",
          summary: "The last attempt stopped on a rate limit.",
          action: `retry: ${agent.name.toLowerCase()}-task`,
          detail: "Retry the failed step now. The payload is unchanged from the last attempt.",
          risk: "low",
          status: "pending",
          decidedAt: null,
          note: null,
        },
      };
    }

    const replies = REPLY_POOLS[agent.kind];
    const reply = replies[Math.floor(Math.random() * replies.length)] ?? "On it.";
    return { tools: [tool], text: reply };
  }

  interface ScanStep {
    delay: number;
    entry?: DirectorLogEntry;
    effect?: () => void;
    summary?: string;
  }

  function scanPlan(): ScanStep[] {
    const omar = findAgent("a_omar");
    const jenny = findAgent("a_jenny");
    const diego = findAgent("a_diego");
    const priya = findAgent("a_priya");
    const omarNeedsApproval = snap.cards.some(
      (c) => c.kind === "approval" && c.agentId === "a_omar" && c.status === "pending",
    );

    if (scans % 2 === 1) {
      // The full plan: unblock, escalate, nudge, skip.
      return [
        {
          delay: 700,
          entry: {
            id: nid("dl"),
            at: nowIso(),
            threadLabel: "Omar — checkout crash",
            action: "checked",
            reason: "Stalled on the staging deploy retry.",
          },
        },
        omarNeedsApproval
          ? {
              delay: 900,
              entry: {
                id: nid("dl"),
                at: nowIso(),
                threadLabel: "Omar — checkout crash",
                action: "escalated",
                reason: "The retry needs your approval. Left the card with you.",
              },
            }
          : {
              delay: 900,
              entry: {
                id: nid("dl"),
                at: nowIso(),
                threadLabel: "Omar — checkout crash",
                action: "unblocked",
                reason: "The retry path is open. Moved the item back to working.",
              },
              effect: () => {
                const item = snap.workItems.find((w) => w.id === "w1");
                if (item) emit({ type: "work_item_upsert", item: { ...item, status: "working", updatedAt: nowIso() } });
                if (omar) setState(omar.id, "working", "Retrying the deploy");
              },
            },
        {
          delay: 900,
          entry: {
            id: nid("dl"),
            at: nowIso(),
            threadLabel: "Jenny — Acme follow-up",
            action: "escalated",
            reason: "The draft has been waiting on you since yesterday.",
          },
          effect: () => {
            if (jenny) setState(jenny.id, "waiting", "Holding a draft for you");
          },
        },
        {
          delay: 900,
          entry: {
            id: nid("dl"),
            at: nowIso(),
            threadLabel: "Diego — Q3 harvest report",
            action: "nudged",
            reason: "Queued it so it doesn't sit as an idea.",
          },
          effect: () => {
            const item = snap.workItems.find((w) => w.id === "w5");
            if (item) emit({ type: "work_item_upsert", item: { ...item, status: "queued", updatedAt: nowIso() } });
            if (diego) setState(diego.id, "thinking", "Reading the harvest brief");
          },
        },
        {
          delay: 800,
          entry: {
            id: nid("dl"),
            at: nowIso(),
            threadLabel: "Priya — security review prep",
            action: "skipped",
            reason: "Running, and nothing is needed from you.",
          },
          effect: () => {
            if (priya) setState(priya.id, "idle", null);
            if (diego) after(2600, () => setState(diego.id, "idle", null));
          },
        },
        {
          delay: 600,
          summary: omarNeedsApproval
            ? "Checked five threads. Omar's deploy retry and Jenny's Acme email both need you, so I left those cards with you. Queued Diego's harvest report. Priya is on track."
            : "Checked five threads. Unblocked Omar's deploy retry and moved it back to working, escalated Jenny's Acme email to you, and queued Diego's harvest report. Priya is on track. Jenny's draft is the one thing still waiting on you.",
        },
      ];
    }

    // The quiet plan: nothing changed.
    return [
      {
        delay: 600,
        entry: {
          id: nid("dl"),
          at: nowIso(),
          threadLabel: "All threads",
          action: "checked",
          reason: "Nothing changed since the last scan.",
        },
      },
      {
        delay: 500,
        summary: "All clear. No thread needs anything right now, so I'll keep watching.",
      },
    ];
  }

  function setStatus(patch: Partial<Snapshot["director"]["status"]>) {
    emit({ type: "director_status", status: { ...snap.director.status, ...patch } });
  }

  function schedulePing() {
    if (pingTimer) clearTimeout(pingTimer);
    pingTimer = null;
    const { mode, wakeEveryMin } = snap.director.settings;
    if (mode === "off") {
      setStatus({ nextPingAt: null });
      return;
    }
    const ms = Math.max(1, wakeEveryMin) * 60_000;
    setStatus({ nextPingAt: new Date(Date.now() + ms).toISOString() });
    pingTimer = setTimeout(() => wake("timer"), ms);
  }

  function wake(reason: "timer" | "manual") {
    const d = director();
    if (!d) return;
    const stopped = snap.agents.filter((a) => a.state === "waiting" || a.state === "blocked").length;
    emit({
      type: "message_upsert",
      message: eventMessage(d.id, reason === "timer" ? "Woke on the timer" : "Woke on your ping"),
    });
    setStatus({
      lastPingAt: nowIso(),
      lastPingSummary: `Woke to pick from ${stopped} stopped ${stopped === 1 ? "thread" : "threads"}`,
    });
    runScan();
    schedulePing();
  }

  function runScan() {
    const d = director();
    if (!d) return;
    scans += 1;
    setState(d.id, "thinking", "Scanning your focus");
    const steps = scanPlan();
    let elapsed = 0;
    for (const step of steps) {
      elapsed += step.delay;
      const at = elapsed;
      after(at, () => {
        if (step.entry) emit({ type: "director_log", entry: step.entry });
        step.effect?.();
      });
    }
    const summaryStep = steps.find((s) => s.summary);
    if (summaryStep) {
      after(elapsed + 400, () => streamAgent(d, summaryStep.summary ?? ""));
    }
  }

  schedulePing();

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
      const agent = findAgent(agentId);
      if (!agent) return;
      emit({ type: "message_upsert", message: textMessage(agentId, "user", null, text) });

      if (agent.kind === "director" && /\b(scan|check in|status)\b/i.test(text)) {
        this.runDirectorScan();
        return;
      }

      const response = pickResponse(agent, text);
      setState(agent.id, "thinking", "Thinking");
      after(500 + Math.random() * 300, () => {
        response.tools.forEach((toolSpec, index) => {
          const callId = nid("t");
          after(index * 800, () => {
            const running: ToolCall = {
              name: toolSpec.name,
              summary: toolSpec.summary,
              status: "running",
              input: toolSpec.input ?? null,
              output: null,
            };
            emit({
              type: "message_upsert",
              message: { id: callId, kind: "tool", threadId: agentId, agentId, call: running, createdAt: nowIso() },
            });
            after(700, () => {
              emit({
                type: "message_upsert",
                message: {
                  id: callId,
                  kind: "tool",
                  threadId: agentId,
                  agentId,
                  call: { ...running, status: "done", output: toolSpec.output ?? null },
                  createdAt: nowIso(),
                },
              });
            });
          });
        });
        after(500 + response.tools.length * 800 + 300, () => streamAgent(agent, response.text, response.card));
      });
    },

    decideCard(cardId, decision, note) {
      const card = snap.cards.find((c) => c.id === cardId);
      if (!card) return;
      const agent = findAgent(card.agentId);
      const decidedAt = nowIso();

      const updated: Card =
        decision === "approved"
          ? card.kind === "approval"
            ? { ...card, status: "approved", decidedAt }
            : card.kind === "draft_email"
              ? { ...card, status: "sent", decidedAt }
              : card
          : card.kind === "approval"
            ? { ...card, status: "rejected", decidedAt, note: note ?? null }
            : card.kind === "draft_email"
              ? { ...card, status: "discarded", decidedAt }
              : card;

      emit({ type: "card_upsert", card: updated });

      if (agent) {
        const label =
          card.kind === "draft_email"
            ? decision === "approved"
              ? `Sent to ${card.to}.`
              : "Draft discarded."
            : decision === "approved"
              ? "Approved. Carrying on."
              : "Rejected.";
        emit({ type: "message_upsert", message: eventMessage(agent.id, label, decision === "approved" ? "good" : "warn") });

        if (card.kind === "approval" && decision === "approved") {
          setState(agent.id, "working", "Carrying on");
          const item = snap.workItems.find((w) => w.assigneeAgentId === agent.id && w.status === "blocked");
          if (item) emit({ type: "work_item_upsert", item: { ...item, status: "working", updatedAt: nowIso() } });
          after(1500, () => streamAgent(agent, "On it. I'll report back when it's done."));
        }
      }
    },

    runDirectorScan() {
      runScan();
    },

    pingDirector() {
      wake("manual");
    },

    updateDirectorSettings(patch: Partial<DirectorSettings>) {
      const prev = snap.director.settings;
      const settings = { ...prev, ...patch };
      emit({ type: "director_settings", settings });
      if (settings.mode !== prev.mode || settings.wakeEveryMin !== prev.wakeEveryMin) schedulePing();
    },

    removeDirectorLearning(learningId: string) {
      emit({ type: "learning_removed", learningId });
    },

    resetDirectorChat() {
      const d = director();
      if (!d) return;
      emit({ type: "thread_cleared", threadId: d.id });
      emit({ type: "message_upsert", message: eventMessage(d.id, "Chat reset. Learnings and settings kept.") });
    },

    spawnTeam(input: SpawnTeamInput): Team {
      const d = director();
      const teamId = nid("team");
      const business = snap.businesses.find((b) => b.id === input.businessId);
      const members: Agent[] = input.roles.map((role, index) => ({
        id: nid("a"),
        name: role.name,
        title: role.title,
        kind: "worker",
        businessId: input.businessId,
        teamId,
        state: "idle",
        currentAction: null,
        color: PALETTE[(snap.agents.length + index) % PALETTE.length] ?? "#6366f1",
        shape: AVATAR_SHAPES[index % AVATAR_SHAPES.length] ?? "circle",
        model: "claude-sonnet-5-5",
        tools: ["Browser", "Shell", "Files"],
        budgetDailyUsd: Math.max(1, Math.round(input.budgetSliceUsd / Math.max(1, input.roles.length))),
        pinned: false,
        hidden: false,
        createdAt: nowIso(),
      }));

      const team: Team = {
        id: teamId,
        businessId: input.businessId,
        directorAgentId: d?.id ?? "",
        name: input.name,
        goal: input.goal,
        memberAgentIds: members.map((m) => m.id),
        budgetSliceUsd: input.budgetSliceUsd,
        createdAt: nowIso(),
      };

      emit({ type: "team_upsert", team });
      for (const member of members) emit({ type: "agent_upsert", agent: member });

      if (d) {
        const card: Card = {
          id: nid("c"),
          kind: "team_message",
          agentId: d.id,
          businessId: input.businessId,
          title: `Team ${input.name} is live`,
          summary: `Coordinated under ${business?.name ?? input.businessId}.`,
          senderAgentId: d.id,
          recipients: members.map((m) => m.id),
          lines: [`Goal: ${input.goal}`, `Budget slice: $${input.budgetSliceUsd}/day`, ...members.map((m) => `${m.name} — ${m.title}`)],
          status: "info",
        };
        emit({ type: "card_upsert", card });
        emit({
          type: "message_upsert",
          message: {
            id: nid("m"),
            kind: "card",
            threadId: d.id,
            agentId: d.id,
            cardId: card.id,
            createdAt: nowIso(),
          },
        });
      }

      members.forEach((member, index) => {
        after(900 + index * 600, () => {
          setState(member.id, "thinking", "Setting up a workspace");
          after(1300, () => {
            setState(member.id, "working", "Reading the brief");
            after(3200, () => setState(member.id, "idle", null));
          });
        });
      });

      return team;
    },

    createAgent(input: CreateAgentInput): Agent {
      const agent: Agent = {
        id: nid("a"),
        name: input.name,
        title: input.title,
        kind: input.kind,
        businessId: input.businessId,
        teamId: null,
        state: "idle",
        currentAction: null,
        color: input.color,
        shape: input.shape,
        model: input.model,
        tools: input.tools,
        budgetDailyUsd: input.budgetDailyUsd,
        pinned: false,
        hidden: false,
        createdAt: nowIso(),
      };
      emit({ type: "agent_upsert", agent });
      return agent;
    },

    moveWorkItem(itemId, status: WorkStatus) {
      const item = snap.workItems.find((w) => w.id === itemId);
      if (!item) return;
      emit({ type: "work_item_upsert", item: { ...item, status, updatedAt: nowIso() } });

      const agent = item.assigneeAgentId ? findAgent(item.assigneeAgentId) : undefined;
      if (agent && agent.kind !== "director") {
        switch (status) {
          case "working":
            setState(agent.id, "working", `Working on "${item.title}"`);
            break;
          case "queued":
            setState(agent.id, "thinking", `Reading "${item.title}"`);
            break;
          case "waiting":
            setState(agent.id, "waiting", "Waiting on you");
            break;
          case "blocked":
            setState(agent.id, "blocked", null);
            break;
          case "done":
            setState(agent.id, "done", null);
            after(2200, () => setState(agent.id, "idle", null));
            break;
          case "idea":
            setState(agent.id, "idle", null);
            break;
        }
      }
    },

    setAgentPinned(agentId, pinned) {
      const agent = findAgent(agentId);
      if (agent) emit({ type: "agent_upsert", agent: { ...agent, pinned } });
    },

    setAgentHidden(agentId, hidden) {
      const agent = findAgent(agentId);
      if (agent) emit({ type: "agent_upsert", agent: { ...agent, hidden } });
    },
  };
}

export type { WorkItem };