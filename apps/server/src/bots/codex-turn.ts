import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { codexCommand, codexLimits, codexContext, codexThinks } from "../codex";
import { config } from "../config";
import type { TurnEnd, TurnEvents, TurnInput } from "./turn";

/** The parts read here of what `codex exec --json` prints. */
interface Line {
  type: string;
  thread_id?: string;
  message?: string;
  error?: { message?: string };
  usage?: { input_tokens: number; cached_input_tokens?: number; output_tokens: number };
  item?: {
    id: string;
    type: string;
    text?: string;
    query?: string;
    server?: string;
    tool?: string;
    arguments?: unknown;
    status?: string;
    error?: { message?: string } | null;
    result?: { content?: { type: string; text?: string }[] } | null;
  };
}

const runsDir = join(config.dataDir, "codex-runs");
const emptyDir = join(runsDir, "home");
rmSync(runsDir, { recursive: true, force: true });
mkdirSync(emptyDir, { recursive: true, mode: 0o700 });

/** Runs one turn of a conversation in the published Codex, with none of its own tools but web search. */
export function runCodexTurn(input: TurnInput, on: TurnEvents): Promise<TurnEnd> {
  const instructions = join(runsDir, `${input.botId}.md`);
  writeFileSync(instructions, input.systemPrompt, { mode: 0o600 });
  const set = (key: string, value: unknown) => ["-c", `${key}=${JSON.stringify(value)}`];
  const [command, args] = codexCommand([
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--model", input.access.model,
    ...codexLimits(input.access.source),
    ...set("model_instructions_file", instructions),
    ...set("web_search", input.toolServer ? "live" : "disabled"),
    ...(input.toolServer ? [] : ["--ephemeral"]),
    ...(input.effort && codexThinks(input.access.source, input.access.model, input.effort) ? set("model_reasoning_effort", input.effort) : []),
    ...(input.compactAtPct ? set("model_auto_compact_token_limit", Math.floor((codexContext(input.access.source, input.access.model) * input.compactAtPct) / 100)) : []),
    ...(input.toolServer
      ? [
          ...set("mcp_servers.ops.url", input.toolServer.url),
          ...set("mcp_servers.ops.bearer_token_env_var", "OPS_TOOLS_TOKEN"),
          ...set("mcp_servers.ops.default_tools_approval_mode", "approve"),
          ...set("mcp_servers.ops.required", true),
          ...set("mcp_servers.ops.tool_timeout_sec", 3600),
        ]
      : []),
    ...(input.resume ? ["resume", input.sessionId] : []),
    "-",
  ]);
  const child = spawn(command, args, { cwd: emptyDir, stdio: "pipe", env: { ...input.access.env, ...(input.toolServer && { OPS_TOOLS_TOKEN: input.toolServer.token }) } });

  let last = "";
  let problems = "";
  let failure = "";
  let done = false;

  function read({ type, thread_id, item, usage, error, message }: Line) {
    if (type === "thread.started" && thread_id) on.started(thread_id);
    if (type === "turn.started") on.thinking();
    if (type === "item.completed" && item?.type === "agent_message" && item.text) on.text((last = item.text), input.access.model);
    if (item?.type === "web_search" && type === "item.completed") {
      on.toolCall(item.id, "WebSearch", { query: item.query });
      on.toolResult(item.id, "", false);
    }
    if (item?.type === "mcp_tool_call") {
      if (type === "item.started") on.toolCall(item.id, `mcp__ops__${item.tool}`, item.arguments);
      if (type === "item.completed") {
        const text = (item.result?.content ?? []).map((part) => (part.type === "text" ? part.text : `[${part.type}]`)).join("\n");
        on.toolResult(item.id, item.error?.message ?? text, item.status === "failed" || Boolean(item.error));
        on.thinking();
      }
    }
    if (type === "turn.failed" || type === "error") failure = error?.message ?? message ?? failure;
    if (type === "turn.completed") {
      done = true;
      failure = "";
      if (usage) {
        const cached = usage.cached_input_tokens ?? 0;
        on.usage({ [input.access.model]: { inputTokens: usage.input_tokens - cached, cacheReadInputTokens: cached, cacheCreationInputTokens: 0, outputTokens: usage.output_tokens, costUSD: 0 } });
      }
    }
  }

  function end(): TurnEnd {
    if (done) return { kind: "done", text: last };
    const said = failure || problems.trim().split("\n").at(-1) || "Codex stopped early.";
    if (/no rollout found|thread not found/i.test(problems)) return { kind: "lost_session" };
    if (/not logged in|401 unauthorized|refresh token|log ?in again|sign in again/i.test(said)) return { kind: "signed_out" };
    if (/usage limit|rate limit|quota|429/i.test(said)) return { kind: "limit", resetsAt: null };
    return { kind: "failed", message: said };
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
      rmSync(instructions, { force: true });
      resolve(input.signal.aborted ? { kind: "stopped" } : result);
    };
    if (input.signal.aborted) stop();
    input.signal.addEventListener("abort", stop, { once: true });
    child.once("error", (error) => finish({ kind: "failed", message: `Codex did not start: ${error.message}` }));
    child.stderr.on("data", (chunk: Buffer) => (problems = (problems + chunk).slice(-4000)));
    createInterface({ input: child.stdout }).on("line", (text) => {
      if (input.signal.aborted) return;
      try {
        read(JSON.parse(text) as Line);
      } catch (error) {
        console.error(`Could not read a line from Codex for ${input.botId}:`, error);
      }
    });
    child.once("close", () => finish(end()));
    child.stdin.on("error", () => {});
    child.stdin.end(input.prompt);
  });
}
