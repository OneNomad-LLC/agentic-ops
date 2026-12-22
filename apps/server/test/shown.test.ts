import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import type { Message } from "@agentic-ops/shared";
import type { Reply, Request } from "../src/stand-in";
import { startServer } from "./harness";

let steps: Reply[] = [];
let system = "";
const server = await startServer((request: Request) => {
  system = request.system;
  return steps.shift() ?? { text: "There you go." };
});
const { fileHeaders } = await import("../src/files");
const { rangeOf } = await import("../src/shown");
after(() => server.close());

const say = async (text: string, chatId?: string) => {
  const id = chatId ?? server.engine.startChat({ projectId: null, firstMessage: text, model: "claude-sonnet-5-6" }).id;
  if (chatId) server.engine.sendMessage(chatId, text);
  await server.until("the turn to end", () => steps.length === 0 && server.said(id).at(-1) === "There you go." && server.snap().bots.find((bot) => bot.id === id)?.state === "idle");
  return id;
};
const shown = (id: string) => server.snap().threads.filter((message): message is Extract<Message, { kind: "file" }> => message.threadId === id && message.kind === "file");
const copyOf = (message: { threadId: string; id: string }) => join(server.dataDir, "shown", message.threadId, message.id);

test("a bot shows files of any type, and the owner's copy stays as it was", async () => {
  steps = [
    { tool: "bash", input: { command: "mkdir -p docs && printf '# Plan\\n\\nShip it.' > docs/plan.md && printf 'a\\0b' > data && printf 'PK' > pack.zip && head -c 14000000 /dev/zero > big.bin", description: "Writing" } },
    { tool: "show_file", input: { path: "docs/plan.md" } },
    { tool: "show_file", input: { path: "/workspace/data" } },
    { tool: "show_file", input: { path: "pack.zip" } },
    { tool: "show_file", input: { path: "big.bin" } },
    { tool: "bash", input: { command: "echo changed > docs/plan.md", description: "Changing it" } },
  ];
  const id = await say("Show me the plan");
  assert.match(system, /use show_file/);
  const files = shown(id);
  assert.deepEqual(files.map(({ path, view, sizeBytes }) => [path, view, sizeBytes]), [["docs/plan.md", "markdown", 16], ["data", "none", 3], ["pack.zip", "none", 2], ["big.bin", "none", 14_000_000]]);
  assert.equal(files[0]!.preview, "# Plan\n\nShip it.");
  assert.equal(files[1]!.preview, undefined);
  assert.deepEqual(readdirSync(copyOf(files[0]!)), ["plan.md"]);
  assert.equal(readFileSync(join(copyOf(files[0]!), "plan.md"), "utf8"), "# Plan\n\nShip it.");

  steps = [{ tool: "show_file", input: { path: "docs" } }, { tool: "show_file", input: { path: "nothing.md" } }];
  await say("And these", id);
  assert.equal(shown(id).length, 4, "a folder and a file that is not there are not shown");
  assert.equal(readdirSync(join(server.dataDir, "shown", id)).length, 4, "and leave nothing behind");
  const errors = server.snap().threads.flatMap((message) => (message.threadId === id && message.kind === "tool" && message.call.status === "error" ? [message.call.output] : []));
  assert.match(errors[0] ?? "", /is not a file/);
  assert.match(errors[1] ?? "", /There is no/);

  server.engine.setBotArchived(id, true);
  server.engine.removeBot(id);
  await server.until("the copies to go with the chat", () => !existsSync(join(server.dataDir, "shown", id)));
});

test("a download that is cancelled stops the command behind it", async () => {
  const { createComputers } = await import("../src/sandbox/computers");
  const { spawn } = await import("node:child_process");
  let child: ChildProcess | undefined;
  const driver = { ensure: async () => {}, spawn: (_name: string, argv: string[]) => (child = spawn(argv[0]!, argv.slice(1))) };
  const computers = createComputers({ snapshot: () => server.snap() } as never, driver as never, server.dataDir, () => driver as never);
  const output = new PassThrough();
  const running = computers.runIn({ projectId: null, botId: null }, ["cat", "/dev/zero"], { output });
  await once(output, "readable");
  output.destroy();
  await assert.rejects(running);
  assert.ok(child?.killed);
});

test("what a bot made never runs as part of the app", () => {
  const page = fileHeaders("site/index.html", true);
  assert.equal(page["Content-Type"], "text/html; charset=utf-8");
  assert.match(page["Content-Security-Policy"]!, /^sandbox allow-scripts;/);
  assert.doesNotMatch(page["Content-Security-Policy"]!, /allow-same-origin/);
  assert.match(fileHeaders("logo.svg", true)["Content-Security-Policy"]!, /^sandbox; default-src 'none'/);
  assert.equal(fileHeaders("run.js", true)["Content-Type"], "text/plain; charset=utf-8");
  assert.equal(fileHeaders("site/index.html", false)["Content-Type"], "application/octet-stream");
  assert.match(fileHeaders('a"b\n.txt', false)["Content-Disposition"]!, /^attachment; filename\*=UTF-8''a%22b%0A\.txt$/);
});

test("a player gets the part of a video it asks for", () => {
  assert.equal(rangeOf(undefined, 100), null);
  assert.deepEqual(rangeOf("bytes=0-", 100), { start: 0, end: 99 });
  assert.deepEqual(rangeOf("bytes=10-19", 100), { start: 10, end: 19 });
  assert.deepEqual(rangeOf("bytes=90-500", 100), { start: 90, end: 99 });
  assert.deepEqual(rangeOf("bytes=-5", 100), { start: 95, end: 99 });
  assert.equal(rangeOf("bytes=200-", 100), null);
});
