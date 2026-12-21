import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ToolContent } from "../bots/tools/tool";
import { ToolError } from "../bots/tools/tool";
import type { Fields } from "../vault";

const TIMEOUT_MS = 5 * 60_000;

async function withServer<T>(fields: Fields, work: (client: Client) => Promise<T>): Promise<T> {
  const url = new URL(fields.url ?? "");
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !local) throw new Error("The address has to start with https://.");
  const client = new Client({ name: "agentic-ops", version: "1.0.0" });
  const headers = fields.token ? { Authorization: `Bearer ${fields.token}` } : undefined;
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers, redirect: "error" } }));
  try {
    return await work(client);
  } finally {
    await client.close().catch(() => {});
  }
}

export const listTools = (fields: Fields) => withServer(fields, async (client) => (await client.listTools()).tools);

export async function checkMcp(fields: Fields): Promise<string> {
  const tools = await listTools(fields).catch((error: Error) => {
    throw new Error(`Could not use that server: ${error.message}`);
  });
  return `${new URL(fields.url ?? "").host}, ${tools.length} tools`;
}

export function callTool(fields: Fields, name: string, input: Record<string, unknown>): Promise<ToolContent[]> {
  return withServer(fields, async (client) => {
    const result = await client.callTool({ name, arguments: input }, undefined, { timeout: TIMEOUT_MS });
    const content = (result.content as { type: string; text?: string; data?: string; mimeType?: string }[]).map((part): ToolContent => {
      if (part.type === "image" && part.data) return { type: "image", data: part.data, mimeType: part.mimeType ?? "image/png" };
      return { type: "text", text: part.text ?? JSON.stringify(part) };
    });
    if (result.isError) throw new ToolError(content.map((part) => (part.type === "text" ? part.text : "[image]")).join("\n"));
    return content;
  });
}
