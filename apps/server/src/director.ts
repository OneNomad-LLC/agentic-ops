import type { Bot, DirectorLogEntry, OpsEvent, Project } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { DIRECTOR_ID } from "./initial";
import { pingsGuarded } from "./limits";
import { nid, nowIso, short, type Ops } from "./ops";
import type { Runtime } from "./types";

/** After this many messages from the Director with no word from the owner, a chat is the owner's to sort out. */
const MAX_NUDGES = 3;

export interface Director {
  /** Looks over everything in focus with plain code and logs what it finds. */
  scan(): void;
  /** The same look, then a turn if something can be moved. */
  wake(reason: "timer" | "ping"): void;
  /** Sets the timer again after its settings, or whether everything is stopped, have changed. */
  reschedule(): void;
  close(): void;
}

type Subject = Project | Bot;
const isBot = (subject: Subject): subject is Bot => "kind" in subject;

interface Finding {
  entry: Omit<DirectorLogEntry, "id" | "at">;
  /** What the Director is told about it, when there is something it could do. */
  brief?: string;
}

/** Something that has just begun to need the owner. */
interface Need {
  subject: Subject;
  /** For the owner, in the log. */
  reason: string;
  /** For the Director. */
  brief: string;
}

export function createDirector(ops: Ops, db: Database, runtime: Runtime): Director {
  db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const readSeen = db.prepare("SELECT value FROM settings WHERE key = 'director_seen'");
  const saveSeen = db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('director_seen', ?)");
  let timer: NodeJS.Timeout | undefined;
  const { snap } = ops;

  const log = (entry: Finding["entry"]) => ops.emit({ type: "director_log", entry: { id: nid("dl"), at: nowIso(), ...entry } });

  function inScope(subject: Subject): boolean {
    const { scope, scopeProjectIds } = snap().director.settings;
    if (scope === "pinned") return subject.pinned;
    if (scope === "custom") return !isBot(subject) && scopeProjectIds.includes(subject.id);
    return true;
  }
  const inFocus = (subject: Subject) => (isBot(subject) ? !subject.archivedAt : subject.status === "active") && inScope(subject);

  const lastSaid = (botId: string) => snap().threads.findLast((m) => m.threadId === botId && m.kind === "text");

  /** How often the Director has already pushed this bot since the owner last spoke to it. */
  function nudges(botId: string): number {
    let count = 0;
    for (const message of snap().threads.filter((m) => m.threadId === botId && m.kind === "text").reverse()) {
      if (message.kind !== "text") continue;
      if (message.author === "user") break;
      if (message.author === "director") count += 1;
    }
    return count;
  }

  /** A chat or agent that has come to a stop without waiting on the owner. */
  function isStalled(bot: Bot): boolean {
    if (bot.archivedAt || ops.holdReason(bot) || ops.liveSubchats(bot.id).length > 0 || ops.awaitsOwner(bot.id)) return false;
    // An agent of a project is there to be asked, so it may well have nothing to do.
    if (bot.projectAgent && bot.state === "idle" && !snap().workItems.some((item) => item.assigneeId === bot.id && item.status !== "done" && item.status !== "idea")) return false;
    // Waiting for a limit, a sign-in or a free slot sorts itself out.
    return (bot.state === "idle" || bot.state === "blocked") && !bot.currentAction?.startsWith("Waiting for");
  }

  function describe(bot: Bot): string {
    const last = lastSaid(bot.id);
    const state = bot.state === "blocked" || bot.state === "waiting" ? `${bot.state}, ${bot.currentAction ?? "no reason given"}` : "idle";
    const said = last?.kind === "text" ? ` It last said: "${short(last.text.replace(/\s+/g, " "), 400)}"` : "";
    return `- ${ops.isLead(bot) ? "lead" : bot.projectAgent ? "agent" : bot.kind} ${bot.id} "${bot.name}" (${state}).${said}`;
  }

  function examine(subject: Subject): Finding | null {
    const own = isBot(subject);
    const open = snap().workItems.filter(
      (item) => item.status !== "done" && item.status !== "idea" && (own ? !item.projectId && item.assigneeId === subject.id : item.projectId === subject.id),
    );
    const bots = own ? [subject] : snap().bots.filter((b) => b.projectId === subject.id && b.kind === "chat" && !b.archivedAt);
    const blocked = bots.filter((bot) => bot.state === "blocked");
    // Nothing open means nothing to keep moving.
    if (open.length === 0 && blocked.length === 0) return null;

    const entry = (action: DirectorLogEntry["action"], reason: string) => ({ subject: subject.name, action, reason });
    if (subject.paused) return { entry: entry("skipped", "Paused by you.") };
    if (!own && subject.localOffline) return { entry: entry("skipped", "The computer it works on is offline.") };
    const card = snap().cards.find((c) => c.status === "pending" && (own ? c.botId === subject.id : c.projectId === subject.id));
    if (card) return { entry: entry("escalated", `"${card.title}" needs you. Left the card with you.`) };
    const waiting = bots.find((bot) => bot.state === "waiting");
    if (waiting) return { entry: entry("escalated", `${waiting.name} is waiting on you: ${waiting.currentAction ?? "see its chat"}`) };
    const busy = (own ? [subject] : snap().bots.filter((b) => b.projectId === subject.id && !b.archivedAt)).some((b) => b.state === "working" || b.state === "thinking");
    if (busy) return { entry: entry("skipped", "Work is running and nothing is needed.") };

    const stalled = bots.filter(isStalled);
    // In a project only the lead can be moved, and it moves the others.
    const lead = own ? undefined : ops.leadOf(subject.id);
    const movable = (lead && stalled.length > 0 ? [lead] : stalled).filter((bot) => nudges(bot.id) < MAX_NUDGES);
    if (stalled.length > 0 && movable.length === 0) {
      return { entry: entry("escalated", `Pushed ${MAX_NUDGES} times without getting it moving. It needs you.`) };
    }
    const items = open.map((item) => `- ${item.id} [${item.status}] ${item.title}`).join("\n");
    const place = own ? "" : `\nProject ${subject.id} "${subject.name}", priority ${subject.priority}, lead ${lead?.id}`;
    return {
      entry: entry("checked", `${open.length} open ${open.length === 1 ? "item" : "items"}, nothing running.`),
      brief: [place.trim(), ...[...new Set([...movable, ...(lead ? stalled : [])])].map(describe), items && `Open work:\n${items}`].filter(Boolean).join("\n"),
    };
  }

  const survey = () =>
    [...snap().projects.filter(inFocus), ...snap().bots.filter((b) => b.kind === "agent" && inFocus(b))].flatMap((subject) => examine(subject) ?? []);

  const knownCards = new Set(snap().cards.map((card) => card.id));
  const waitingItems = new Set(snap().workItems.filter((item) => item.status === "waiting").map((item) => item.id));
  /** Why each bot is blocked, kept until it gets through a turn, so that retrying one that fails again does not go round in circles. */
  const blockedBy = new Map(snap().bots.filter((bot) => bot.state === "blocked").map((bot) => [bot.id, bot.currentAction]));

  /** The same things the app shows as waiting on the owner or blocked, each as it begins. */
  function needIn(event: OpsEvent): Need | null {
    const placeOf = (bot: Bot): Subject => ops.projectById(bot.projectId) ?? ops.botById(bot.parentId) ?? bot;
    if (event.type === "card_upsert") {
      const { card } = event;
      if (card.status !== "pending" || knownCards.has(card.id)) return null;
      knownCards.add(card.id);
      const asker = ops.botById(card.raisedById ?? card.botId);
      if (!asker || asker.id === DIRECTOR_ID) return null;
      return { subject: placeOf(asker), reason: `"${card.title}" needs you. Left the card with you.`, brief: `An approval card from ${asker.name}, in the chat of ${ops.botById(card.botId)?.name}: "${card.title}". ${card.summary}` };
    }
    if (event.type === "bot_state") {
      const { botId, state, currentAction } = event;
      const known = state === "blocked" && blockedBy.get(botId) === currentAction;
      if (state === "blocked") blockedBy.set(botId, currentAction);
      if (state === "waiting" || (state === "idle" && !currentAction)) blockedBy.delete(botId);
      const bot = ops.botById(botId);
      if (!bot || bot.id === DIRECTOR_ID || known || (state !== "waiting" && state !== "blocked")) return null;
      // The card has woken it already, and a limit lifts by itself.
      if (currentAction === "Waiting for your approval" || /^Waiting for the (limit|plan) /.test(currentAction ?? "")) return null;
      return { subject: placeOf(bot), reason: `${bot.name}: ${currentAction ?? "see its chat"}`, brief: describe({ ...bot, state, currentAction }) };
    }
    if (event.type === "work_item_upsert") {
      const { item } = event;
      if (item.status !== "waiting") waitingItems.delete(item.id);
      if (item.status !== "waiting" || waitingItems.has(item.id)) return null;
      waitingItems.add(item.id);
      const subject = ops.projectById(item.projectId) ?? ops.botById(item.assigneeId);
      return subject ? { subject, reason: `"${item.title}" is waiting on you.`, brief: `The board item ${item.id} "${item.title}" was moved to waiting on the owner.` } : null;
    }
    return null;
  }

  const unwatch = ops.watch((events) => {
    for (const event of events) {
      const need = needIn(event);
      if (!need || !snap().director.settings.enabled || !inScope(need.subject)) continue;
      const { subject, reason, brief } = need;
      log({ subject: subject.name, action: "escalated", reason });
      ops.eventMessage(DIRECTOR_ID, `${subject.name}: ${reason}`, "warn");
      runtime.deliver(DIRECTOR_ID, `<needs-owner>\n${isBot(subject) ? subject.name : `In the project "${subject.name}" (${subject.id})`}:\n${brief}\n</needs-owner>`);
    }
  });

  function setStatus(patch: Partial<ReturnType<typeof snap>["director"]["status"]>) {
    ops.emit({ type: "director_status", status: { ...snap().director.status, ...patch } });
  }

  function look(): Finding[] {
    const found = survey();
    for (const { entry } of found) log(entry);
    if (found.length === 0) log({ subject: "Everything", action: "checked", reason: "Nothing in focus has open work." });
    return found;
  }

  function wake(reason: "timer" | "ping") {
    const director = ops.botById(DIRECTOR_ID);
    if (!director || ops.holdReason(director)) return;
    const busy = director.state === "thinking" || director.state === "working";
    const briefs = survey().flatMap((finding) => finding.brief ?? []);
    const seen = JSON.stringify(briefs);
    const changed = (readSeen.get() as { value: string } | undefined)?.value !== seen;
    if (reason === "timer" && pingsGuarded(ops)) return setStatus({ lastPingAt: nowIso(), lastPingSummary: "Held back to save the plan" });
    // On the timer, a turn is only spent on something that is stopped and has changed since the last look.
    if (reason === "timer" && (busy || briefs.length === 0 || !changed)) {
      setStatus({ lastPingAt: nowIso(), lastPingSummary: briefs.length === 0 ? "Nothing was stopped" : "Nothing had changed" });
      return;
    }
    saveSeen.run(seen);
    look();
    setStatus({ lastPingAt: nowIso(), lastPingSummary: `${briefs.length} stopped` });
    ops.eventMessage(DIRECTOR_ID, reason === "timer" ? "Woke on the timer" : "Woke on your ping");
    runtime.deliver(DIRECTOR_ID, `${snap().director.settings.pingMessage}\n\n${briefs.length ? `Stopped right now:\n\n${briefs.join("\n\n")}` : "Nothing with open work is stopped right now."}`);
  }

  function reschedule() {
    clearTimeout(timer);
    const { enabled, wakeEveryMin } = snap().director.settings;
    if (!enabled || snap().workspace.stopped) return setStatus({ nextPingAt: null });
    const ms = Math.max(1, wakeEveryMin) * 60_000;
    setStatus({ nextPingAt: new Date(Date.now() + ms).toISOString() });
    timer = setTimeout(() => {
      wake("timer");
      reschedule();
    }, ms);
  }

  return {
    scan() {
      const director = ops.botById(DIRECTOR_ID);
      if (!director || ops.holdReason(director)) return;
      const found = look();
      const needs = found.filter((finding) => finding.entry.action === "escalated").length;
      ops.eventMessage(DIRECTOR_ID, found.length ? `Looked at ${found.length} with open work. ${needs} ${needs === 1 ? "needs" : "need"} you. Details are in the log.` : "Looked over everything. Nothing in focus has open work.");
    },
    wake,
    reschedule,
    close() {
      unwatch();
      clearTimeout(timer);
    },
  };
}
