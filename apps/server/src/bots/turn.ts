import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { claudeEnv } from "../claude";
import { config } from "../config";

export interface TurnInput {
  botId: string;
  model: string;
  effort?: string;
  systemPrompt: string;
  prompt: string;
  sessionId: string;
  /** False for the first turn of a conversation. */
  resume: boolean;
  toolServer: { url: string; token: string };
  signal: AbortSignal;
}

export interface TurnEvents {
  started(): void;
  thinking(): void;
  textDelta(text: string): void;
  text(full: string): void;
  toolCall(id: string, name: string, input: unknown): void;
  toolResult(id: string, output: string, failed: boolean): void;
}

export type TurnEnd =
  | { kind: "done"; text: string }
  | { kind: "stopped" }
  | { kind: "signed_out" }
  | { kind: "limit"; resetsAt: Date | null }
  | { kind: "lost_session" }
  | { kind: "failed"; message: string };

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };

/** The parts read here of what `claude --output-format stream-json` prints. */
interface Line {
  type: string;
  subtype?: string;
  event?: { type: string; delta?: { type: string; text?: string } };
  message?: { content?: Block[] | string };
  error?: string;
  is_error?: boolean;
  result?: string;
  errors?: string[];
  rate_limit_info?: { status?: string; resetsAt?: number };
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
  const settings = join(runsDir, `${input.botId}.json`);
  const server = { type: "http", url: input.toolServer.url, headers: { Authorization: `Bearer ${input.toolServer.token}` } };
  // In a file, because arguments show up in the process list.
  writeFileSync(settings, JSON.stringify({ mcpServers: { ops: server } }), { mode: 0o600 });

  const args = [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--include-partial-messages",
    "--verbose",
    "--model", input.model,
    ...(input.effort ? ["--effort", input.effort] : []),
    "--tools", "WebSearch",
    "--allowedTools", "WebSearch,mcp__ops",
    "--permission-mode", "dontAsk",
    "--mcp-config", settings,
    "--strict-mcp-config",
    "--setting-sources", "",
    "--disable-slash-commands",
    "--system-prompt", input.systemPrompt,
    "--system-prompt-snapshot", "off",
    ...(input.resume ? ["--resume", input.sessionId, "--allow-account-switch"] : ["--session-id", input.sessionId]),
  ];
  const child = spawn(config.claudeBin, args, {
    cwd: homeDir,
    stdio: "pipe",
    env: {
      ...claudeEnv,
      ENABLE_TOOL_SEARCH: "false",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      DISABLE_AUTOUPDATER: "1",
      // A command may run for 10 minutes, and a bot may wait for the owner to let go of its screen.
      MCP_TOOL_TIMEOUT: String(60 * 60_000),
    },
  });

  let last = "";
  let problems = "";
  let end: TurnEnd | null = null;
  let cause: string | undefined;
  let resetsAt: Date | null = null;

  function read(line: Line) {
    if (line.type === "system" && line.subtype === "init") on.started();
    if (line.type === "stream_event") {
      if (line.event?.type === "message_start") on.thinking();
      if (line.event?.delta?.type === "text_delta" && line.event.delta.text) on.textDelta(line.event.delta.text);
    }
    if (line.type === "assistant") {
      if (line.error) cause = line.error;
      else
        for (const block of Array.isArray(line.message?.content) ? line.message.content : []) {
          if (block.type === "text" && block.text) on.text((last = block.text));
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
    }
    if (line.type === "result") {
      const message = line.result || line.errors?.join(" ") || "Claude Code stopped without saying why.";
      if (!line.is_error) end = { kind: "done", text: last };
      else if (/no conversation found/i.test(message)) end = { kind: "lost_session" };
      else if (cause === "authentication_failed" || cause === "oauth_org_not_allowed" || /not logged in/i.test(message)) end = { kind: "signed_out" };
      else if (cause === "rate_limit" || (resetsAt && /limit/i.test(message))) end = { kind: "limit", resetsAt };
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
