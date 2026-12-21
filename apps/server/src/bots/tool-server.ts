import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Bot } from "@agentic-ops/shared";
import { Hono } from "hono";
import { SandboxError } from "@agentic-ops/sandbox";
import { repairInput } from "./tools/repair";
import { ToolError, type BotTool } from "./tools/tool";

/** The tools cut long output themselves. Claude Code would otherwise put it in a file on the server, where the bot cannot read it. */
const KEEP_WHOLE = { "anthropic/alwaysLoad": true, "anthropic/maxResultSizeChars": 200_000 };

interface Pass {
  botId: string;
  signal: AbortSignal;
}

export interface ToolServer {
  /** Lets one turn use its bot's tools until revoked. */
  admit(botId: string, signal: AbortSignal): { url: string; token: string; revoke(): void };
  close(): void;
}

/** Where Claude Code calls the bots' tools. It has its own port, which only this machine can reach. */
export async function startToolServer(findBot: (id: string) => Bot | undefined, toolsFor: (bot: Bot) => BotTool[]): Promise<ToolServer> {
  const passes = new Map<string, Pass>();

  function serverFor({ botId, signal }: Pass, tools: BotTool[]) {
    const server = new McpServer({ name: "ops", version: "1.0.0" });
    for (const tool of tools) {
      server.registerTool(tool.name, { description: tool.description, inputSchema: tool.input, annotations: { readOnlyHint: tool.readOnly === true }, _meta: KEEP_WHOLE }, async (input: Record<string, unknown>) => {
        try {
          signal.throwIfAborted();
          const current = findBot(botId);
          if (!current) throw new ToolError("This conversation no longer exists.");
          const result = await tool.run(current, input, signal);
          return { content: typeof result === "string" ? [{ type: "text", text: result }] : result };
        } catch (error) {
          const known = error instanceof ToolError || error instanceof SandboxError || signal.aborted;
          if (!known) console.error(`The tool ${tool.name} failed for ${botId}:`, error);
          const text = signal.aborted ? "Stopped." : known ? (error as Error).message : "That failed on the server. Try another way.";
          return { content: [{ type: "text", text }], isError: true };
        }
      });
    }
    return server;
  }

  const app = new Hono();
  app.post("/mcp", async (c) => {
    const pass = passes.get(c.req.header("authorization")?.replace(/^Bearer /, "") ?? "");
    const bot = pass && findBot(pass.botId);
    if (!pass || !bot) return c.text("Unauthorized", 401);
    // Each request stands alone, so there is no session to keep.
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const tools = toolsFor(bot);
    const parsedBody = (await c.req.raw.clone().json().catch(() => undefined)) as { method?: string; params?: { name?: string; arguments?: unknown } } | undefined;
    if (parsedBody?.method === "tools/call" && parsedBody.params) {
      const tool = tools.find(({ name }) => name === parsedBody.params?.name);
      if (tool) parsedBody.params.arguments = repairInput(tool.input, parsedBody.params.arguments ?? {});
    }
    await serverFor(pass, tools).connect(transport);
    return transport.handleRequest(c.req.raw, { parsedBody });
  });
  app.all("/mcp", (c) => c.text("Method not allowed", 405));

  const http = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const started = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, () => resolve(started));
  });
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;

  return {
    admit(botId, signal) {
      const token = randomBytes(32).toString("hex");
      passes.set(token, { botId, signal });
      return { url, token, revoke: () => void passes.delete(token) };
    },
    close: () => void http.close(),
  };
}
