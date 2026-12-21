import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { ACTIVITY, type Message } from "@agentic-ops/shared";
import { startServer } from "./harness";

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  server = await startServer(() => ({ text: "Fine." }));
});
after(() => server.close());

const start = async (projectId: string | null, firstMessage: string) => {
  const chat = server.engine.startChat({ projectId, firstMessage });
  await server.until("the answer", () => server.said(chat.id).length === 2 && server.ops.botById(chat.id)?.state === "idle");
  return chat.id;
};
const fill = (threadId: string, count: number) =>
  server.store.emit(
    ...Array.from({ length: count }, (_, i) => {
      const message: Message = { id: `${threadId}-${i}`, kind: "text", threadId, author: "user", botId: null, text: `line ${i}`, createdAt: new Date().toISOString(), streaming: false };
      return { type: "message_upsert", message } as const;
    }),
  );
const threadOf = (id: string) => server.snap().threads.filter((message) => message.threadId === id);

test("old messages leave the snapshot, in order, and none are lost", async () => {
  const chat = await start(null, "Hello");
  const other = await start(null, "Leave me alone");
  fill(chat, 350);
  const before = threadOf(chat).map((message) => message.id);
  server.archive.sweep(new Date());
  assert.equal(threadOf(chat).length, 200);
  assert.equal(server.snap().earlier[chat], before.length - 200);
  assert.equal(threadOf(other).length, 2);
  assert.deepEqual(server.archive.read(chat, 5000).map((message) => message.id), before);
  assert.deepEqual(server.archive.read(chat, 210).map((message) => message.id), before.slice(-210));

  const nextMonth = new Date(Date.now() + 30 * 24 * 3_600_000);
  server.archive.sweep(nextMonth);
  assert.equal(threadOf(chat).length, 20);
  assert.deepEqual(server.archive.read(chat, 5000).map((message) => message.id), before);
});

test("what still waits for something stays", async () => {
  const chat = await start(null, "Hello");
  const call = { id: "waiting", kind: "tool", threadId: chat, botId: chat, createdAt: new Date().toISOString(), call: { id: "c1", name: "bash", summary: "Working", status: "running" } };
  server.store.emit({ type: "message_upsert", message: call as unknown as Message });
  fill(chat, 350);
  server.archive.sweep(new Date());
  assert.equal(threadOf(chat)[0]?.id, "waiting");
});

test("the activity record is trimmed from its old end", () => {
  for (let i = 0; i < 800; i++) server.ops.record("action", "You", null, null, `did ${i}`);
  const all = server.snap().activity.map((entry) => entry.id);
  server.archive.sweep(new Date());
  assert.deepEqual(server.snap().activity.map((entry) => entry.id), all.slice(0, 500));
  assert.equal(server.snap().earlier[ACTIVITY], all.length - 500);
});

test("a chat is deleted with its old messages and its saved conversation, the project's work stays", async () => {
  const project = server.engine.createProject({ name: "Bakery", brief: "" });
  mkdirSync(join(server.dataDir, "workspaces", project.id), { recursive: true });
  const chat = await start(project.id, "Order the oven");
  const saved = () => readdirSync(join(server.dataDir, "claude/projects"), { recursive: true }).filter((name) => String(name).endsWith(".jsonl")).length;
  const kept = saved();
  fill(chat, 350);
  server.archive.sweep(new Date());
  server.engine.removeBot(chat);
  assert.ok(server.ops.botById(chat), "only an archived chat can be deleted");
  server.engine.setBotArchived(chat, true);
  server.engine.removeBot(chat);
  assert.equal(server.ops.botById(chat), undefined);
  assert.equal(threadOf(chat).length, 0);
  assert.equal(server.snap().earlier[chat], undefined);
  assert.equal(server.archive.read(chat, 5000).length, 0);
  assert.ok(existsSync(join(server.dataDir, "workspaces", project.id)));
  await server.until("the saved conversation to go", () => saved() === kept - 1);
});

test("a project is deleted with its chats, secrets and folder, and nothing of another project", async () => {
  const doomed = server.engine.createProject({ name: "Doomed", brief: "" });
  const safe = server.engine.createProject({ name: "Safe", brief: "" });
  const chat = await start(doomed.id, "Begin");
  const kept = await start(safe.id, "Begin");
  const folder = join(server.dataDir, "workspaces", doomed.id);
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(server.dataDir, "workspaces", safe.id), { recursive: true });
  writeFileSync(join(folder, "a.txt"), "x");
  server.engine.removeProject(doomed.id);
  assert.ok(existsSync(folder), "only an archived project can be deleted");
  server.engine.updateProject(doomed.id, { status: "archived" });
  server.engine.removeProject(doomed.id);
  assert.ok(!server.snap().projects.some((project) => project.id === doomed.id));
  assert.equal(server.ops.botById(chat), undefined);
  await server.until("the folder to go", () => !existsSync(folder));
  assert.ok(![...server.driver.status.keys()].some((name) => name.endsWith(doomed.id)));
  assert.ok(existsSync(join(server.dataDir, "workspaces", safe.id)));
  assert.equal(threadOf(kept).length, 2);
  // What it cost stays in the totals, and the record says it was deleted.
  const left = Object.entries({ ...server.snap(), activity: [], directorLog: [], usage: [] }).filter(([, value]) => JSON.stringify(value).includes(doomed.id));
  assert.deepEqual(left, []);
});
