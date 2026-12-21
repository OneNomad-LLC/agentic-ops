import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startServer } from "./harness";
import type { Reply, Request } from "../src/stand-in";

let answer: (request: Request) => Reply | Promise<Reply> = () => ({ text: "Fine." });
let server: Awaited<ReturnType<typeof startServer>>;
before(async () => void (server = await startServer((request) => answer(request))));
after(() => server.close());

const bot = (id: string) => server.snap().bots.find((entry) => entry.id === id)!;
const start = (projectId: string | null, firstMessage: string) => server.engine.startChat({ projectId, firstMessage }).id;
const rest = (id: string, text: string) => server.until(`"${text}"`, () => server.said(id).at(-1) === text && bot(id).state === "idle");
const old = new Date(Date.now() - 30 * 86_400_000).toISOString();

test("a later chat finds what was said in an earlier one of its project, and in no other", async () => {
  const [mine, other] = ["Mine", "Other"].map((name) => server.engine.createProject({ name, brief: "" }).id);
  answer = ({ last }) => ({ text: `Noted: ${last}` });
  const first = start(mine!, "The pricing page uses the zebra layout");
  const elsewhere = start(other!, "The zebra is secret here");
  await rest(first, "Noted: The pricing page uses the zebra layout");
  await rest(elsewhere, "Noted: The zebra is secret here");
  // Out of the snapshot, which is where most of what is worth searching for is.
  for (let i = 0; i < 40; i += 1) server.ops.post({ id: `m_fill_${i}`, kind: "text", threadId: first, author: "user", botId: null, text: `filler ${i}`, createdAt: old, streaming: false });
  server.store.emit({ type: "bot_upsert", bot: { ...bot(first), lastActivityAt: old } });
  server.archive.sweep(new Date());
  assert.ok(!server.said(first).some((text) => text.includes("zebra")));

  const seen: string[] = [];
  answer = ({ said, last }) => {
    if (said.length > 1) seen.push(last);
    if (said.length === 1) return { tool: "search_chats", input: { query: "zebra layout" } };
    const hit = /chat (\S+) "[^"]*", message (\S+),/.exec(last);
    return hit && said.length === 3 ? { tool: "read_chat", input: { chat: hit[1], message: hit[2] } } : { text: "Found it." };
  };
  const later = start(mine!, "Which layout was it?");
  await rest(later, "Found it.");
  assert.ok(seen[0]!.includes("pricing page uses the zebra layout") && !seen[0]!.includes("secret"), seen[0]);
  assert.ok(seen[1]!.includes("Owner: The pricing page uses the zebra layout") && seen[1]!.includes("filler 0"), seen[1]);

  answer = ({ said, last }) => (said.length === 1 ? { tool: "read_chat", input: { chat: elsewhere } } : { text: last });
  const nosy = start(mine!, "Read the other one");
  await server.until("the refusal", () => server.said(nosy).at(-1)?.includes("There is no such chat here"));
});

test("a finished sub-chat can be sent back to work, and still knows what it did", async () => {
  const reports: string[] = [];
  let remembered: string[] = [];
  answer = (request) => {
    if (request.system.includes("You are a sub-chat.")) {
      if (request.last.includes("Make it blue")) remembered = request.said;
      return { text: request.last.includes("Make it blue") ? "It is blue now." : "The box is made." };
    }
    if (request.last.startsWith("Report from")) {
      reports.push(request.last);
      return reports.length === 1 ? { tool: "follow_up_subchat", input: { subchat: "box", message: "Make it blue" } } : { text: "All good." };
    }
    return request.said.length === 1 ? { tool: "start_subchats", input: { parts: [{ name: "Box", task: "Make a box" }] } } : { text: "On it." };
  };
  const tasks: string[] = [];
  server.judge = (request) => (tasks.push(request.last), { text: '{"verdict":"done","reason":"Yes."}' });
  const chat = start(null, "I need a box");
  await rest(chat, "All good.");
  assert.equal(server.snap().bots.filter((entry) => entry.parentId === chat).length, 1);
  assert.ok(remembered.some((text) => text.includes("Make a box")) && remembered.some((text) => text.includes("The box is made.")));
  assert.match(tasks[1]!, /<task>\nMake a box\n\nLater it was also asked:\nMake it blue/);
  assert.match(reports[1]!, /It is blue now\./);
});

test("a long conversation that cannot be reopened is summed up, with its end kept word for word", async () => {
  answer = () => ({ text: "Start." });
  const chat = start(null, "The code word is walnut");
  await rest(chat, "Start.");
  for (let i = 0; i < 60; i += 1)
    server.ops.post({ id: `m_long_${i}`, kind: "text", threadId: chat, author: i % 2 ? "bot" : "user", botId: i % 2 ? chat : null, text: `step ${i} ${"word ".repeat(150)}`, createdAt: new Date().toISOString(), streaming: false });
  server.db.prepare("DELETE FROM bot_sessions WHERE bot_id = ?").run(chat);
  let summed = "";
  let given = "";
  answer = (request) => {
    if (request.system.includes("You write the handover")) return (summed = request.last), { text: "## Goal\nThe walnut." };
    given = request.last;
    return { text: "Carrying on." };
  };
  server.engine.sendMessage(chat, "Go on");
  await rest(chat, "Carrying on.");
  assert.ok(summed.includes("The code word is walnut") && !summed.includes("step 59 "));
  assert.match(given, /<summary>\n## Goal\nThe walnut\.\n<\/summary>\n<earlier>[\s\S]*step 59 [\s\S]*<\/earlier>[\s\S]*Go on/);
  assert.ok(!given.includes("walnut layout") && !given.includes("step 0 "));
});

test("once a day the notes are brought up to date, but for the owner's own", async () => {
  const { createTidier } = await import("../src/bots/tidy");
  const project = server.engine.createProject({ name: "Shop", brief: "" }).id;
  const quiet = server.engine.createProject({ name: "Quiet", brief: "" }).id;
  answer = () => ({ text: "Understood." });
  const chat = start(project, "We ship on Fridays now, not Mondays");
  await rest(chat, "Understood.");
  const note = (title: string, body: string, authorId: string | null) => server.store.emit({ type: "note_upsert", note: { id: `n_${title}`, projectId: project, botId: null, title, body, authorId, updatedAt: old } });
  note("Shipping", "Mondays", chat);
  note("Old", "No longer so", chat);
  note("Mine", "Leave this", null);

  const asked: string[] = [];
  answer = (request) => {
    assert.match(request.system, /You keep the notes/);
    assert.deepEqual(request.tools, []);
    asked.push(request.last);
    return { text: JSON.stringify({ save: [{ title: "shipping", body: "Fridays" }, { title: "Mine", body: "Changed" }], remove: ["Old", "Mine"], summary: "Shipping moved to Fridays." }) };
  };
  const tidy = createTidier(server.ops, server.db, server.archive, server.runtime);
  const mark = server.db.prepare("INSERT OR REPLACE INTO notes_tidied (shelf, at) VALUES (?, ?)");
  for (const id of [project, quiet]) mark.run(id, old);
  server.engine.updateWorkspace({ tidyNotes: false });
  tidy(new Date());
  server.engine.updateWorkspace({ tidyNotes: true });
  tidy(new Date());
  const notes = () => Object.fromEntries(server.snap().notes.filter((entry) => entry.projectId === project).map((entry) => [entry.title, entry.body]));
  await server.until("the notes", () => notes().shipping === "Fridays");
  assert.deepEqual(notes(), { shipping: "Fridays", Mine: "Leave this" });
  assert.equal(asked.length, 1, "nothing was said in the other project");
  assert.ok(asked[0]!.includes("Owner: We ship on Fridays now") && asked[0]!.includes("## Mine (by the owner)"));
  assert.ok(server.snap().activity.some((entry) => entry.text.includes("Shipping moved to Fridays")));
  tidy(new Date());
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(asked.length, 1, "it is not due again");
});
