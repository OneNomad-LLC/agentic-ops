import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

export type Reply = { text: string; /** How big the conversation is said to be. */ tokens?: number } | { tool: string; input: unknown; /** One of Claude Code's own tools, not one of ours. */ own?: boolean } | { status: number; error: string };

export interface Request {
  system: string;
  tools: string[];
  /** What the user or the tools last said. */
  last: string;
  /** Everything said so far, oldest first. */
  said: string[];
  model: string;
  /** How hard it was told to think. */
  effort?: string;
  headers: IncomingHttpHeaders;
}

interface Block {
  type: string;
  text?: string;
  content?: unknown;
}

const flatten = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? (content as Block[]).map((b) => b.text ?? flatten(b.content)).join("\n") : "";

/** Stands in for Anthropic's API, so the published Claude Code can be tried without a login or a bill. */
export async function startModel(answer: (request: Request) => Reply | Promise<Reply>, /** What llama.cpp says of its models. */ listed?: { id: string; owned_by: string; meta: { n_ctx: number } }[]) {
  let count = 0;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", async () => {
      if (listed && request.url === "/v1/models") return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: listed }));
      if (!request.url?.startsWith("/v1/messages") || request.url.includes("count_tokens")) return void response.writeHead(404).end("{}");
      const { system, messages, tools, stream, model, output_config } = JSON.parse(body);
      const said = (messages as { role: string; content: unknown }[]).filter((m) => m.role !== "system").map((m) => flatten(m.content));
      const reply = await answer({ system: flatten(system), tools: (tools ?? []).map((t: { name: string }) => t.name), last: said.at(-1) ?? "", said, model, effort: output_config?.effort, headers: request.headers });
      if ("status" in reply) {
        response.writeHead(reply.status, { "content-type": "application/json" });
        return void response.end(JSON.stringify({ type: "error", error: { type: reply.error, message: reply.error } }));
      }
      const id = ++count;
      if (!stream) {
        response.writeHead(200, { "content-type": "application/json" });
        return void response.end(JSON.stringify({ id: `msg_${id}`, type: "message", role: "assistant", model, content: [], stop_reason: "max_tokens", usage: { input_tokens: 1, output_tokens: 1 } }));
      }
      const send = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      response.writeHead(200, { "content-type": "text/event-stream" });
      send("message_start", {
        message: { id: `msg_${id}`, type: "message", role: "assistant", model, content: [], stop_reason: null, usage: { input_tokens: "text" in reply ? (reply.tokens ?? 1) : 1, output_tokens: 1 } },
      });
      if ("text" in reply) {
        send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
        for (const word of reply.text.split(/(?<= )/)) send("content_block_delta", { index: 0, delta: { type: "text_delta", text: word } });
      } else {
        send("content_block_start", { index: 0, content_block: { type: "tool_use", id: `toolu_${id}`, name: reply.own ? reply.tool : `mcp__ops__${reply.tool}`, input: {} } });
        send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(reply.input) } });
      }
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: "text" in reply ? "end_turn" : "tool_use" }, usage: { output_tokens: 1 } });
      send("message_stop", {});
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}
