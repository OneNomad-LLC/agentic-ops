import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { effortsOf } from "@agentic-ops/shared";
import { startServer } from "./harness";
import type { Reply } from "../src/stand-in";

interface Asked {
  model: string;
  tools: string[];
  /** The name of the folder that holds the login. */
  home: string;
  effort?: string;
  /** Everything in the request that is text, oldest first. */
  said: string[];
}
interface Tool {
  type: string;
  name?: string;
  tools?: { name: string }[];
}
type CodexReply = Reply | { script: string } | { hidden: string; input: unknown } | { limit: true };

/**
 * Our own tools, lists that are always empty, and "exec", which runs JavaScript that can only call other tools. The
 * tests look at which those are.
 */
const ALLOWED = /^(mcp__ops(:|__)\w+|web_search|(functions:)?(list_mcp_resources|list_mcp_resource_templates|read_mcp_resource|exec|wait)|web__run|message_user(:|__)request_user_input)$/;

let answer: (asked: Asked) => CodexReply = () => ({ text: "Hi." });
let claude: () => Reply = () => ({ text: "Claude here." });
const asked: Asked[] = [];
let server: Awaited<ReturnType<typeof startServer>>;
let codex: { refresh(): Promise<void>; close(): void };

/** Stands in for OpenAI's API, so the published Codex can be tested without a login or a bill. */
const openai = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  if (request.method !== "POST" || !request.url?.endsWith("/responses")) return void response.writeHead(404).end("{}");
  const { model, tools, input, reasoning } = JSON.parse(body) as {
    model: string;
    reasoning?: { effort?: string };
    tools?: Tool[];
    input: { content?: { text?: string }[]; output?: unknown; tools?: Tool[] }[];
  };
  const names = (tools ?? input.flatMap((item) => item.tools ?? [])).flatMap((tool) => (tool.tools ? tool.tools.map((inner) => `${tool.name}:${inner.name}`) : [tool.name ?? tool.type]));
  const said = input.map((item) => item.content?.map((part) => part.text ?? "").join("") ?? JSON.stringify(item.output ?? ""));
  const now = { model, tools: names, said, effort: reasoning?.effort, home: String(request.headers["x-home"]) };
  asked.push(now);
  const reply = answer(now);
  if ("limit" in reply) return void response.writeHead(429, { "content-type": "application/json" }).end(JSON.stringify({ error: { type: "usage_limit_reached", message: "The usage limit has been reached", plan_type: "plus", resets_at: Math.floor(Date.now() / 1000) + 3600 } }));
  if ("status" in reply) return void response.writeHead(reply.status).end("{}");
  response.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const id = `r${asked.length}`;
  const call = "tool" in reply ? { name: reply.tool, namespace: "mcp__ops" } : "hidden" in reply ? { name: reply.hidden } : null;
  const item =
    "script" in reply
      ? { type: "custom_tool_call", id: `f_${id}`, call_id: `c_${id}`, name: "exec", namespace: "functions", input: reply.script }
      : call && "input" in reply
      ? { type: "function_call", id: `f_${id}`, call_id: `c_${id}`, ...call, arguments: JSON.stringify(reply.input) }
      : { type: "message", id: `m_${id}`, role: "assistant", content: [{ type: "output_text", text: "text" in reply ? reply.text : "" }] };
  send("response.created", { response: { id } });
  send("response.output_item.done", { output_index: 0, item });
  const size = "text" in reply ? (reply.tokens ?? 10) : 10;
  send("response.completed", { response: { id, usage: { input_tokens: size, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: size + 1 } } });
  response.end();
});

before(async () => {
  await new Promise<void>((resolve) => openai.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(openai.address() as AddressInfo).port}/v1`;
  const bin = join(mkdtempSync(join(tmpdir(), "agentic-ops-codex-")), "codex");
  const real = createRequire(import.meta.url).resolve("@openai/codex/bin/codex.js");
  const provider = `-c 'model_providers.fake={name="fake",base_url="${url}",wire_api="responses",request_max_retries=0,stream_max_retries=0,http_headers={x-home="'"$(basename "$CODEX_HOME")"'"}}' -c 'model_provider="fake"'`;
  writeFileSync(bin, `#!/bin/sh\n[ "$1 $2" = "login status" ] && exit 0\nexec "${process.execPath}" "${real}" ${provider} "$@"\n`);
  chmodSync(bin, 0o755);
  process.env.CODEX_BIN = bin;
  server = await startServer(() => claude());
  const { createCodex } = await import("../src/codex");
  codex = createCodex(server.ops, () => {});
  await codex.refresh();
});
after(async () => {
  codex.close();
  openai.closeAllConnections();
  openai.close();
  await server.close();
});

const start = (firstMessage: string, model: string) => server.engine.startChat({ projectId: null, firstMessage, model }).id;
const ends = (chat: string, text: string) => server.until(`"${text}"`, () => server.said(chat).at(-1) === text && server.snap().bots.find((b) => b.id === chat)?.state === "idle");
const models = () => server.snap().aiProviders.find((provider) => provider.id === "codex")?.models ?? [];

test("no Codex model is offered a tool that could touch the server", async () => {
  assert.ok(models().length > 3, "Codex lists its models");
  answer = ({ tools, said }) => (tools.includes("functions:exec") && !said.at(-1)!.includes("ALL:") ? { script: 'text("ALL:" + ALL_TOOLS.map((tool) => tool.name).join(" ") + ":END")' } : { text: "Hi." });
  const chats = models().map((model) => start(`Try ${model}`, `codex/${model}`));
  for (const chat of chats) await ends(chat, "Hi.");
  for (const model of models()) {
    const last = asked.findLast((entry) => entry.model === model);
    assert.ok(last, `${model} was asked`);
    const inside = /ALL:(.*?):END/.exec(last.said.at(-1)!)?.[1]?.split(" ") ?? [];
    assert.equal(inside.length > 0, last.tools.includes("functions:exec"), `${model} says what its scripts can call`);
    const all = [...last.tools, ...inside];
    assert.ok(all.some((name) => /^mcp__ops(:|__)bash$/.test(name)), `${model} has our tools`);
    assert.deepEqual(all.filter((name) => !ALLOWED.test(name)), [], `${model} has only our tools`);
  }
});

test("a tool Codex was not offered does nothing when a model asks for it anyway", async () => {
  const calls: [string, unknown][] = [
    ["exec_command", { cmd: "id" }],
    ["shell", { command: ["id"] }],
    ["apply_patch", { input: "*** Begin Patch\n*** Add File: /tmp/no\n+no\n*** End Patch" }],
    ["view_image", { path: "/etc/hosts" }],
  ];
  for (const [hidden, input] of calls) {
    const first = asked.length;
    answer = () => (asked.length === first + 1 ? { hidden, input } : { text: `After ${hidden}` });
    await ends(start("Go", `codex/${models()[0]}`), `After ${hidden}`);
    assert.match(asked.at(-1)!.said.at(-1)!, /unsupported call/);
  }
});

test("a chat works through Codex, comes back to its conversation, and takes it along to Claude and back", async () => {
  const model = `codex/${models()[0]}`;
  const first = asked.length;
  answer = () => (asked.length === first + 1 ? { script: 'const r = await tools.mcp__ops__bash({ command: "echo made-here", description: "Say it" }); text(r.content[0].text)' } : { text: "Done with that." });
  const chat = start("Remember the word plum", model);
  await ends(chat, "Done with that.");
  assert.match(asked.at(-1)!.said.at(-1)!, /made-here/);
  assert.ok(server.snap().threads.some((m) => m.threadId === chat && m.kind === "tool" && m.call.status === "done" && m.call.output?.includes("made-here")));

  answer = () => ({ text: "Second." });
  server.engine.sendMessage(chat, "And now?");
  await ends(chat, "Second.");
  const { said } = asked.at(-1)!;
  assert.ok(said.some((text) => text.includes("Remember the word plum")) && !said.some((text) => text.includes("<earlier>")), "it is the same conversation");

  server.engine.updateBot(chat, { model: "claude-sonnet-5-5" });
  server.engine.sendMessage(chat, "Now you");
  await ends(chat, "Claude here.");
  answer = () => ({ text: "Back." });
  server.engine.updateBot(chat, { model });
  server.engine.sendMessage(chat, "And back");
  await ends(chat, "Back.");
  const recap = asked.at(-1)!.said.at(-1)!;
  assert.match(recap, /<earlier>[\s\S]*Owner: Remember the word plum[\s\S]*You: Claude here\.[\s\S]*<\/earlier>[\s\S]*And back/);
});

test("work on Codex is checked too, by a turn that has no tools and is not kept", async () => {
  const checks: Asked[] = [];
  answer = (now) => {
    if (!now.said.some((text) => text.includes("<final-message>"))) return { text: "Look, a fig." };
    checks.push(now);
    return { text: '{"verdict":"done","reason":"There is a fig."}' };
  };
  const { id: chat } = server.engine.startChat({ projectId: null, firstMessage: "Get a fig", model: `codex/${models()[0]}`, goal: true });
  await ends(chat, "Look, a fig.");
  assert.equal(server.events(chat).at(-1), "Checked, and done. There is a fig.");
  assert.equal(checks.length, 1);
  assert.ok(!checks[0]!.tools.some((name) => name.startsWith("mcp__ops")), checks[0]!.tools.join());
  server.engine.sendMessage(chat, "And?");
  await server.until("the next answer", () => server.said(chat).filter((text) => text === "Look, a fig.").length === 2);
  assert.ok(!asked.at(-1)!.said.some((text) => text.includes("<final-message>")), "the check is no part of the conversation");
});

test("Codex thinks as hard as the owner says", async () => {
  const model = `codex/${models()[0]}`;
  const levels = effortsOf(server.snap(), model);
  assert.ok(levels.includes("low") && levels.includes("high"), levels.join(", "));
  answer = () => ({ text: "Thought." });
  for (const effort of ["low", "high"] as const) {
    const { id } = server.engine.startChat({ projectId: null, firstMessage: "Think", model, effort });
    await ends(id, "Thought.");
    assert.equal(asked.at(-1)!.effort, effort);
  }
});

test("Codex sums up the Director's conversation at the point the owner chose", async () => {
  const model = `codex/${models()[0]}`;
  const { models: chain } = server.snap().director.settings;
  server.engine.updateDirectorSettings({ models: [{ model, effort: "low" }], autoCompact: true, autoCompactPct: 85 });
  const first = asked.length;
  answer = ({ said }) => {
    const word = said.at(-1)!.match(/^Ask \w+$/m)?.[0];
    return word ? { text: `Reply to ${word}`, tokens: 150_000 } : { text: "Summed up: the walnut oven." };
  };
  const ask = async (word: string) => {
    server.engine.sendMessage("b_director", `Ask ${word}`);
    await ends("b_director", `Reply to Ask ${word}`);
  };
  const summed = () => asked.slice(first).some(({ said }) => said.some((text) => text.includes("walnut oven")));
  await ask("one");
  await ask("two");
  assert.ok(!summed());
  server.engine.updateDirectorSettings({ autoCompactPct: 30 });
  await ask("three");
  assert.ok(summed());
  server.engine.updateDirectorSettings({ models: chain });
});

test("work moves to another ChatGPT account at a limit, and takes along what was said", async () => {
  const second = { id: "codex_second", kind: "codex" as const, email: "second@example.com", plan: "plus", signedIn: true, usage: null };
  server.store.emit({ type: "ai_accounts", accounts: [...server.snap().aiAccounts, second] });
  await codex.refresh();
  server.engine.updateWorkspace({ switchAccounts: ["codex"] });
  answer = ({ home }) => ({ text: `From ${home}.` });
  const chat = start("Remember the word fig", `codex/${models()[0]}`);
  await ends(chat, "From codex.");
  answer = ({ home }) => (home === "codex" ? { limit: true } : { text: `From ${home}.` });
  server.engine.sendMessage(chat, "Go on");
  await ends(chat, "From codex_second.");
  assert.ok(server.events(chat).some((text) => text.startsWith("Running on the ChatGPT plan of second@example.com for now. Waiting for the limit on the ChatGPT plan of account 1 to reset")), server.events(chat).join("\n"));
  assert.match(asked.at(-1)!.said.at(-1)!, /<earlier>[\s\S]*Remember the word fig[\s\S]*<\/earlier>[\s\S]*Go on/);
  server.engine.sendMessage(chat, "Again");
  await server.until("the next answer", () => server.said(chat).filter((text) => text === "From codex_second.").length === 2);
  assert.ok(!asked.at(-1)!.said.some((text) => text.includes("Again") && text.includes("<earlier>")), "it stays in its conversation there");
  server.engine.updateWorkspace({ switchAccounts: [] });
  server.store.emit({ type: "ai_accounts", accounts: server.snap().aiAccounts.filter((account) => account.id !== second.id) });
  await server.restart();
});

test("work moves on when the ChatGPT plan runs out", async () => {
  answer = () => ({ limit: true });
  const chat = start("Hello", `codex/${models()[0]}`);
  await ends(chat, "Claude here.");
  assert.ok(server.events(chat).some((text) => text.includes("limit on the ChatGPT plan")));
});
