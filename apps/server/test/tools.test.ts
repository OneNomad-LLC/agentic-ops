import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { z } from "zod";
import { startServer } from "./harness";
import type { Reply, Request } from "../src/stand-in";

let answer: (request: Request) => Reply = () => ({ text: "Fine." });
let server: Awaited<ReturnType<typeof startServer>>;
before(async () => void (server = await startServer((request) => answer(request))));
after(() => server.close());

/** Has a chat make these calls, one after the other, and gives what came back from each. */
async function calls(id: string | null, ...made: [tool: string, input: unknown][]) {
  const results: string[] = [];
  let next = 0;
  let started = false;
  answer = ({ last }) => {
    if (started) results.push(last);
    started = true;
    const call = made[next++];
    return call ? { tool: call[0], input: call[1] } : { text: `Done ${made.length}.` };
  };
  if (id) server.engine.sendMessage(id, "Go on");
  else ({ id } = server.engine.startChat({ projectId: null, firstMessage: "Go" }));
  const chat = id;
  await server.until("the calls", () => results.length === made.length && server.snap().bots.find((bot) => bot.id === chat)?.state === "idle");
  return { id: chat, results };
}
const workspace = () => join(server.dataDir, "workspaces/personal");

test("an edit finds what a model meant, and leaves the rest of the file as it was", async () => {
  const { replaceText } = await import("../src/bots/tools/replace");
  const one = (source: string, from: string, to: string) => replaceText(source, from, to, false).text;
  assert.equal(one("a\r\nb\r\nc\r\n", "a\nb\n", "a\nx\ny\n"), "a\r\nx\r\ny\r\nc\r\n");
  assert.equal(one("a\nb\r\nc\nd\n", "c", "x"), "a\nb\r\nx\nd\n", "a file with both kinds keeps them");
  assert.equal(one("say “hi” – now\n", 'say "hi" - now', "said"), "said\n");
  assert.equal(one("if (a) {  \n  b();\t\n}\n", "if (a) {\n  b();\n}", "b();"), "b();\n");
  assert.equal(one("x = 'a'; y = ‘a’;", "'a'", "1"), "x = 1; y = ‘a’;", "an exact match goes first");
  assert.equal(replaceText("a a a", "a", "$&", true).text, "$& $& $&");
  assert.throws(() => one("a\na\n", "a", "b"), /appears 2 times/);
  assert.throws(() => one("one\n  two(1)\nthree\n", "one\ntwo(2)\nthree", "x"), /The closest part is:\n1: one\n2: {3}two\(1\)\n3: three/);
  assert.throws(() => one("const answer = compute(42);\n", "const answer = 1;", "const answer = compute(42);"), /may have been made already/);
});

test("small mistakes in a call are put right, and nothing else is touched", async () => {
  const { repairInput } = await import("../src/bots/tools/repair");
  const shape = { path: z.string(), limit: z.number().int().optional(), all: z.boolean().default(false), items: z.array(z.object({ n: z.number() })).optional() };
  assert.deepEqual(repairInput(shape, { path: "20", limit: "20", all: "true" }), { path: "20", limit: 20, all: true });
  assert.deepEqual(repairInput(shape, { path: "a", limit: null, items: '[{"n":"1"}]' }), { path: "a", items: [{ n: 1 }] });
  assert.deepEqual(repairInput(shape, { path: "a", items: { n: 2 } }), { path: "a", items: [{ n: 2 }] });
  assert.deepEqual(repairInput(shape, '{"path":"a"}'), { path: "a" });
  const hopeless = { path: 5, limit: "many" };
  assert.deepEqual(repairInput(shape, hopeless), hopeless);
});

test("a long file is read in pages, with nothing left out between them", async () => {
  mkdirSync(workspace(), { recursive: true });
  writeFileSync(join(workspace(), "long.txt"), Array.from({ length: 3000 }, (_, i) => `line ${i + 1} ${"x".repeat(30)}`).join("\n"));
  const { results, id } = await calls(null, ["read_file", { path: "long.txt" }]);
  const [, from, to] = /\[lines (\d+) to (\d+) of 3000\. Read on with offset \d+\.\]/.exec(results[0]!) ?? [];
  assert.equal(from, "1");
  assert.ok(Number(to) > 500 && results[0]!.includes(`\n${to}: line ${to} `));
  const next = await calls(id, ["read_file", { path: "long.txt", offset: String(Number(to) + 1), limit: "2" }]);
  assert.ok(next.results[0]!.startsWith(`${Number(to) + 1}: line ${Number(to) + 1} `), next.results[0]!.slice(0, 200));
});

test("output that is too long to show can be read from a file", async () => {
  const { results, id } = await calls(null, ["bash", { command: "seq 1 30000", description: "Counts" }]);
  const file = /The full output is in (\S+) on your computer/.exec(results[0]!)?.[1];
  assert.ok(file && results[0]!.startsWith("1\n2\n") && results[0]!.includes("\n30000"), results[0]!.slice(0, 200));
  const { results: rest } = await calls(id, ["bash", { command: `sed -n 15000p ${file}`, description: "Looks in the middle" }]);
  assert.match(rest[0]!, /^15000\b/);
});

test("two bots that edit one file at the same time both get their change in", async () => {
  writeFileSync(join(workspace(), "shared.txt"), Array.from({ length: 12 }, (_, i) => `<${i}>`).join("\n"));
  const { computerTools } = await import("../src/bots/tools/computer");
  const edit = computerTools(server.computers, { unseen: async () => "", forget() {} }, { during: (_bot, _signal, work) => work() }).find((tool) => tool.name === "edit_file")!;
  const chats = [0, 1].map(() => server.snap().bots.find((bot) => bot.kind === "chat")!);
  await Promise.all(Array.from({ length: 12 }, (_, i) => edit.run(chats[i % 2]!, { path: "shared.txt", old_text: `<${i}>`, new_text: `done ${i}`, replace_all: false }, new AbortController().signal)));
  assert.equal(readFileSync(join(workspace(), "shared.txt"), "utf8"), Array.from({ length: 12 }, (_, i) => `done ${i}`).join("\n"));
});

test("a bot is given a project's own rules once, and again when they change", async () => {
  const { rulesMark } = await import("../src/bots/instructions");
  mkdirSync(join(workspace(), "site/api"), { recursive: true });
  writeFileSync(join(workspace(), "site/AGENTS.md"), "Use tabs.");
  writeFileSync(join(workspace(), "site/CLAUDE.md"), "Not this one.");
  writeFileSync(join(workspace(), "site/api/CLAUDE.md"), "Test with vitest.");
  writeFileSync(join(workspace(), "site/api/index.ts"), "export {};\n");
  const { results, id } = await calls(null, ["bash", { command: "ls", description: "Lists" }], ["read_file", { path: "site/api/index.ts" }], ["read_file", { path: "site/api/index.ts" }]);
  assert.ok(results[0]!.includes(`<project-instructions id="${rulesMark(id)}" from="`) && results[0]!.includes("Use tabs.") && !results[0]!.includes("vitest") && !results.join().includes("Not this one"));
  assert.ok(results[1]!.includes("Test with vitest.") && !results[1]!.includes("Use tabs."));
  assert.ok(!results[2]!.includes("project-instructions"));
  writeFileSync(join(workspace(), "site/AGENTS.md"), "Use spaces.");
  const later = await calls(id, ["bash", { command: "ls", description: "Lists" }]);
  assert.match(later.results[0]!, /Use spaces\.[\s\S]*They have changed/);
});
