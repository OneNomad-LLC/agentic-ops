import { randomUUID } from "node:crypto";
import type { Bot, Goal } from "@agentic-ops/shared";
import { SandboxError } from "@agentic-ops/sandbox";
import type { Database } from "better-sqlite3";
import { DIRECTOR_ID } from "../initial";
import { newBot, newGoal, nowIso, short, type Ops } from "../ops";
import type { Computers } from "../sandbox/computers";
import type { Runtime } from "../types";
import { runCodexTurn } from "./codex-turn";
import { recordFiles } from "./files";
import { createInstructions } from "./instructions";
import { systemPrompt } from "./prompt";
import { openQueue, type QueuedPart } from "./queue";
import { pastOf, recap, SUMMARIZER, type History } from "./recap";
import { carryOn, evidence, MAX_ROUNDS, MAX_STALLS, REVIEWER, verdictFrom, type Verdict } from "./review";
import { deleteSession } from "./sessions";
import { createSnapshots } from "./snapshots";
import { startToolServer } from "./tool-server";
import { computerTools } from "./tools/computer";
import { directTools, folderTools } from "./tools/folders";
import { ToolError, type BotTool } from "./tools/tool";
import { workTools, type Crew } from "./tools/work";
import { transcribe } from "./transcript";
import { heldBy, moneyLeft } from "../limits";
import type { Access, Providers } from "../providers";
import type { Usage } from "../usage";
import { runTurn, type TurnEnd } from "./turn";

/**
 * Marks a saved conversation as one of Codex's, and in which account's folder. Codex keeps parts of a conversation that
 * only the account they were made on can read. Claude Code's conversations go along to any account.
 */
const sessionMark = ({ login, source }: Access) => (login !== "codex" ? "" : source === "codex" ? "codex:" : `codex@${source}:`);
const SESSION_MARK = /^codex[^:]*:/;
const MAX_REPORT = 20_000;
/** When nobody says when a limit resets. Limits on a key are usually per minute. */
const PLAN_WAIT_MS = 15 * 60_000;
const KEY_WAIT_MS = 60_000;

/** The model a turn runs on. */
interface Choice {
  ref: string;
  effort?: string;
  access: Access;
}

interface Running {
  abort: AbortController;
  ended: Promise<void>;
}

interface Outcome {
  ok: boolean;
  report: string;
}

/** Runs every bot's turns in Claude Code, one at a time per bot and within the owner's caps. */
export async function createClaudeRuntime(ops: Ops, db: Database, computers: Computers, providers: Providers, usage: Usage, history: History, extraTools: (bot: Bot) => BotTool[], bringFiles: (bot: Bot, signal: AbortSignal) => Promise<void>): Promise<Runtime> {
  const queue = openQueue(db);
  const running = new Map<string, Running>();
  /** Questions asked outside any conversation. */
  const asides = new Map<AbortController, Promise<TurnEnd>>();
  /** Subscriptions whose login has ended. */
  const signedOut = new Set<string>();
  /** Subscriptions and providers that have refused work, or "claude:opus" for one kind of model, and until when. */
  const limits = new Map<string, Date>();
  /** The stand-in model or account each bot was last told about. */
  const standIns = new Map<string, string>();
  let limitTimer: NodeJS.Timeout | undefined;
  let closing = false;

  const crew: Crew = { startSubchats, followUp, handOver: (bot, reason) => queue.saveHandover(bot.id, reason) };
  const instructions = createInstructions(computers);
  const snapshots = createSnapshots(ops, db, computers);
  const onComputer = computerTools(computers, instructions, snapshots);
  const toolsFor = (bot: Bot) => [...(bot.kind === "director" ? [] : onComputer), ...folderTools(ops, computers, bot), ...directTools(ops, computers, snapshots, bot), ...workTools(ops, crew, bot), ...extraTools(bot)];
  const toolServer = await startToolServer(ops.botById, toolsFor);

  // ---------- sub-chats ----------

  const isCounted = (bot: Bot | undefined) => bot?.kind === "chat" || bot?.kind === "subchat";
  const runningCount = () => [...running.keys()].filter((id) => isCounted(ops.botById(id))).length;
  const hasRoom = () => runningCount() < ops.snap().workspace.runningCapGlobal;

  function startSubchats(chat: Bot, parts: Parameters<Crew["startSubchats"]>[1]): number {
    for (const part of parts) {
      const item = ops.addWorkItem({ title: part.name, projectId: chat.projectId, assigneeId: chat.id, addedBy: "chat" });
      queue.addPart({ ...part, itemId: item.id, chatId: chat.id });
    }
    pump();
    const waiting = queue.parts().filter((part) => part.chatId === chat.id).length;
    if (waiting) ops.eventMessage(chat.id, `${waiting} more ${waiting === 1 ? "is" : "are"} queued on the board until there is room`);
    return waiting;
  }

  function followUp(chat: Bot, wanted: string, message: string): string {
    const mine = ops.snap().bots.filter((bot) => bot.kind === "subchat" && bot.parentId === chat.id);
    const sub = mine.find((bot) => bot.id === wanted) ?? mine.findLast((bot) => bot.name.toLowerCase() === wanted.toLowerCase());
    if (!sub) throw new ToolError(`You have no sub-chat called ${wanted}. Yours: ${mine.map((bot) => `${bot.name} (${bot.id})`).join(", ") || "none"}.`);
    if (!sub.archivedAt) throw new ToolError(`${sub.name} is still working. Wait for its report.`);
    const { subchatCapPerChat, checkWork } = ops.snap().workspace;
    if (ops.liveSubchats(chat.id).length >= subchatCapPerChat) throw new ToolError(`${subchatCapPerChat} sub-chats are at work, which is the most. End your turn and send this when they have reported.`);
    const task = [sub.goal?.objective, message].filter(Boolean).join("\n\nLater it was also asked:\n");
    ops.emit({ type: "bot_upsert", bot: { ...sub, archivedAt: null, state: "idle", currentAction: null, lastActivityAt: nowIso(), goal: checkWork ? newGoal(task) : null } });
    const item = ops.snap().workItems.find((entry) => entry.id === sub.workItemId);
    if (item) ops.emit({ type: "work_item_upsert", item: { ...item, status: "working", updatedAt: nowIso() } });
    ops.record("action", chat.name, chat.projectId, chat.id, `Sent sub-chat ${sub.name} back to work`);
    ops.post({ id: `m_${randomUUID()}`, kind: "text", threadId: sub.id, author: "bot", botId: chat.id, text: message, createdAt: nowIso(), streaming: false });
    queue.addMail(sub.id, "message", message);
    pump();
    return sub.name;
  }

  function launch(chat: Bot, part: QueuedPart) {
    queue.dropPart(part.itemId);
    const item = ops.snap().workItems.find((entry) => entry.id === part.itemId);
    // A chat that is not on the Claude plan keeps its parts off it too.
    const model = chat.model.includes("/") ? chat.model : (part.model ?? chat.model);
    const sub: Bot = {
      ...newBot({
        id: `s_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
        kind: "subchat",
        name: part.name,
        title: short(part.task.replace(/\s+/g, " ").trim(), 90),
        projectId: chat.projectId,
        color: chat.color,
        icon: "wrench",
        model,
        // A level means something else on another model.
        effort: model === chat.model ? chat.effort : null,
        instructions: "",
      }),
      parentId: chat.id,
      workItemId: part.itemId,
      goal: ops.snap().workspace.checkWork ? newGoal(part.task) : null,
    };
    ops.emit({ type: "bot_upsert", bot: sub });
    if (item) ops.emit({ type: "work_item_upsert", item: { ...item, assigneeId: sub.id, status: "working", updatedAt: nowIso() } });
    ops.record("action", chat.name, chat.projectId, chat.id, `Started sub-chat ${sub.name}`);
    ops.post({
      id: `m_${randomUUID()}`,
      kind: "text",
      threadId: sub.id,
      author: "bot",
      botId: chat.id,
      text: part.task,
      createdAt: nowIso(),
      streaming: false,
    });
    queue.addMail(sub.id, "message", part.task);
  }

  function launchQueued() {
    for (const part of queue.parts()) {
      const chat = ops.botById(part.chatId);
      const item = ops.snap().workItems.find((entry) => entry.id === part.itemId);
      // The owner can take a waiting part off the queue by moving it on the board.
      if (!chat || item?.status !== "queued") queue.dropPart(part.itemId);
      else if (!ops.holdReason(chat) && ops.liveSubchats(chat.id).length < ops.snap().workspace.subchatCapPerChat && hasRoom()) {
        launch(chat, part);
        startReady();
      }
    }
  }

  function finishSubchat(sub: Bot, { ok, report }: Outcome) {
    queue.clear(sub.id);
    const item = ops.snap().workItems.find((entry) => entry.id === sub.workItemId);
    if (item && item.status !== "done") ops.emit({ type: "work_item_upsert", item: { ...item, status: ok ? "done" : "blocked", updatedAt: nowIso() } });
    ops.emit({ type: "bot_upsert", bot: { ...sub, state: "done", currentAction: null, lastActivityAt: nowIso(), archivedAt: nowIso() } });
    const tidy = 'ops-screen down "$1"; rm -rf ~/.browser/"$1"';
    computers.run(sub.id, ["bash", "-c", tidy, "tidy", sub.id]).catch(() => {});
    const chat = ops.botById(sub.parentId);
    if (!chat) return;
    ops.eventMessage(chat.id, ok ? `${sub.name} finished and was archived` : `${sub.name} stopped before it was done`, ok ? "good" : "warn");
    ops.record("action", chat.name, chat.projectId, chat.id, `${ok ? "Finished" : "Stopped"} sub-chat ${sub.name}`);
    ops.touch(chat.id);
    queue.addMail(chat.id, "report", `Report from your sub-chat "${sub.name}" (${sub.id})${ok ? "" : ", which did not finish"}:\n${short(report, MAX_REPORT)}`);
  }

  // ---------- turns ----------

  /** Whether the bot has something to act on now. Reports are held until the last sub-chat is in. */
  function hasWork(bot: Bot): boolean {
    if (queue.unfinished(bot.id) !== undefined) return true;
    const mail = queue.mail(bot.id);
    const splitting = ops.liveSubchats(bot.id).length > 0 || queue.parts().some((part) => part.chatId === bot.id);
    return mail.some((entry) => entry.kind === "message" || (entry.kind === "report" && !splitting));
  }

  const isLimited = (key: string) => (limits.get(key)?.getTime() ?? 0) > Date.now();
  const clock = (at: Date) => at.toLocaleString("en-US", { timeZone: ops.snap().workspace.profile.timeZone, weekday: "short", hour: "numeric", minute: "2-digit" });

  /** What keeps this bot from running on a model now, or null. */
  function obstacle(bot: Bot, ref: string, access: Access): string | null {
    if (signedOut.has(access.source)) return `Waiting for you to sign in to ${nameOf(access)}`;
    const own = `${access.source}:`;
    const family = [...limits.keys()].find((key) => key.startsWith(own) && ref.includes(key.slice(own.length)) && isLimited(key));
    const key = isLimited(access.source) ? access.source : family;
    if (key) return `Waiting for the limit on the ${nameOf(access)} to reset, ${clock(limits.get(key) ?? new Date())}`;
    return heldBy(ops, bot, access, usage.monthUsd());
  }

  /** Names the account as well when there are several to tell apart. */
  function nameOf({ login, source }: Access): string {
    const { aiAccounts, aiProviders } = ops.snap();
    if (!login) return aiProviders.find((entry) => entry.id === source)?.label ?? source;
    const accounts = aiAccounts.filter((account) => account.kind === login);
    const plan = login === "claude" ? "Claude plan" : "ChatGPT plan";
    const at = accounts.findIndex((account) => account.id === source);
    return accounts.length < 2 ? plan : `${plan} of ${accounts[at]?.email ?? `account ${at + 1}`}`;
  }

  /** The bot's own model on the first account that can run it now, or the next model on the owner's list. */
  function choose(bot: Bot): Choice | { wait: string } {
    const chain = ops.snap().director.settings.models.map(({ model, effort }) => ({ ref: model, effort }));
    const own: { ref: string; effort?: string }[] = bot.kind === "director" ? [] : [{ ref: bot.model, effort: bot.effort ?? undefined }];
    const [{ ref } = { ref: "" }] = [...own, ...chain];
    let wait: string | null = null;
    for (const entry of [...own, ...chain.filter(({ ref }) => ref !== own[0]?.ref)]) {
      const ways = providers.access(entry.ref);
      if (ways.length === 0) wait ??= `Waiting for a model: ${entry.ref} is not connected, or its computer is offline`;
      for (const access of ways) {
        const reason = obstacle(bot, entry.ref, access);
        if (reason) {
          wait ??= reason;
          continue;
        }
        const standIn = `${entry.ref} ${access.source}`;
        const now = ways[0] === access || entry.ref !== ref ? entry.ref : `the ${nameOf(access)}`;
        if (wait && standIns.get(bot.id) !== standIn) ops.eventMessage(bot.id, `Running on ${now} for now. ${wait}.`, "warn");
        if (wait) standIns.set(bot.id, standIn);
        else standIns.delete(bot.id);
        return { ...entry, access };
      }
    }
    return { wait: wait ?? "Waiting for a model" };
  }

  function startReady() {
    if (closing) return;
    for (const botId of queue.waiting()) {
      const bot = ops.botById(botId);
      if (!bot || running.has(botId) || ops.holdReason(bot) || !hasWork(bot)) continue;
      if (isCounted(bot) && !hasRoom()) {
        if (bot.currentAction !== "Waiting for a free slot") ops.setState(botId, "idle", "Waiting for a free slot");
        continue;
      }
      const choice = choose(bot);
      if ("wait" in choice) {
        if (bot.currentAction !== choice.wait) ops.setState(botId, "blocked", choice.wait);
        continue;
      }
      start(bot, choice);
    }
  }

  function pump() {
    if (closing) return;
    startReady();
    launchQueued();
  }

  function start(bot: Bot, choice: Choice) {
    const unfinished = queue.unfinished(bot.id);
    const fresh = queue.mail(bot.id).map((entry) => entry.text);
    const prompt = [
      ...(unfinished === undefined
        ? []
        : [`You were cut off partway through this:\n\n${unfinished}\n\nLook at what you had already done, then carry on from there.`]),
      ...fresh,
    ].join("\n\n");
    // Saved without the note above, so being cut off twice does not nest it.
    queue.beginTurn(bot.id, [unfinished, ...fresh].filter(Boolean).join("\n\n"));
    ops.setState(bot.id, "thinking", "Getting started");
    // The owner has answered, or whatever else it was waiting for has come.
    if (bot.goal?.status === "waiting") ops.setGoal(bot.id, { ...bot.goal, status: "active", rounds: 0, stalls: 0 });
    const abort = new AbortController();
    const since = nowIso();
    const ended = turn(ops.botById(bot.id) ?? bot, choice, prompt, abort.signal)
      .then((end) => (end.kind === "done" ? checked(bot.id, end, choice, since, abort.signal) : end))
      .catch((error): TurnEnd => {
        console.error(`A turn failed for ${bot.id}:`, error);
        return { kind: "failed", message: "Something went wrong on the server. Its log has the reason." };
      })
      .then((end) => {
        running.delete(bot.id);
        settle(bot.id, end, choice);
        pump();
      })
      .catch((error) => console.error(`Could not finish a turn for ${bot.id}:`, error));
    running.set(bot.id, { abort, ended });
  }

  async function turn(bot: Bot, { ref, effort, access }: Choice, prompt: string, signal: AbortSignal): Promise<TurnEnd> {
    try {
      if (bot.kind !== "director") await bringFiles(bot, signal);
    } catch (error) {
      if (signal.aborted) return { kind: "stopped" };
      if (!(error instanceof SandboxError)) throw error;
      return { kind: "failed", message: `The attached files could not be brought to its computer. ${error.message}` };
    }
    const since = new Date();
    const pass = toolServer.admit(bot.id, signal);
    const log = transcribe(ops, bot.id, toolsFor(bot));
    try {
      const attempt = async () => {
        // A conversation held in one program cannot be opened in the other, so the other is told how it went.
        const saved = queue.session(bot.id);
        const mark = sessionMark(access);
        const known = (saved && (SESSION_MARK.exec(saved)?.[0] ?? "")) === mark ? saved : undefined;
        let sessionId = known?.replace(SESSION_MARK, "") ?? randomUUID();
        const run = access.login === "codex" ? runCodexTurn : runTurn;
        const { settings } = ops.snap().director;
        if (known === undefined) instructions.forget(bot.id);
        const before = known === undefined ? await broughtUp(bot, { ref, effort, access }, signal) : "";
        return run(
          {
            botId: bot.id,
            access,
            effort,
            maxUsd: access.pay === "money" ? moneyLeft(ops, bot, usage.monthUsd()) : null,
            compactAtPct: bot.kind === "director" && settings.autoCompact ? settings.autoCompactPct : undefined,
            systemPrompt: systemPrompt(ops, bot, access.anthropic, ref),
            ontoOwnPrompt: access.anthropic && bot.kind !== "director",
            prompt: before + prompt,
            sessionId,
            resume: known !== undefined,
            toolServer: pass,
            signal,
          },
          {
            ...log,
            compacted: () => instructions.forget(bot.id),
            started(id) {
              sessionId = id;
              queue.saveSession(bot.id, mark + id);
            },
            usage: (totals) => usage.record(bot, ref, access, sessionId, totals),
          },
        );
      };
      const end = await attempt();
      if (end.kind !== "lost_session") return end;
      queue.dropSession(bot.id);
      ops.eventMessage(bot.id, "The earlier conversation could not be reopened, so this carries on from its last messages.", "warn");
      return await attempt();
    } finally {
      log.close();
      pass.revoke();
      if (bot.kind !== "director") await snapshots.finish(bot.id).catch((error) => console.error("Could not see which files changed:", error));
      if (bot.kind !== "director") await recordFiles(ops, bot, computers, since).catch((error) => console.error("Could not list files:", error));
    }
  }

  /** One question to the bot's model outside its conversation, without tools. */
  function aside(bot: Bot, { ref, access, effort }: Choice, instructions: string, prompt: string, signal: AbortSignal, as = ""): Promise<TurnEnd> {
    const sessionId = randomUUID();
    const nothing = () => {};
    return (access.login === "codex" ? runCodexTurn : runTurn)(
      // Named apart from the bot when it may be in a turn of its own meanwhile.
      { botId: bot.id + as, access, effort: effort && "medium", maxUsd: access.pay === "money" ? moneyLeft(ops, bot, usage.monthUsd()) : null, systemPrompt: instructions, prompt, sessionId, resume: false, signal },
      { started: nothing, thinking: nothing, compacted: nothing, textDelta: nothing, text: nothing, toolCall: nothing, toolResult: nothing, usage: (totals) => usage.record(bot, ref, access, sessionId, totals) },
    );
  }

  /** The conversation so far, in words, for a model that cannot open it. A long one is summed up first. */
  async function broughtUp(bot: Bot, choice: Choice, signal: AbortSignal): Promise<string> {
    const past = pastOf(ops, history, bot);
    if (!past || "whole" in past) return recap(past);
    ops.setState(bot.id, "thinking", "Catching up on the conversation");
    const end = await aside(bot, choice, SUMMARIZER, `<record>\n${past.older}\n</record>\n\nWrite the handover.`, signal);
    return recap(past, end.kind === "done" && end.text ? end.text : undefined);
  }

  /** Has a fresh pair of eyes judge the work of a bot that stopped with a goal. Leaves the end as it is when there is nothing to judge yet. */
  async function checked(botId: string, end: Extract<TurnEnd, { kind: "done" }>, { ref, access, effort }: Choice, since: string, signal: AbortSignal): Promise<TurnEnd> {
    const bot = ops.botById(botId);
    const goal = bot?.goal;
    if (!bot || goal?.status !== "active") return end;
    const splitting = ops.liveSubchats(botId).length > 0 || queue.parts().some((part) => part.chatId === botId);
    if (splitting || queue.handover(botId) || queue.asked(botId) || ops.awaitsOwner(botId) || queue.mail(botId).some((entry) => entry.kind !== "note")) return end;
    ops.settleThread(botId);
    ops.setState(botId, "thinking", "Checking the result");
    const prompt = evidence(ops, history, bot, goal, end.text);
    let problem = "The check gave no clear answer.";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const answer = await aside(bot, { ref, access, effort }, REVIEWER, prompt, signal);
      if (answer.kind === "stopped") return answer;
      const verdict = verdictFrom(answer);
      if (verdict) return { ...end, verdict: weighed(goal, verdict, bot, since) };
      if (answer.kind === "failed") problem = answer.message;
      else if (answer.kind !== "done") {
        problem = answer.kind === "limit" ? "The plan's limit was reached before the check." : "The check could not run.";
        break;
      }
    }
    return { ...end, verdict: { kind: "unchecked", reason: short(problem, 300) } };
  }

  /** Ends the rounds once they are going nowhere, and otherwise counts this one. */
  function weighed(goal: Goal, verdict: Verdict, bot: Bot, since: string): Verdict {
    if (verdict.kind !== "continue") return verdict;
    const worked = ops.snap().threads.some((message) => message.threadId === bot.id && message.kind === "tool" && message.createdAt >= since);
    const stalls = worked && goal.reason !== verdict.reason ? 0 : goal.stalls + 1;
    const rounds = goal.rounds + 1;
    if (stalls >= MAX_STALLS) return { kind: "blocked", reason: `It is not getting any further. ${verdict.reason}` };
    if (rounds > (bot.kind === "subchat" ? MAX_ROUNDS.subchat : MAX_ROUNDS.other)) return { kind: "blocked", reason: `It was sent back ${goal.rounds} times and is still not done. ${verdict.reason}` };
    ops.setGoal(bot.id, { ...goal, rounds, stalls, reason: verdict.reason });
    return verdict;
  }

  function settle(botId: string, end: TurnEnd, { ref, access }: Choice) {
    const bot = ops.botById(botId);
    // The one who stopped it has already put its state right.
    if (!bot || end.kind === "stopped") return;
    ops.settleThread(botId);
    ops.touch(botId);
    const current = ops.botById(botId) ?? bot;

    if (end.kind === "signed_out" && access.login) {
      signedOut.add(access.source);
      ops.eventMessage(botId, `The ${nameOf(access)} is not signed in. Sign in under Settings, Connections, and this carries on by itself.`, "warn");
      return;
    }
    if (end.kind === "limit" || end.kind === "over_budget") {
      // The unfinished turn stays queued. It goes to the next model on the list, or waits.
      if (end.kind === "limit") {
        const wait = access.login ? PLAN_WAIT_MS : KEY_WAIT_MS;
        waitForLimit(end.family ? `${access.source}:${end.family}` : access.source, end.resetsAt ?? knownReset(access.source) ?? new Date(Date.now() + wait));
      } else if (!obstacle(current, ref, access)) waitForLimit(access.source, new Date(Date.now() + 3_600_000));
      const next = choose(current);
      if ("wait" in next) ops.eventMessage(botId, `${next.wait}. This carries on by itself.`, "warn");
      return;
    }

    queue.endTurn(botId);
    if (end.kind === "failed" || end.kind === "lost_session" || end.kind === "signed_out") {
      const message =
        end.kind === "failed" ? end.message : end.kind === "signed_out" ? `The key for ${access.source} was not accepted. Connect it again in Settings.` : "The conversation could not be reopened.";
      answerAskers(bot, `It could not answer: ${message}`);
      ops.eventMessage(botId, `This stopped early: ${short(message, 300)}`, "warn");
      if (bot.kind === "subchat") finishSubchat(current, { ok: false, report: message });
      else ops.setState(botId, "blocked", "Stopped by an error");
      return;
    }
    // The owner may have dropped or stopped the goal while it was being checked.
    const verdict = current.goal?.status === "active" ? end.verdict : undefined;
    if (verdict?.kind === "continue") {
      ops.eventMessage(botId, `Checked, and not done yet. ${verdict.reason}`);
      queue.addMail(botId, "message", carryOn(verdict));
      ops.setState(botId, "idle", null);
      return;
    }
    if (verdict && current.goal) {
      ops.setGoal(botId, { ...current.goal, status: verdict.kind === "done" ? "done" : "waiting", reason: verdict.reason });
      const heading = { done: "Checked, and done.", blocked: "Checked, and it cannot go on by itself.", unchecked: "This was not checked." }[verdict.kind];
      ops.eventMessage(botId, `${heading} ${verdict.reason}`, verdict.kind === "done" ? "good" : "warn");
    }
    answerAskers(bot, end.text || "It finished without saying anything.");
    const handover = queue.handover(botId);
    const asked = ops.botById(queue.asked(botId));
    if (handover) {
      ops.setState(botId, "waiting", handover);
      const chat = ops.botById(bot.parentId);
      if (chat) ops.eventMessage(chat.id, `${bot.name} needs you to take over its screen: ${handover}`, "warn");
    } else if (ops.awaitsOwner(botId)) {
      ops.setState(botId, "waiting", "Waiting for your approval");
    } else if (asked) {
      ops.setState(botId, "idle", `Waiting for ${asked.name} to answer`);
    } else if (bot.kind === "subchat") {
      const note = verdict && { done: "A check found it done", blocked: "A check found it is not done", unchecked: "It was not checked" }[verdict.kind];
      const report = `${end.text || "It finished without a report."}${verdict ? `\n\n[${note}: ${verdict.reason}]` : ""}`;
      finishSubchat(ops.botById(botId) ?? current, { ok: verdict?.kind !== "blocked", report });
    } else if (verdict && verdict.kind !== "done") ops.setState(botId, "waiting", short(verdict.reason, 200));
    else ops.setState(botId, "idle", null);
  }

  /** When a full plan has room again, by the last look at it. */
  function knownReset(source: string): Date | null {
    const plan = ops.snap().aiAccounts.find((account) => account.id === source)?.usage;
    if (!plan) return null;
    const until = [plan.weekPct >= 100 ? plan.weekResetsAt : null, plan.sessionPct >= 100 ? plan.sessionResetsAt : null].map((at) => (at ? Date.parse(at) : 0));
    return Math.max(...until) > Date.now() ? new Date(Math.max(...until)) : null;
  }

  function answerAskers(bot: Bot, answer: string) {
    for (const askerId of queue.askersOf(bot.id)) {
      ops.eventMessage(askerId, `${bot.name} answered`, "good");
      queue.addMail(askerId, "message", `Answer from ${bot.name} to your request:\n${short(answer, MAX_REPORT)}`);
    }
  }

  function waitForLimit(key: string, until: Date) {
    limits.set(key, until);
    clearTimeout(limitTimer);
    const next = Math.min(...[...limits.values()].map((at) => at.getTime()).filter((at) => at > Date.now()));
    if (!Number.isFinite(next)) return;
    limitTimer = setTimeout(() => {
      for (const [entry, at] of limits) if (at.getTime() <= Date.now()) limits.delete(entry);
      const [following] = limits;
      if (following) waitForLimit(...following);
      pump();
    }, Math.min(2 ** 31 - 1, Math.max(1000, next - Date.now() + 5000)));
  }

  /** Ends running turns and waits for them, so a sandbox is not frozen with a command half stopped. */
  async function halt(botIds: string[]) {
    const turns = botIds.flatMap((id) => running.get(id) ?? []);
    for (const { abort } of turns) abort.abort();
    await Promise.all(turns.map((entry) => entry.ended));
  }

  const settleComputers = () => computers.settle().catch((error) => console.error("Could not pause or resume the sandboxes:", error));

  computers.onReleased((botId) => {
    if (queue.handover(botId) === undefined) return;
    queue.dropHandover(botId);
    queue.addMail(botId, "message", "The owner has handed your screen back. Look at it, then carry on.");
    pump();
  });

  return {
    begin() {
      // Whatever was running when the server stopped is still on the queue, and starts over from where it was.
      for (const bot of ops.snap().bots) {
        if (bot.state !== "thinking" && bot.state !== "working") continue;
        ops.settleThread(bot.id);
        ops.setState(bot.id, "idle", null);
      }
      void settleComputers();
      pump();
    },
    deliver(botId, text) {
      queue.addMail(botId, "message", text);
      pump();
    },
    relay(fromId, toId, request) {
      const from = ops.botById(fromId);
      const to = ops.botById(toId);
      if (!from || !to) return;
      const place = ops.projectById(from.projectId);
      const text = `From ${from.name}${place ? ` in ${place.name}` : ""}: ${request}`;
      ops.post({ id: `m_${randomUUID()}`, kind: "text", threadId: toId, author: "director", botId: DIRECTOR_ID, text, createdAt: nowIso(), streaming: false });
      queue.addRelay(fromId, toId);
      if (!running.has(fromId)) ops.setState(fromId, "idle", `Waiting for ${to.name} to answer`);
      queue.addMail(toId, "message", `A request the Director carried to you. Your last message is sent back as the answer, so give only what was asked for.\n${text}`);
      pump();
    },
    stop(botId) {
      queue.clear(botId);
      const goal = ops.botById(botId)?.goal;
      if (goal && goal.status !== "done") ops.setGoal(botId, { ...goal, status: "stopped", reason: "Stopped by you." });
      void halt([botId]);
    },
    unanswered(botId) {
      const name = ops.botById(botId)?.name ?? "The one you asked";
      for (const askerId of queue.dropAsks(botId)) queue.addMail(askerId, "message", `${name} was archived before it answered your request. Ask again if you still need it.`);
      pump();
    },
    dismiss(botId) {
      const sub = ops.botById(botId);
      if (sub?.kind !== "subchat" || sub.archivedAt) return;
      void halt([botId]);
      finishSubchat(sub, { ok: false, report: "The owner stopped it." });
      pump();
    },
    async ask(botId, instructions, prompt) {
      const bot = ops.botById(botId);
      if (closing || !bot || ops.holdReason(bot)) return null;
      const choice = choose(bot);
      if ("wait" in choice) return null;
      const abort = new AbortController();
      const answer = aside(bot, choice, instructions, prompt, abort.signal, "-aside");
      asides.set(abort, answer);
      const end = await answer.finally(() => asides.delete(abort));
      return end.kind === "done" ? end.text : null;
    },
    async undo(messageId) {
      const message = ops.snap().threads.find((entry) => entry.id === messageId);
      const owner = message ? undefined : snapshots.ownerOf(messageId);
      if (owner) ops.eventMessage(owner, "Those changes are too long ago to put back from here.", "warn");
      if (message?.kind !== "event" || !message.changes || message.changes.undone) return;
      const botId = message.threadId;
      if (running.has(botId)) return ops.eventMessage(botId, "Files can be put back once it has stopped.", "warn");
      try {
        const done = await snapshots.undo(messageId);
        if (!done) return ops.eventMessage(botId, "The copies of those files are gone.", "warn");
        const { undone, kept } = done;
        const list = (paths: string[]) => (paths.length > 5 ? `${paths.slice(0, 5).join(", ")} and ${paths.length - 5} more` : paths.join(", "));
        ops.post({ ...message, changes: { ...message.changes, undone: true } });
        if (undone.length) ops.eventMessage(botId, `Put back ${undone.length === 1 ? "1 file" : `${undone.length} files`}.`, "good");
        if (kept.length) ops.eventMessage(botId, `Left as they are, because something else changed them too: ${list(kept)}.`, "warn");
        if (undone.length) queue.addMail(botId, "note", `The owner has undone your changes to these files, so they are as they were before: ${undone.join(", ").slice(0, 4000)}`);
        const bot = ops.botById(botId);
        if (bot) await recordFiles(ops, bot, computers, new Date());
      } catch (error) {
        console.error(`Could not undo ${messageId}:`, error);
        ops.eventMessage(botId, "The files could not be put back.", "warn");
      }
    },
    async forget(botId) {
      const session = queue.session(botId)?.replace(SESSION_MARK, "");
      queue.clear(botId);
      queue.dropSession(botId);
      instructions.forget(botId);
      await halt([botId]);
      if (session) await deleteSession(session).catch((error) => console.error("Could not delete a saved conversation:", error));
    },
    freeze(botIds) {
      void halt(botIds).then(settleComputers);
    },
    thaw() {
      void settleComputers().then(pump);
    },
    retry() {
      signedOut.clear();
      pump();
    },
    recheck: pump,
    async close() {
      closing = true;
      clearTimeout(limitTimer);
      for (const abort of asides.keys()) abort.abort();
      await Promise.allSettled(asides.values());
      await halt([...running.keys()]);
      toolServer.close();
    },
  };
}
