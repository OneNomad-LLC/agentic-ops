import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { claudeBin } from "../claude-code";
import { config } from "../config";
import type { Access } from "../providers";
import type { Totals } from "../usage";
import type { Verdict } from "./review";

export interface TurnInput {
  botId: string;
  access: Access;
  /** Another Claude Code than the one in use, to try it. */
  bin?: string;
  effort?: string;
  /** Dollars the turn may cost, when it is paid by use. */
  maxUsd?: number | null;
  /** How full the conversation may get, in percent, before it is summed up. The program decides when this is not set. */
  compactAtPct?: number;
  systemPrompt: string;
  /** Set to add it to what Claude Code tells its model already, in place of replacing that. */
  ontoOwnPrompt?: boolean;
  prompt: string;
  sessionId: string;
  /** False for the first turn of a conversation. */
  resume: boolean;
  /** None for a turn that only reads and answers, and that is not kept. */
  toolServer?: { url: string; token: string };
  signal: AbortSignal;
}

export interface TurnEvents {
  /** With what the conversation is called, for coming back to it. */
  started(sessionId: string): void;
  /** The start of the conversation has been summed up, so what was in it is only partly known now. */
  compacted(): void;
  thinking(): void;
  textDelta(text: string): void;
  /** With the model that wrote it, as the answer itself says. */
  text(full: string, model: string): void;
  toolCall(id: string, name: string, input: unknown): void;
  toolResult(id: string, output: string, failed: boolean): void;
  /** What the whole conversation has used so far, this turn included. */
  usage(totals: Totals): void;
}

export type TurnEnd =
  | { kind: "done"; text: string; /** What a check of the work found, when it has a goal. */ verdict?: Verdict }
  | { kind: "stopped" }
  | { kind: "signed_out" }
  /** family is set when only some models are out, such as "opus". */
  | { kind: "limit"; resetsAt: Date | null; family?: string }
  | { kind: "over_budget" }
  | { kind: "lost_session" }
  | { kind: "failed"; message: string };

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };

/** The parts read here of what `claude --output-format stream-json` prints. */
interface Line {
  type: string;
  subtype?: string;
  event?: { type: string; delta?: { type: string; text?: string } };
  message?: { model?: string; content?: Block[] | string };
  error?: string;
  is_error?: boolean;
  result?: string;
  errors?: string[];
  rate_limit_info?: { status?: string; resetsAt?: number; rateLimitType?: string };
  modelUsage?: Totals;
}

const runsDir = join(config.dataDir, "claude-runs");
/** Claude Code files its sessions by folder, so every turn starts in this one. It stays empty. */
const homeDir = join(runsDir, "home");
rmSync(runsDir, { recursive: true, force: true });
mkdirSync(homeDir, { recursive: true, mode: 0o700 });

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as Block[]).map((block) => (block.type === "text" ? block.text : block.type === "image" ? "[image]" : "")).join("\n").trim();
}

/** Runs one turn of a conversation in the published Claude Code. Its own tools are off, except web search. */
export function runTurn(input: TurnInput, on: TurnEvents): Promise<TurnEnd> {
  const { access } = input;
  const settings = join(runsDir, `${input.botId}.json`);
  const { toolServer } = input;
  const servers = toolServer ? { ops: { type: "http", url: toolServer.url, headers: { Authorization: `Bearer ${toolServer.token}` } } } : {};
  const webSearch = Boolean(toolServer) && access.anthropic;
  // In a file, because arguments show up in the process list.
  writeFileSync(settings, JSON.stringify({ mcpServers: servers }), { mode: 0o600 });

  const args = [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--include-partial-messages",
    "--verbose",
    "--model", access.model,
    ...(input.effort && access.anthropic ? ["--effort", input.effort] : []),
    ...(input.maxUsd && access.anthropic && access.pay === "money" ? ["--max-budget-usd", input.maxUsd.toFixed(2)] : []),
    // Web search runs on Anthropic's side, so other providers do not have it.
    "--tools", webSearch ? "WebSearch" : "",
    "--allowedTools", webSearch ? "WebSearch,mcp__ops" : "mcp__ops",
    "--permission-mode", "dontAsk",
    "--mcp-config", settings,
    "--strict-mcp-config",
    "--setting-sources", "",
    "--disable-slash-commands",
    input.ontoOwnPrompt ? "--append-system-prompt" : "--system-prompt", input.systemPrompt,
    "--system-prompt-snapshot", "off",
    ...(toolServer ? [] : ["--no-session-persistence"]),
    ...(input.resume ? ["--resume", input.sessionId, "--allow-account-switch"] : ["--session-id", input.sessionId]),
  ];
  const child = spawn(input.bin ?? claudeBin(), args, {
    cwd: homeDir,
    stdio: "pipe",
    env: {
      ...access.env,
      ENABLE_TOOL_SEARCH: "false",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      DISABLE_AUTOUPDATER: "1",
      // The tools keep their output within bounds themselves.
      MAX_MCP_OUTPUT_TOKENS: "200000",
      ...(input.compactAtPct ? { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: String(input.compactAtPct) } : {}),
      // A command may run for 10 minutes, and a bot may wait for the owner to let go of its screen.
      MCP_TOOL_TIMEOUT: String(60 * 60_000),
    },
  });

  let last = "";
  let problems = "";
  let end: TurnEnd | null = null;
  let cause: string | undefined;
  let resetsAt: Date | null = null;
  let family: string | undefined;

  function read(line: Line) {
    if (line.type === "system" && line.subtype === "init") on.started(input.sessionId);
    if (line.type === "system" && line.subtype === "compact_boundary") on.compacted();
    if (line.type === "stream_event") {
      if (line.event?.type === "message_start") on.thinking();
      if (line.event?.delta?.type === "text_delta" && line.event.delta.text) on.textDelta(line.event.delta.text);
    }
    if (line.type === "assistant") {
      if (line.error) cause = line.error;
      else
        for (const block of Array.isArray(line.message?.content) ? line.message.content : []) {
          if (block.type === "text" && block.text) on.text((last = block.text), line.message?.model ?? access.model);
          if (block.type === "tool_use" && block.id && block.name) on.toolCall(block.id, block.name, block.input);
        }
    }
    if (line.type === "user" && Array.isArray(line.message?.content)) {
      for (const block of line.message.content) {
        if (block.type === "tool_result" && block.tool_use_id) on.toolResult(block.tool_use_id, resultText(block.content), block.is_error === true);
      }
    }
    if (line.type === "rate_limit_event" && line.rate_limit_info?.status === "rejected" && line.rate_limit_info.resetsAt) {
      resetsAt = new Date(line.rate_limit_info.resetsAt * 1000);
      family = /^seven_day_(opus|sonnet|haiku|fable)$/.exec(line.rate_limit_info.rateLimitType ?? "")?.[1];
    }
    if (line.type === "result") {
      if (line.modelUsage) on.usage(line.modelUsage);
      const message = line.result || line.errors?.join(" ") || "Claude Code stopped without saying why.";
      if (!line.is_error) end = { kind: "done", text: last };
      else if (line.subtype === "error_max_budget_usd") end = { kind: "over_budget" };
      // A thought signed by one provider cannot be read by another, so the conversation starts over.
      else if (/no conversation found|signature.{0,40}thinking|thinking.{0,40}signature/i.test(message)) end = { kind: "lost_session" };
      else if (cause === "authentication_failed" || cause === "oauth_org_not_allowed" || /not logged in/i.test(message)) end = { kind: "signed_out" };
      else if (cause === "rate_limit" || (resetsAt && /limit/i.test(message))) end = { kind: "limit", resetsAt, family };
      else if (cause === "billing_error") end = { kind: "limit", resetsAt: new Date(Date.now() + 3_600_000) };
      else end = { kind: "failed", message };
    }
  }

  return new Promise((resolve) => {
    let killTimer: NodeJS.Timeout | undefined;
    const stop = () => {
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 5000);
    };
    const finish = (result: TurnEnd) => {
      clearTimeout(killTimer);
      input.signal.removeEventListener("abort", stop);
      rmSync(settings, { force: true });
      resolve(input.signal.aborted ? { kind: "stopped" } : result);
    };
    if (input.signal.aborted) stop();
    input.signal.addEventListener("abort", stop, { once: true });
    child.once("error", (error) => finish({ kind: "failed", message: `Claude Code did not start: ${error.message}` }));
    child.stderr.on("data", (chunk: Buffer) => (problems = (problems + chunk).slice(-4000)));
    createInterface({ input: child.stdout }).on("line", (text) => {
      if (input.signal.aborted) return;
      try {
        read(JSON.parse(text) as Line);
      } catch (error) {
        console.error(`Could not read a line from Claude Code for ${input.botId}:`, error);
      }
    });
    child.once("close", () => {
      if (/no conversation found/i.test(problems)) end = { kind: "lost_session" };
      finish(end ?? { kind: "failed", message: problems.trim().split("\n").at(-1) || "Claude Code stopped early." });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(`${JSON.stringify({ type: "user", message: { role: "user", content: input.prompt } })}\n`);
  });
}
