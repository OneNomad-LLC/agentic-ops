import { randomUUID } from "node:crypto";
import type { Bot } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { DIRECTOR_ID } from "../initial";
import { newBot, nowIso, short, type Ops } from "../ops";
import type { Computers } from "../sandbox/computers";
import type { Runtime } from "../types";
import { recordFiles } from "./files";
import { systemPrompt } from "./prompt";
import { openQueue, type QueuedPart } from "./queue";
import { startToolServer } from "./tool-server";
import { computerTools } from "./tools/computer";
import type { BotTool } from "./tools/tool";
import { workTools, type Crew } from "./tools/work";
import { transcribe } from "./transcript";
import { runTurn, type TurnEnd } from "./turn";

const MAX_REPORT = 20_000;
/** When Claude does not say when a limit resets. */
const LIMIT_WAIT_MS = 15 * 60_000;

interface Running {
  abort: AbortController;
  ended: Promise<void>;
}

interface Outcome {
  ok: boolean;
  report: string;
}

/** Runs every bot's turns in Claude Code, one at a time per bot and within the owner's caps. */
export async function createClaudeRuntime(ops: Ops, db: Database, computers: Computers, extraTools: (bot: Bot) => BotTool[]): Promise<Runtime> {
  const queue = openQueue(db);
  const running = new Map<string, Running>();
  let signedOut = false;
  let limitedUntil: Date | null = null;
  let limitTimer: NodeJS.Timeout | undefined;
  let closing = false;

  const crew: Crew = { startSubchats, handOver: (bot, reason) => queue.saveHandover(bot.id, reason) };
  const onComputer = computerTools(computers);
  const toolsFor = (bot: Bot) => [...(bot.kind === "director" ? [] : onComputer), ...workTools(ops, crew, bot), ...extraTools(bot)];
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

  function launch(chat: Bot, part: QueuedPart) {
    queue.dropPart(part.itemId);
    const item = ops.snap().workItems.find((entry) => entry.id === part.itemId);
    const sub: Bot = {
      ...newBot({
        id: `s_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
        kind: "subchat",
        name: part.name,
        title: short(part.task.replace(/\s+/g, " ").trim(), 90),
        projectId: chat.projectId,
        color: chat.color,
        icon: "wrench",
        model: part.model ?? chat.model,
        instructions: "",
      }),
      parentId: chat.id,
      workItemId: part.itemId,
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
    queue.addMail(chat.id, "report", `Report from your sub-chat "${sub.name}"${ok ? "" : ", which did not finish"}:\n${short(report, MAX_REPORT)}`);
  }

  // ---------- turns ----------

  /** Whether the bot has something to act on now. Reports are held until the last sub-chat is in. */
  function hasWork(bot: Bot): boolean {
    if (queue.unfinished(bot.id) !== undefined) return true;
    const mail = queue.mail(bot.id);
    const splitting = ops.liveSubchats(bot.id).length > 0 || queue.parts().some((part) => part.chatId === bot.id);
    return mail.some((entry) => entry.kind === "message" || !splitting);
  }

  function startReady() {
    if (closing || signedOut || (limitedUntil && limitedUntil > new Date())) return;
    for (const botId of queue.waiting()) {
      const bot = ops.botById(botId);
      if (!bot || running.has(botId) || ops.holdReason(bot) || !hasWork(bot)) continue;
      if (isCounted(bot) && !hasRoom()) {
        if (bot.currentAction !== "Waiting for a free slot") ops.setState(botId, "idle", "Waiting for a free slot");
        continue;
      }
      start(bot);
    }
  }

  function pump() {
    if (closing) return;
    startReady();
    if (!signedOut) launchQueued();
  }

  function start(bot: Bot) {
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
    const abort = new AbortController();
    const ended = turn(bot, prompt, abort.signal)
      .catch((error): TurnEnd => {
        console.error(`A turn failed for ${bot.id}:`, error);
        return { kind: "failed", message: "Something went wrong on the server. Its log has the reason." };
      })
      .then((end) => {
        running.delete(bot.id);
        settle(bot.id, end);
        pump();
      })
      .catch((error) => console.error(`Could not finish a turn for ${bot.id}:`, error));
    running.set(bot.id, { abort, ended });
  }

  async function turn(bot: Bot, prompt: string, signal: AbortSignal): Promise<TurnEnd> {
    // The Director has its own list of models, best first.
    const choice = bot.kind === "director" ? ops.snap().director.settings.models.find((entry) => entry.model.startsWith("claude")) : undefined;
    const model = choice?.model ?? bot.model;
    if (!model.startsWith("claude")) return { kind: "failed", message: `${model} is not connected. Pick a Claude model.` };
    const since = new Date();
    const pass = toolServer.admit(bot.id, signal);
    const log = transcribe(ops, bot.id, toolsFor(bot));
    try {
      const attempt = () => {
        const known = queue.session(bot.id);
        const sessionId = known ?? randomUUID();
        return runTurn(
          { botId: bot.id, model, effort: choice?.effort, systemPrompt: systemPrompt(ops, bot), prompt, sessionId, resume: known !== undefined, toolServer: pass, signal },
          { ...log, started: () => queue.saveSession(bot.id, sessionId) },
        );
      };
      const end = await attempt();
      if (end.kind !== "lost_session") return end;
      queue.dropSession(bot.id);
      ops.eventMessage(bot.id, "The earlier conversation could not be reopened, so this carries on without it.", "warn");
      return await attempt();
    } finally {
      log.close();
      pass.revoke();
      if (bot.kind !== "director") await recordFiles(ops, bot, computers.workspaceOf(bot.id), since).catch((error) => console.error("Could not list files:", error));
    }
  }

  function settle(botId: string, end: TurnEnd) {
    const bot = ops.botById(botId);
    // The one who stopped it has already put its state right.
    if (!bot || end.kind === "stopped") return;
    ops.settleThread(botId);
    ops.touch(botId);
    const current = ops.botById(botId) ?? bot;

    if (end.kind === "signed_out") {
      signedOut = true;
      ops.setState(botId, "blocked", "Waiting for you to sign in to Claude");
      ops.eventMessage(botId, "Claude is not signed in. Sign in under Settings, Connections, and this carries on by itself.", "warn");
      return;
    }
    if (end.kind === "limit") {
      waitForLimit(end.resetsAt ?? new Date(Date.now() + LIMIT_WAIT_MS));
      const at = (limitedUntil ?? new Date()).toLocaleString("en-US", { timeZone: ops.snap().workspace.profile.timeZone, weekday: "short", hour: "numeric", minute: "2-digit" });
      ops.setState(botId, "blocked", `Waiting for the Claude limit to reset, ${at}`);
      ops.eventMessage(botId, `Your Claude plan has reached its limit. This carries on by itself at ${at}.`, "warn");
      return;
    }

    queue.endTurn(botId);
    if (end.kind === "failed" || end.kind === "lost_session") {
      const message = end.kind === "failed" ? end.message : "The conversation could not be reopened.";
      answerAskers(bot, `It could not answer: ${message}`);
      ops.eventMessage(botId, `This stopped early: ${short(message, 300)}`, "warn");
      if (bot.kind === "subchat") finishSubchat(current, { ok: false, report: message });
      else ops.setState(botId, "blocked", "Stopped by an error");
      return;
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
      finishSubchat(current, { ok: true, report: end.text || "It finished without a report." });
    } else ops.setState(botId, "idle", null);
  }

  function answerAskers(bot: Bot, answer: string) {
    for (const askerId of queue.askersOf(bot.id)) {
      ops.eventMessage(askerId, `${bot.name} answered`, "good");
      queue.addMail(askerId, "message", `Answer from ${bot.name} to your request:\n${short(answer, MAX_REPORT)}`);
    }
  }

  function waitForLimit(until: Date) {
    limitedUntil = until;
    clearTimeout(limitTimer);
    limitTimer = setTimeout(() => {
      limitedUntil = null;
      pump();
    }, Math.max(1000, until.getTime() - Date.now() + 5000));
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
      void halt([botId]);
    },
    dismiss(botId) {
      const sub = ops.botById(botId);
      if (sub?.kind !== "subchat" || sub.archivedAt) return;
      void halt([botId]);
      finishSubchat(sub, { ok: false, report: "The owner stopped it." });
      pump();
    },
    forget(botId) {
      queue.clear(botId);
      queue.dropSession(botId);
      void halt([botId]);
    },
    freeze(botIds) {
      void halt(botIds).then(settleComputers);
    },
    thaw() {
      void settleComputers().then(pump);
    },
    retry() {
      signedOut = false;
      pump();
    },
    async close() {
      closing = true;
      clearTimeout(limitTimer);
      await halt([...running.keys()]);
      toolServer.close();
    },
  };
}
