import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startServer } from "./harness";
import type { Reply, Request } from "../src/stand-in";

let answer: (request: Request) => Reply | Promise<Reply> = () => ({ text: "Fine." });
let server: Awaited<ReturnType<typeof startServer>>;
let judged: Request[] = [];
const judge = (...verdicts: object[]) => {
  judged = [];
  server.judge = (request) => {
    judged.push(request);
    return { text: JSON.stringify(verdicts[Math.min(judged.length, verdicts.length) - 1]) };
  };
};
before(async () => void (server = await startServer((request) => answer(request))));
beforeEach(() => server.engine.updateWorkspace({ checkWork: true }));
after(() => server.close());

const bot = (id: string) => server.snap().bots.find((entry) => entry.id === id)!;
const start = (firstMessage: string, goal = true) => server.engine.startChat({ projectId: null, firstMessage, goal }).id;
const settled = (id: string, status: string) => server.until(`the goal to be ${status}`, () => bot(id).goal?.status === status && !["thinking", "working"].includes(bot(id).state));

test("work with a goal is sent back until a check finds it done", async () => {
  let turns = 0;
  answer = (request) => {
    if (request.last.includes("Go make it") || request.last.includes("not done yet")) {
      turns += 1;
      return { tool: "bash", input: { command: `echo proof-${turns}`, description: "Making it" } };
    }
    return { text: `Made it, try ${turns}.` };
  };
  judge({ verdict: "continue", reason: "Only half is there.", next: "Make the other half." }, { verdict: "done", reason: "Both halves are there." });
  const chat = start("Go make it");
  await settled(chat, "done");

  assert.equal(turns, 2);
  assert.deepEqual(server.events(chat), ["Checked, and not done yet. Only half is there.", "Checked, and done. Both halves are there."]);
  assert.match(judged[0]!.last, /<task>\nGo make it\n<\/task>[\s\S]*Came back: proof-1[\s\S]*<final-message>\nMade it, try 1\./);
  assert.deepEqual(judged[0]!.tools, [], "the check can do nothing but read");
  assert.equal(bot(chat).state, "idle");

  server.engine.sendMessage(chat, "Thanks");
  await server.until("an answer", () => bot(chat).state === "idle" && server.said(chat).filter((text) => text.startsWith("Made it")).length === 3);
  assert.equal(judged.length, 2, "talk after it is done is not checked");
});

test("a chat without a goal is not checked", async () => {
  answer = () => ({ text: "Hello." });
  judge({ verdict: "continue", reason: "No." });
  const chat = start("Hi", false);
  await server.until("an answer", () => server.said(chat).at(-1) === "Hello." && bot(chat).state === "idle");
  assert.equal(judged.length, 0);
});

test("a goal that gets no further goes to the owner, and goes on when they answer", async () => {
  answer = () => ({ text: "I would rather not." });
  judge({ verdict: "continue", reason: "Nothing was done." });
  const chat = start("Do the thing");
  await settled(chat, "waiting");
  assert.equal(judged.length, 3);
  assert.equal(bot(chat).state, "waiting");
  assert.match(server.events(chat).at(-1)!, /cannot go on by itself\. It is not getting any further/);

  judge({ verdict: "blocked", reason: "It needs the password." }, { verdict: "done", reason: "Signed in." });
  server.engine.sendMessage(chat, "Try again");
  await server.until("it to ask", () => bot(chat).goal?.reason === "It needs the password.");
  await settled(chat, "waiting");
  server.engine.sendMessage(chat, "It is hunter2");
  await settled(chat, "done");
});

test("stopping a chat stops its goal, which can be taken up again or dropped", async () => {
  answer = () => ({ tool: "bash", input: { command: "sleep 30", description: "Slow" } });
  judge({ verdict: "done", reason: "Yes." });
  const chat = start("Take long");
  await server.until("the command", () => bot(chat).currentAction === "Slow");
  server.engine.stopTurn(chat);
  assert.equal(bot(chat).goal?.status, "stopped");
  answer = ({ system }) => ({ text: system.includes("# Your goal") ? "With a goal." : "Without." });
  server.engine.sendMessage(chat, "A question in between");
  await server.until("an answer", () => server.said(chat).at(-1) === "Without." && bot(chat).state === "idle");
  assert.equal(judged.length, 0);
  server.engine.setGoal(chat, "resume");
  await settled(chat, "done");
  assert.equal(server.said(chat).at(-1), "With a goal.");
  server.engine.setGoal(chat, "clear");
  assert.equal(bot(chat).goal, null);
});

test("a sub-chat is checked before its chat hears it is done", async () => {
  const reports: string[] = [];
  let tries = 0;
  answer = (request) => {
    if (request.system.includes("You are a sub-chat.")) return { text: `Try ${(tries += 1)}` };
    if (request.last.startsWith("Report from")) reports.push(request.last);
    return request.said.length === 1 ? { tool: "start_subchats", input: { parts: [{ name: "Part", task: "Make the part" }] } } : { text: "Noted." };
  };
  judge({ verdict: "continue", reason: "It is not there." }, { verdict: "done", reason: "Now it is." });
  const chat = start("Split it", false);
  await server.until("the report", () => reports.length === 1);
  assert.match(reports[0]!, /Report from your sub-chat "Part" \(s_\w+\):\nTry 2\n\n\[A check found it done: Now it is\.\]/);

  tries = 0;
  judge({ verdict: "blocked", reason: "There is no such part." });
  const other = start("Split it too", false);
  await server.until("the second report", () => reports.length === 2);
  assert.match(reports[1]!, /sub-chat "Part" \(s_\w+\), which did not finish:\nTry 1\n\n\[A check found it is not done: There is no such part\.\]/);
  assert.equal(server.snap().workItems.find((item) => item.title === "Part" && item.status === "blocked") !== undefined, true);

  judge({ verdict: "maybe" });
  const third = start("Split it again", false);
  await server.until("the third report", () => reports.length === 3);
  assert.match(reports[2]!, /\[It was not checked: The check gave no clear answer\.\]/);
  server.engine.updateWorkspace({ checkWork: false });
  judge({ verdict: "continue", reason: "Never asked." });
  const fourth = start("And again", false);
  await server.until("the fourth report", () => reports.length === 4);
  assert.equal(judged.length, 0);
  await server.until("all to rest", () => [chat, other, third, fourth].every((id) => bot(id).state === "idle"));
});
