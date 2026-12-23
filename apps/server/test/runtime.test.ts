import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { newestClaude } from "@agentic-ops/shared";
import { startServer } from "./harness";
import type { Reply, Request } from "../src/stand-in";

let answer: (request: Request) => Reply | Promise<Reply>;
let server: Awaited<ReturnType<typeof startServer>>;

before(async () => {
  server = await startServer((request) => answer(request));
});
after(() => server.close());

const isSubchat = (request: Request) => request.system.includes("You are a sub-chat.");
const project = (name: string) => server.engine.createProject({ name, brief: `The brief of ${name}` }).id;
const start = (projectId: string | null, firstMessage: string) => server.engine.startChat({ projectId, firstMessage }).id;
const bot = (id: string) => server.snap().bots.find((b) => b.id === id)!;

test("a chat splits its goal, its sub-chats do the work, and it reports back", async () => {
  let most = 0;
  let toolNames: string[] = [];
  const projectId = project("Split");
  answer = (request) => {
    most = Math.max(most, server.snap().bots.filter((b) => b.kind === "subchat" && !b.archivedAt).length);
    if (isSubchat(request)) {
      assert.match(request.system, /The brief of Split/);
      assert.ok(!request.tools.some((name) => name.endsWith("start_subchats")), "sub-chats cannot start sub-chats");
      const part = /part-\d/.exec(request.said[0] ?? "")?.[0];
      return request.said.length === 1
        ? { tool: "bash", input: { command: `echo made ${part} > ${part}.txt; sleep 0.5; cat ${part}.txt`, description: `Making ${part}` } }
        : { text: `Done with ${part}: ${request.last}` };
    }
    toolNames = request.tools;
    if (request.last.startsWith("Report from")) return { text: `All in. ${request.last.match(/made part-\d/g)?.sort().join(", ")}` };
    if (request.said.length === 1) {
      const parts = [1, 2, 3, 4].map((n) => ({ name: `Part ${n}`, task: `Make part-${n}` }));
      return { tool: "start_subchats", input: { parts } };
    }
    return { text: "I started four sub-chats." };
  };
  const chat = start(projectId, "Make four parts");
  await server.until("the final report", () => server.said(chat).some((text) => text.startsWith("All in.")));

  assert.equal(server.said(chat).at(-1), "All in. made part-1, made part-2, made part-3, made part-4");
  assert.equal(most, 3, "no more than three run at once");
  assert.equal(readFileSync(join(server.dataDir, "workspaces", projectId, "part-4.txt"), "utf8"), "made part-4\n");
  const items = server.snap().workItems.filter((item) => item.projectId === projectId);
  assert.deepEqual(items.map((item) => item.status), ["done", "done", "done", "done"]);
  await server.until("the files to be listed", () => server.snap().files.filter((file) => file.projectId === projectId).length === 4);
  assert.ok(!toolNames.some((name) => /^(Bash|Read|Write|Edit|WebFetch|Task|Agent)$/.test(name)), `Claude Code's own tools are off: ${toolNames}`);
  await server.until("the chat to be idle", () => bot(chat).state === "idle");
});

test("a bot knows its model, and every answer says which one wrote it", async () => {
  const asked: string[] = [];
  answer = (request) => {
    asked.push(request.model);
    return { text: /You are running on (\S+) now/.exec(request.system)?.[1] ?? "I cannot tell" };
  };
  const { id } = server.engine.startChat({ projectId: null, firstMessage: "Which model are you?", model: "claude-haiku-5-5" });
  const answers = () => server.snap().threads.flatMap((m) => (m.threadId === id && m.kind === "text" && m.author === "bot" && !m.streaming ? [m] : []));
  await server.until("the first answer", () => answers().length === 1 && bot(id).state === "idle");
  server.engine.updateBot(id, { model: "claude-sonnet-5-6" });
  server.engine.sendMessage(id, "And now?");
  await server.until("the second answer", () => answers().length === 2);
  for (const list of [asked, answers().map(({ text }) => text), answers().map(({ model }) => model)]) assert.deepEqual(list, ["claude-haiku-5-5", "claude-sonnet-5-6"]);
});

test("a bot thinks as hard as the owner says, and so do its sub-chats on the same model", async () => {
  const asked: string[] = [];
  answer = (request) => {
    const who = isSubchat(request) ? (/part-\w+/.exec(request.said[0] ?? "")?.[0] ?? "") : "chat";
    if (request.said.length === 1 || who === "chat") asked.push(`${who} ${request.effort}`);
    if (who !== "chat") return { text: "Done." };
    if (request.last === "Split it") return { tool: "start_subchats", input: { parts: [{ name: "Same", task: "Do part-same", model: "opus" }, { name: "Other", task: "Do part-other", model: "haiku" }] } };
    return { text: "Fine." };
  };
  const { id } = server.engine.startChat({ projectId: null, firstMessage: "Hi", model: newestClaude(server.snap().claudeModels, "opus"), effort: "low" });
  const idle = (count: number) => server.until(`answer ${count}`, () => server.said(id).filter((text) => text === "Fine.").length === count && bot(id).state === "idle");
  await idle(1);
  assert.deepEqual(asked.splice(0), ["chat low"]);
  server.engine.updateBot(id, { effort: "max" });
  server.engine.sendMessage(id, "Again");
  await idle(2);
  assert.deepEqual(asked.splice(0), ["chat max"]);
  server.engine.sendMessage(id, "Split it");
  await server.until("the reports", () => asked.length >= 4 && server.said(id).filter((text) => text === "Fine.").length === 4 && bot(id).state === "idle");
  assert.ok(asked.includes("part-same max"), asked.join(", "));
  assert.ok(asked.some((line) => line.startsWith("part-other") && line !== "part-other max"), asked.join(", "));
});

test("a paused project stops mid-command and carries on when resumed", async () => {
  const projectId = project("Pause");
  let resumedWith = "";
  answer = (request) => {
    if (request.last.includes("You were cut off")) {
      resumedWith = request.last;
      return { text: "Carried on." };
    }
    return { tool: "bash", input: { command: "sleep 30", description: "A long job" } };
  };
  const chat = start(projectId, "Do the long job");
  await server.until("the command to run", () => bot(chat).currentAction === "A long job");
  server.engine.updateProject(projectId, { paused: true });
  assert.equal(bot(chat).currentAction, "Paused");
  await server.until("the sandbox to freeze", () => [...server.driver.status].some(([name, state]) => name.endsWith(projectId) && state === "paused"));
  server.engine.sendMessage(chat, "And one more thing");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(server.said(chat).at(-1), "And one more thing", "nothing runs while paused");
  server.engine.updateProject(projectId, { paused: false });
  await server.until("the chat to carry on", () => server.said(chat).at(-1) === "Carried on.");
  assert.match(resumedWith, /Do the long job[\s\S]*And one more thing/);
});

test("a restart picks up a turn it cut off", async () => {
  answer = (request) => (request.last.includes("You were cut off") ? { text: "Back again." } : { tool: "bash", input: { command: "sleep 30", description: "Waiting" } });
  const chat = start(null, "Survive a restart");
  await server.until("the command to run", () => bot(chat).currentAction === "Waiting");
  await server.restart();
  await server.until("the chat to carry on", () => server.said(chat).at(-1) === "Back again.");
});

test("stopping a turn ends it for good, and the chat still remembers", async () => {
  answer = (request) => (request.last === "Still there?" ? { text: `Yes. You first said: ${request.said[0]}` } : { tool: "bash", input: { command: "sleep 30", description: "Stuck" } });
  const chat = start(null, "Get stuck");
  await server.until("the command to run", () => bot(chat).currentAction === "Stuck");
  server.engine.stopTurn(chat);
  assert.equal(bot(chat).state, "idle");
  server.engine.sendMessage(chat, "Still there?");
  await server.until("an answer", () => server.said(chat).at(-1)?.startsWith("Yes."));
  assert.equal(server.said(chat).at(-1), "Yes. You first said: Get stuck");
});

test("notes are kept in the project and read by a later chat", async () => {
  const projectId = project("Notes");
  answer = (request) => (request.said.length === 1 ? { tool: "save_note", input: { title: "Colour", body: "The owner likes teal." } } : { text: "Saved it." });
  await server.until("the note", ((chat) => () => server.said(chat).at(-1) === "Saved it.")(start(projectId, "Remember teal")));
  answer = (request) => (request.said.length === 1 ? { tool: "read_notes", input: { query: "colour" } } : { text: request.last });
  const chat = start(projectId, "Which colour?");
  await server.until("the note to be read", () => server.said(chat).at(-1)?.includes("The owner likes teal."));
});

test("stop everything halts all work until it is resumed", async () => {
  answer = (request) => (request.last.includes("You were cut off") ? { text: "Moving again." } : { tool: "bash", input: { command: "sleep 30", description: "Busy" } });
  const chats = [start(null, "First job"), start(project("Other"), "Second job")];
  await server.until("both to run", () => chats.every((id) => bot(id).currentAction === "Busy"));
  server.engine.updateWorkspace({ stopped: true });
  await server.until("every sandbox to freeze", () => [...server.driver.status.values()].every((state) => state === "paused"));
  assert.ok(chats.every((id) => bot(id).currentAction === "Stopped"));
  server.engine.updateWorkspace({ stopped: false });
  await server.until("both to carry on", () => chats.every((id) => server.said(id).at(-1) === "Moving again."));
});

test("a missing sign-in is explained, and the work waits for it", async () => {
  let signedIn = false;
  answer = () => (signedIn ? { text: "Now it works." } : { status: 401, error: "authentication_error" });
  const chat = start(null, "Say hello");
  await server.until("the chat to be blocked", () => bot(chat).state === "blocked");
  assert.match(server.events(chat).at(-1) ?? "", /not signed in/);
  signedIn = true;
  server.engine.sendMessage(chat, "Try now");
  await server.until("an answer", () => server.said(chat).at(-1) === "Now it works.");
});
