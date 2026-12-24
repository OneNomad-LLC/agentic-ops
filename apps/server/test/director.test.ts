import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startServer } from "./harness";
import type { Reply, Request } from "../src/stand-in";

const DIRECTOR = "b_director";
let answer: (request: Request) => Reply | Promise<Reply>;
let server: Awaited<ReturnType<typeof startServer>>;

before(async () => {
  server = await startServer((request) => answer(request));
});
after(() => server.close());

const isDirector = (request: Request) => request.system.includes("the one bot over all");
const isAgent = (request: Request) => request.system.includes("a permanent agent working for the owner");
const bot = (id: string) => server.snap().bots.find((b) => b.id === id)!;
const pending = () => server.snap().cards.filter((card) => card.status === "pending");

test("the Director sets up a project and its first chat from one message", async () => {
  let tools: string[] = [];
  answer = (request) => {
    if (!isDirector(request)) return { text: "On it." };
    tools = request.tools;
    if (request.said.length > 1) return { text: "The bakery project is set up." };
    return { tool: "create_project", input: { name: "Bakery", brief: "A site for a bakery.", first_message: "Build the home page" } };
  };
  server.engine.sendMessage(DIRECTOR, "Start a project for a bakery site");
  await server.until("the Director to answer", () => server.said(DIRECTOR).at(-1) === "The bakery project is set up.");
  const project = server.snap().projects.find((p) => p.name === "Bakery")!;
  const chat = server.snap().bots.find((b) => b.projectId === project.id)!;
  await server.until("the first chat to run", () => server.said(chat.id).at(-1) === "On it.");
  assert.ok(!tools.some((name) => /bash|desktop|browser|file/.test(name)), `the Director has no computer: ${tools}`);
  assert.equal(server.snap().activity.find((entry) => entry.text === "Created project Bakery")?.actor, "Director");
});

test("an agent the owner asks for a project sets one up, and says who began it", async () => {
  const { id: agent } = server.engine.createAgent({ name: "Olive", title: "Planner", instructions: "" });
  answer = (request) => {
    if (request.last.includes("Lay out the beds")) return { text: "On it." };
    if (request.last.includes("already is a project") || request.last.includes("Created project")) return { text: request.last };
    return { tool: "create_project", input: { name: "Garden plan", brief: "Plan the garden.", first_message: "Lay out the beds" } };
  };
  server.engine.sendMessage(agent, "Make a project for the garden");
  await server.until("the project", () => server.said(agent).at(-1)?.includes("Created project"));
  const project = server.snap().projects.find((entry) => entry.name === "Garden plan")!;
  const chat = server.snap().bots.find((entry) => entry.projectId === project.id)!;
  await server.until("its first chat", () => server.said(chat.id).at(-1) === "On it.");
  const first = server.snap().threads.find((message) => message.threadId === chat.id && message.kind === "text");
  assert.equal(first?.kind === "text" && first.botId, agent);
  assert.ok(server.snap().cards.some((card) => card.kind === "info" && card.botId === agent && card.title === "Created project Garden plan"));
  server.engine.sendMessage(agent, "Make it again");
  await server.until("the refusal", () => server.said(agent).at(-1)?.includes("already is a project"));
  assert.equal(server.snap().projects.filter((entry) => entry.name === "Garden plan").length, 1);
});

test("a ping hands the Director what is stopped, and it gets it moving", async () => {
  const projectId = server.engine.createProject({ name: "Stalled", brief: "" }).id;
  answer = () => ({ text: "I will stop here." });
  const chat = server.engine.startChat({ projectId, firstMessage: "Write the copy" }).id;
  server.engine.addWorkItem({ projectId, assigneeId: null, title: "Write the copy" });
  await server.until("the chat to stop", () => bot(chat).state === "idle" && server.said(chat).length === 2);
  let woken = "";
  answer = (request) => {
    if (!isDirector(request)) return { text: `Carrying on after: ${request.last}` };
    if (!request.last.includes("Stopped right now")) return { text: "Pushed one chat." };
    woken = request.last;
    return { tool: "message", input: { id: chat, text: "Finish the copy.", kind: "nudged", reason: "It stopped with work open." } };
  };
  server.engine.pingDirector();
  await server.until("the chat to carry on", () => server.said(chat).at(-1)?.startsWith("Carrying on after:"));
  assert.match(woken, /Stalled/);
  assert.match(woken, /I will stop here/);
  assert.ok(server.snap().directorLog.some((entry) => entry.action === "nudged" && entry.reason === "It stopped with work open."));
});

test("a chat's first request to an agent waits for the owner, and the next one does not", async () => {
  const agent = server.engine.createAgent({ name: "Marcus", title: "Finance advisor", instructions: "Keep the books." }).id;
  const projectId = server.engine.createProject({ name: "Pricing", brief: "" }).id;
  answer = (request) => {
    if (isAgent(request)) return { text: `The figure is 42. (${request.system.includes("Keep the books.") ? "books" : "none"})` };
    if (request.last.startsWith("Answer from Marcus")) return { text: `Got it: ${request.last.split("\n")[1]}` };
    if (/ask Marcus/i.test(request.last)) return { tool: "ask_agent", input: { agent: "@Marcus", request: "What is the margin?" } };
    return { text: "Asked." };
  };
  const chat = server.engine.startChat({ projectId, firstMessage: "Ask Marcus for the margin" }).id;
  await server.until("the card", () => pending().length === 1);
  await server.until("the chat to wait", () => bot(chat).state === "waiting");
  assert.equal(pending()[0]?.title, "Let Pricing ask Marcus");
  assert.equal(server.said(agent).length, 0, "nothing reaches the agent before approval");
  server.engine.decideCard(pending()[0]!.id, "approved", { editedPayload: "What is the margin on bread?" });
  await server.until("the answer", () => server.said(chat).at(-1) === "Got it: The figure is 42. (books)");
  assert.match(server.said(agent)[0] ?? "", /What is the margin on bread\?/, "what is sent is the edited request");
  const before = server.said(agent).length;
  server.engine.sendMessage(chat, "Ask Marcus again");
  await server.until("the second answer", () => server.said(agent).length === before + 2 && bot(chat).state === "idle" && !bot(chat).currentAction);
  assert.equal(pending().length, 0);
});

test("a proposed agent exists only once approved, and a rejection reaches the Director", async () => {
  const heard: string[] = [];
  answer = (request) => {
    heard.push(request.last);
    if (request.last.startsWith("Propose")) return { tool: "propose_agent", input: { name: "Jenny", title: "Personal assistant", instructions: "Mind the calendar.", reason: "You asked." } };
    return { text: "Fine." };
  };
  const propose = async () => {
    server.engine.sendMessage(DIRECTOR, "Propose an assistant");
    await server.until("the card", () => pending().length === 1);
    await server.until("the Director to wait", () => bot(DIRECTOR).state === "waiting");
    return pending()[0]!.id;
  };
  const jenny = () => server.snap().bots.find((b) => b.name === "Jenny");
  server.engine.decideCard(await propose(), "rejected", { note: "Not yet" });
  await server.until("the Director to hear why", () => heard.some((text) => text.includes('They said: "Not yet"')));
  assert.equal(jenny(), undefined);
  await server.until("the Director to be free", () => bot(DIRECTOR).state === "idle");
  server.engine.decideCard(await propose(), "approved");
  await server.until("Jenny", () => jenny());
  assert.equal(jenny()?.instructions, "Mind the calendar.");
});

test("an agent hires into a project once the owner approves, and gives the new one work", async () => {
  const { id: lead } = server.engine.createAgent({ name: "Lead", title: "Project lead", instructions: "" });
  const projectId = server.engine.createProject({ name: "PDFs", brief: "Tag pages." }).id;
  const hire = { name: "Scorer", title: "Accessibility scorer", instructions: "Judge pages. Build nothing.", reason: "You asked for one." };
  let system = "";
  answer = (request) => {
    if (request.system.includes("You are Scorer")) return (system = request.system), { text: "Scored 40 of 40." };
    if (request.last === "Hire a scorer") return { tool: "propose_agent", input: { ...hire, project: "pdfs" } };
    if (request.last === "Hire one for nothing") return { tool: "propose_agent", input: hire };
    if (request.last === "Give it work") return { tool: "ask_agent", input: { agent: "Scorer", request: "Score the pages." } };
    return { text: request.last };
  };
  server.engine.sendMessage(lead, "Hire one for nothing");
  await server.until("the refusal", () => server.said(lead).at(-1)?.includes("Say which project it is for"));
  server.engine.sendMessage(lead, "Hire a scorer");
  await server.until("the card", () => pending().length === 1 && bot(lead).state === "waiting");
  assert.equal(pending()[0]?.title, "Create the agent Scorer in PDFs");
  const scorer = () => server.snap().bots.find((entry) => entry.name === "Scorer");
  assert.equal(scorer(), undefined);
  server.engine.sendMessage(lead, "Hire a scorer");
  await server.until("the second refusal", () => server.said(lead).at(-1)?.includes("already been asked for that agent"));
  assert.equal(pending().length, 1);
  server.engine.decideCard(pending()[0]!.id, "approved");
  await server.until("the lead to hear", () => server.said(lead).at(-1)?.includes("now exists in PDFs"));
  const { kind, projectAgent, projectId: home, instructions } = scorer()!;
  assert.deepEqual({ kind, projectAgent, home, instructions }, { kind: "chat", projectAgent: true, home: projectId, instructions: hire.instructions });
  assert.equal(server.snap().activity.find((entry) => entry.text === "Created the agent Scorer in PDFs")?.actor, "Lead");

  server.engine.sendMessage(lead, "Give it work");
  await server.until("the first request", () => pending().length === 1);
  assert.equal(pending()[0]?.title, "Let Lead ask PDFs");
  server.engine.decideCard(pending()[0]!.id, "approved");
  await server.until("the answer", () => server.said(lead).at(-1)?.includes("Scored 40 of 40."));
  assert.match(system, /Judge pages\. Build nothing\./);
  assert.match(system, /# The project: PDFs/);

  // A chat of the same project needs no approval, and one of another project does not see it.
  const chat = server.engine.startChat({ projectId, firstMessage: "Give it work" }).id;
  await server.until("the chat's answer", () => server.said(chat).at(-1)?.includes("Scored 40 of 40."));
  assert.equal(pending().length, 0);
  const other = server.engine.startChat({ projectId: server.engine.createProject({ name: "Elsewhere", brief: "" }).id, firstMessage: "Give it work" }).id;
  await server.until("the refusal", () => server.said(other).at(-1)?.includes("There is no agent called Scorer"));
});

test("a chat hires into its own project, whatever it says", async () => {
  const projectId = server.engine.createProject({ name: "Own", brief: "" }).id;
  answer = (request) => (request.last === "Hire" ? { tool: "propose_agent", input: { name: "Tester", title: "Test engineer", project: "PDFs", instructions: "Test.", reason: "You asked." } } : { text: request.last });
  const chat = server.engine.startChat({ projectId, firstMessage: "Hire" }).id;
  await server.until("the card", () => pending().length === 1 && bot(chat).state === "waiting");
  server.engine.decideCard(pending()[0]!.id, "approved");
  await server.until("Tester", () => server.snap().bots.find((entry) => entry.name === "Tester")?.projectId === projectId);
  await server.until("the chat to hear", () => server.said(chat).at(-1)?.includes("now exists in Own"));
});

test("an agent's routine runs when it is due", async () => {
  const agent = server.engine.createAgent({ name: "Sweep", title: "Assistant" }).id;
  answer = (request) => {
    if (request.last.includes("Your routine is due")) return { text: "Swept." };
    return request.said.length === 1 ? { tool: "add_routine", input: { name: "Sweep the inbox", schedule: "Every weekday at 7:30" } } : { text: "Set up." };
  };
  server.engine.sendMessage(agent, "Sweep my inbox every weekday");
  await server.until("the routine", () => server.said(agent).at(-1) === "Set up.");
  const routine = server.snap().routines.find((r) => r.agentId === agent)!;
  assert.ok(new Date(routine.nextRunAt!) > new Date());
  assert.throws(() => server.engine.createRoutine({ projectId: null, agentId: agent, name: "Nonsense", schedule: "whenever" }), /not a schedule/);
  server.ops.emit({ type: "routine_upsert", routine: { ...routine, nextRunAt: new Date(Date.now() - 1000).toISOString() } });
  await server.until("the routine to run", () => server.said(agent).at(-1) === "Swept.");
  assert.ok(new Date(server.snap().routines.find((r) => r.id === routine.id)!.nextRunAt!) > new Date());
});

test("the Director's conversation is summed up at the point the owner chose, and no other", async () => {
  const requests: Request[] = [];
  answer = (request) => {
    requests.push(request);
    if (/summary/i.test(request.last) && !request.last.includes("Ask ")) return { text: "<summary>We talked about the walnut oven.</summary>" };
    return { text: `Reply to ${request.last.match(/Ask \w+/)?.[0]}`, tokens: 450_000 };
  };
  const ask = async (word: string) => {
    server.engine.sendMessage(DIRECTOR, `Ask ${word}`);
    await server.until(`the reply to ${word}`, () => server.said(DIRECTOR).at(-1) === `Reply to Ask ${word}` && bot(DIRECTOR).state === "idle");
  };
  const summed = () => requests.some((request) => request.said.some((text) => text.includes("walnut oven")));
  server.engine.updateDirectorSettings({ autoCompact: true, autoCompactPct: 85 });
  await ask("one");
  await ask("two");
  assert.ok(!summed());
  server.engine.updateDirectorSettings({ autoCompactPct: 30 });
  await ask("three");
  assert.ok(summed());
  assert.ok(!server.said(DIRECTOR).some((text) => text.includes("walnut")), "the summary is not said in the chat");
});
