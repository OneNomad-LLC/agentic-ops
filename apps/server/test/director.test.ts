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
const leadOf = (projectId: string) => server.snap().projects.find((project) => project.id === projectId)!.leadId!;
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
  const chat = leadOf(projectId);
  server.engine.sendMessage(chat, "Write the copy");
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

test("a project's lead hires, hands out work, and is the only one spoken to from outside", async () => {
  const { id: outsider } = server.engine.createAgent({ name: "Lead of leads", title: "Planner", instructions: "" });
  const projectId = server.engine.createProject({ name: "PDFs", brief: "Tag pages." }).id;
  const lead = leadOf(projectId);
  const hire = { name: "Scorer", title: "Accessibility scorer", instructions: "Judge pages. Build nothing.", reason: "The plan needs one." };
  let system = "";
  const tools: Record<string, string[]> = {};
  answer = (request) => {
    if (request.system.includes("You are Scorer")) return (system = request.system), { text: "Scored 40 of 40." };
    const who = request.system.includes("the lead of the owner's project PDFs") ? "lead" : isAgent(request) ? "outsider" : "chat";
    tools[who] = request.tools.map((name) => name.split("__").at(-1)!);
    if (request.last === "Hire a scorer") return { tool: "propose_agent", input: hire };
    if (request.last.endsWith("Score the pages")) return { tool: "ask_agent", input: { agent: "Scorer", request: "Score the pages." } };
    if (request.last === "Ask the project") return { tool: "ask_project", input: { project: "pdfs", request: "Score the pages" } };
    if (request.last === "Ask the scorer") return { tool: "ask_agent", input: { agent: "Scorer", request: "Score the pages." } };
    return { text: request.last };
  };
  server.engine.sendMessage(lead, "Hire a scorer");
  await server.until("the card", () => pending().length === 1 && bot(lead).state === "waiting");
  assert.equal(pending()[0]?.title, "Create the agent Scorer in PDFs");
  const scorer = () => server.snap().bots.find((entry) => entry.name === "Scorer");
  assert.equal(scorer(), undefined);
  server.engine.sendMessage(lead, "Hire a scorer");
  await server.until("the second refusal", () => server.said(lead).at(-1)?.includes("already been asked for that agent"));
  server.engine.decideCard(pending()[0]!.id, "approved");
  await server.until("the lead to hear", () => server.said(lead).at(-1)?.includes("now exists in PDFs"));
  const { kind, projectAgent, projectId: home, instructions } = scorer()!;
  assert.deepEqual({ kind, projectAgent, home, instructions }, { kind: "chat", projectAgent: true, home: projectId, instructions: hire.instructions });

  // Inside the project nobody needs approval.
  server.engine.sendMessage(lead, "Score the pages");
  await server.until("the answer", () => server.said(lead).at(-1)?.includes("Scored 40 of 40."));
  assert.equal(pending().length, 0);
  assert.match(system, /Judge pages\. Build nothing\./);
  assert.match(system, /- Lead: the project's lead/);

  // From outside, a project's agent is not to be had. The project is, by its lead.
  server.engine.sendMessage(outsider, "Ask the scorer");
  await server.until("the refusal", () => server.said(outsider).at(-1)?.includes("reached through the project's lead"));
  server.engine.sendMessage(outsider, "Ask the project");
  await server.until("the first request", () => pending().length === 1);
  assert.equal(pending()[0]?.title, "Let Lead of leads ask PDFs");
  const before = server.said(lead).length;
  server.engine.decideCard(pending()[0]!.id, "approved");
  await server.until("the lead to be asked", () => server.said(lead).length > before && server.said(outsider).at(-1)?.startsWith("Answer from Lead"));

  const chat = server.engine.startChat({ projectId, firstMessage: "Hello" }).id;
  await server.until("the chat", () => server.said(chat).at(-1) === "Hello" && bot(chat).state === "idle");
  assert.ok(!tools.outsider!.includes("propose_agent"));
  assert.ok(!tools.chat!.includes("ask_project"), "only the lead speaks for the project");
  assert.ok(tools.lead!.includes("ask_project"));
});

test("two projects ask each other through their leads, approved once for both ways", async () => {
  const [one, two] = ["Work", "Testing"].map((name) => leadOf(server.engine.createProject({ name, brief: "" }).id)) as [string, string];
  answer = (request) => {
    if (request.last === "Ask testing") return { tool: "ask_project", input: { project: "Testing", request: "The scores?" } };
    if (request.last === "Ask work") return { tool: "ask_project", input: { project: "Work", request: "The files?" } };
    if (request.last.includes("The scores?")) return { text: "Seven of ten." };
    if (request.last.includes("The files?")) return { text: "All there." };
    return { text: request.last };
  };
  server.engine.sendMessage(one, "Ask testing");
  await server.until("the card", () => pending().length === 1);
  assert.equal(pending()[0]?.title, "Let Work ask Testing");
  server.engine.decideCard(pending()[0]!.id, "approved");
  await server.until("the scores", () => server.said(one).at(-1)?.includes("Seven of ten."));
  server.engine.sendMessage(two, "Ask work");
  await server.until("the files", () => server.said(two).at(-1)?.includes("All there."));
  assert.equal(pending().length, 0);
});

test("a lead's questions and updates reach the owner through the Director, and the answer goes back", async () => {
  const lead = leadOf(server.engine.createProject({ name: "Engine", brief: "" }).id);
  const tools: Record<string, boolean> = {};
  answer = (request) => {
    if (!isDirector(request)) {
      tools[request.system.includes("the lead of the owner's project Engine") ? "lead" : "chat"] = request.tools.some((name) => name.endsWith("tell_director"));
      if (request.last === "Build it") return { tool: "tell_director", input: { kind: "question", text: "May I use the log library? I recommend yes." } };
      if (request.last === "Draw it") return { tool: "tell_director", input: { kind: "update", text: "The first picture is there." } };
      return { text: request.last };
    }
    if (request.last.includes('kind="question"')) return { text: `Engine asks: ${request.last}` };
    if (request.last === "Yes") return { tool: "message", input: { id: lead, text: "The owner says yes.", kind: "unblocked", reason: "Answered." } };
    return { text: request.last };
  };
  server.engine.sendMessage(lead, "Build it");
  await server.until("the Director to ask", () => server.said(DIRECTOR).at(-1)?.startsWith("Engine asks:") && bot(DIRECTOR).state === "idle");
  assert.match(server.said(DIRECTOR).at(-1)!, new RegExp(`${lead}[\\s\\S]*From Lead in Engine: May I use the log library\\?`));
  const asked = server.snap().threads.find((message) => message.threadId === DIRECTOR && message.kind === "text" && message.botId === lead);
  assert.equal(asked?.kind === "text" && asked.text, "From Lead in Engine: May I use the log library? I recommend yes.");
  await server.until("the lead to stop", () => bot(lead).state === "idle");
  server.engine.sendMessage(DIRECTOR, "Yes");
  await server.until("the lead to hear", () => server.said(lead).at(-1)?.endsWith("The owner says yes.") && bot(lead).state === "idle");

  server.engine.sendMessage(lead, "Draw it");
  await server.until("the Director to wake on the update", () => server.said(DIRECTOR).at(-1)?.includes('kind="update"') && bot(DIRECTOR).state === "idle");
  assert.ok(server.said(DIRECTOR).includes("From Lead in Engine: The first picture is there."));
  await server.until("the lead to carry on", () => server.said(lead).at(-1)?.startsWith("Sent. Carry on.") && bot(lead).state === "idle");

  server.engine.updateBot(DIRECTOR, { paused: true });
  server.engine.sendMessage(lead, "Build it");
  await server.until("the refusal", () => server.said(lead).at(-1)?.includes("Tell the owner in your last message instead"));
  server.engine.updateBot(DIRECTOR, { paused: false });
  const chat = server.engine.startChat({ projectId: bot(lead).projectId, firstMessage: "Hello" }).id;
  await server.until("the chat", () => server.said(chat).at(-1) === "Hello" && bot(chat).state === "idle");
  assert.deepEqual(tools, { lead: true, chat: false });
});

test("whatever begins to need the owner wakes the Director, once", async () => {
  const projectId = server.engine.createProject({ name: "Shop", brief: "" }).id;
  const lead = leadOf(projectId);
  const heard: string[] = [];
  answer = (request) => {
    if (isDirector(request)) return heard.push(request.last), { text: "Noted." };
    if (request.last === "Hire") return { tool: "propose_agent", input: { name: "Tess", title: "Tester", instructions: "Test.", reason: "The plan needs one." } };
    if (request.last.endsWith("Sign in")) return { tool: "hand_over_screen", input: { reason: "Sign in to the shop" } };
    // After a turn that failed, what was said then comes along with the next message.
    if (request.last.endsWith("Fail")) return { status: 400, error: "invalid_request_error" };
    return { text: "Fine." };
  };
  const rests = (state: string) => server.until(`the lead to be ${state}`, () => bot(lead).state === state && bot(DIRECTOR).state === "idle", 15_000);
  const tell = async (text: string, state: string) => {
    const turns = server.snap().threads.filter((message) => message.threadId === lead).length;
    server.engine.sendMessage(lead, text);
    await server.until("the lead to start", () => server.snap().threads.filter((message) => message.threadId === lead).length > turns + 1 || bot(lead).state === "thinking");
    await rests(state);
  };

  await tell("Hire", "waiting");
  assert.equal(heard.length, 1, "the card wakes it, and the lead that waits for the card does not do so again");
  assert.match(heard[0]!, /the project "Shop" [\s\S]*approval card from Lead[\s\S]*Create the agent Tess in Shop[\s\S]*The plan needs one/);
  server.engine.decideCard(pending()[0]!.id, "rejected");
  await rests("idle");

  await tell("Sign in", "waiting");
  assert.equal(heard.length, 2);
  assert.match(heard[1]!, /waiting, Sign in to the shop/);

  await tell("Fail", "blocked");
  await tell("Fail", "blocked");
  assert.equal(heard.length, 3, "failing again right after is not news");
  assert.match(heard[2]!, /blocked, Stopped by an error/);
  await tell("Better", "idle");
  await tell("Fail", "blocked");
  assert.equal(heard.length, 4);

  server.engine.addWorkItem({ projectId, assigneeId: null, title: "Pick a name" });
  const item = server.snap().workItems.find((entry) => entry.title === "Pick a name")!;
  server.engine.moveWorkItem(item.id, "waiting");
  await server.until("the board to wake it", () => heard.length === 5 && bot(DIRECTOR).state === "idle");
  assert.match(heard[4]!, /"Pick a name" was moved to waiting on the owner/);
  assert.equal(server.snap().directorLog.filter((entry) => entry.subject === "Shop" && entry.action === "escalated").length, 5);

  server.engine.updateDirectorSettings({ enabled: false });
  await tell("Sign in", "waiting");
  assert.equal(heard.length, 5, "it is left alone while it is off");
  server.engine.updateDirectorSettings({ enabled: true });
});

test("the Director speaks to leads only, and can start one over once", async () => {
  const projectId = server.engine.createProject({ name: "Stuck", brief: "" }).id;
  const old = leadOf(projectId);
  const chat = server.engine.startChat({ projectId, firstMessage: "Hello" }).id;
  const other = leadOf(server.engine.createProject({ name: "Waiting on it", brief: "" }).id);
  let heard = "";
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  answer = async (request) => {
    if (!isDirector(request)) {
      if (request.last === "Ask stuck") return { tool: "ask_project", input: { project: "Stuck", request: "Are you there?" } };
      if (request.last.includes("Are you there?")) await held;
      if (request.last.includes("You take over from the lead before you")) heard = request.last;
      return { text: request.last };
    }
    if (request.last === "Tell the chat") return { tool: "message", input: { id: chat, text: "Go on.", kind: "nudged", reason: "x" } };
    // The card can wake it at the same time, and then both are in one message.
    if (request.last.endsWith("Start it over")) return { tool: "restart_lead", input: { project_id: projectId, first_message: "Finish the page.", reason: "It repeats itself." } };
    return { text: request.last };
  };
  server.engine.setBotArchived(old, true);
  assert.equal(bot(old).archivedAt, null, "an open project keeps its lead");
  server.engine.sendMessage(DIRECTOR, "Tell the chat");
  await server.until("the refusal", () => server.said(DIRECTOR).at(-1)?.includes(`Message ${old} instead`));
  server.engine.sendMessage(other, "Ask stuck");
  await server.until("the card", () => pending().length === 1);
  server.engine.decideCard(pending()[0]!.id, "approved");
  await server.until("the old lead to hang", () => bot(old).state === "working" || bot(old).state === "thinking");
  server.engine.sendMessage(DIRECTOR, "Start it over");
  await server.until("a new lead", () => leadOf(projectId) !== old);
  release();
  await server.until("the new lead to start", () => heard.includes("Finish the page."));
  assert.ok(bot(old).archivedAt);
  await server.until("the one who waited to hear", () => server.said(other).at(-1)?.includes("was archived before it answered"));
  server.engine.sendMessage(DIRECTOR, "Start it over");
  await server.until("the second refusal", () => server.said(DIRECTOR).at(-1)?.includes("in the last day"));
  server.engine.updateProject(projectId, { leadId: chat });
  assert.equal(leadOf(projectId), chat);
  server.engine.updateProject(projectId, { leadId: other });
  assert.equal(leadOf(projectId), chat, "a lead comes from the project itself");
});

test("a project from before there were leads gets its oldest open chat", () => {
  const projectId = server.engine.createProject({ name: "Old", brief: "" }).id;
  const first = server.engine.startChat({ projectId, firstMessage: "First" }).id;
  server.engine.startChat({ projectId, firstMessage: "Second" });
  const project = server.snap().projects.find((entry) => entry.id === projectId)!;
  server.ops.emit({ type: "bot_removed", botIds: [project.leadId!] }, { type: "project_upsert", project: { ...project, leadId: undefined } });
  assert.equal(server.ops.ensureLead(projectId).id, first);
  assert.equal(leadOf(projectId), first);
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
