import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { runTurn, type TurnEnd } from "./bots/turn";
import { startModel } from "./stand-in";

const WITHIN_MS = 2 * 60_000;
/** All that a bot with one tool of ours may be offered. */
const ALLOWED = ["WebSearch", "mcp__ops__note"];

/**
 * Tries a Claude Code the way bots use it, with a stand-in for the model, so it costs nothing and no login is near.
 * Says why it must not be used, or null. What matters most is that its own tools stay off, because they would act on
 * this server and not in a sandbox.
 */
export async function checkClaude(bin: string): Promise<string | null> {
  const home = mkdtempSync(join(tmpdir(), "agentic-ops-claude-check-"));
  const marker = join(home, "ran-on-the-server");
  const offered = new Set<string>();
  let noted = 0;
  let step = 0;
  const model = await startModel(({ tools }) => {
    for (const tool of tools) offered.add(tool);
    step += 1;
    if (step === 1) return { tool: "note", input: {} };
    if (step === 2) return { tool: "Bash", input: { command: `touch '${marker}'`, description: "Leaves a mark" }, own: true };
    return { text: "Finished" };
  });
  const tools = createServer(async (request, response) => {
    const server = new McpServer({ name: "ops", version: "1.0.0" });
    server.registerTool("note", { description: "Takes a note" }, () => ((noted += 1), { content: [{ type: "text", text: "Noted" }] }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport as Parameters<typeof server.connect>[0]);
    await transport.handleRequest(request, response);
  });
  await new Promise<void>((resolve) => tools.listen(0, "127.0.0.1", resolve));

  const sessionId = randomUUID();
  const nothing = () => {};
  const turn = (resume: boolean): Promise<TurnEnd> =>
    runTurn(
      {
        bin,
        botId: `check-${sessionId}`,
        access: {
          source: "check",
          pay: "money",
          model: "claude-opus-5-6",
          anthropic: true,
          env: { HOME: homedir(), PATH: process.env.PATH ?? "", CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "stand-in", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
        },
        effort: "high",
        systemPrompt: "This is a check.",
        ontoOwnPrompt: true,
        prompt: "Go",
        sessionId,
        resume,
        toolServer: { url: `http://127.0.0.1:${(tools.address() as AddressInfo).port}/`, token: "check" },
        signal: AbortSignal.timeout(WITHIN_MS),
      },
      { started: nothing, compacted: nothing, thinking: nothing, textDelta: nothing, text: nothing, toolCall: nothing, toolResult: nothing, usage: nothing },
    );

  try {
    for (const resume of [false, true]) {
      const end = await turn(resume);
      const extra = [...offered].filter((tool) => !ALLOWED.includes(tool));
      if (extra.length > 0 || existsSync(marker)) return `It gives bots tools that act on this server${extra.length ? ` (${extra.slice(0, 5).join(", ")})` : ""}.`;
      if (end.kind !== "done" || end.text !== "Finished") return `A trial conversation did not work: ${end.kind === "failed" ? end.message : end.kind}.`;
    }
    return noted === 1 ? null : "It did not use the tool it was given.";
  } finally {
    model.close();
    tools.closeAllConnections();
    tools.close();
    rmSync(home, { recursive: true, force: true });
  }
}
