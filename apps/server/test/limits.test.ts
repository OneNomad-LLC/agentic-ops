import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PlanStatus } from "@agentic-ops/shared";
import { startServer } from "./harness";
import { startModel, type Reply, type Request } from "../src/stand-in";

let answer: (request: Request) => Reply | Promise<Reply> = () => ({ text: "Done." });
let server: Awaited<ReturnType<typeof startServer>>;
let other: Awaited<ReturnType<typeof startModel>>;
const seenElsewhere: Request[] = [];
let weekPct = 10;
const weekResetsAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
let looks = 0;
const plan = (): PlanStatus => ({
  weekPct,
  weekResetsAt,
  sessionPct: 0,
  sessionResetsAt: null,
  readAt: new Date().toISOString(),
});

const bot = (id: string) => server.snap().bots.find((b) => b.id === id)!;
const project = (id: string) => server.snap().projects.find((p) => p.id === id)!;
const idle = (id: string) => bot(id).state === "idle" && !bot(id).currentAction;
const chatIn = async (projectId: string, text = "Do it") => {
  const { id } = server.engine.startChat({ projectId, firstMessage: text });
  await server.until("the chat to finish", () => server.said(id).length === 2 && idle(id));
  return id;
};

/** Reads the plan now, past the wait between looks. */
const lookAtPlan = async () => {
  const now = Date.now;
  const later = now() + ++looks * 3_600_000;
  Date.now = () => later;
  try {
    await server.usage.refresh();
  } finally {
    Date.now = now;
  }
};

before(async () => {
  server = await startServer((request) => answer(request), async () => plan());
  other = await startModel((request) => (seenElsewhere.push(request), { text: `From ${request.model}.` }));
  await server.until("the first look at the plan", () => server.snap().plan);
});
after(async () => {
  other.close();
  await server.close();
});

test("a rise in the plan is shared out over the turns behind it", async () => {
  const [a, b] = ["One", "Two"].map((name) => server.engine.createProject({ name, brief: "" }).id) as [string, string];
  await chatIn(a);
  await chatIn(b);
  weekPct = 14;
  await lookAtPlan();
  assert.equal(project(a).planShareUsedPct, 2);
  assert.equal(project(b).planShareUsedPct, 2);
  weekPct = 15;
  await chatIn(b);
  await lookAtPlan();
  assert.deepEqual([project(a).planShareUsedPct, project(b).planShareUsedPct], [2, 3]);
  assert.equal(server.snap().usage.reduce((sum, row) => sum + row.planSharePct, 0), 5);
});

test("the least important work stops first when the plan runs low, and carries on after the reset", async () => {
  const [low, high] = (["low", "high"] as const).map((priority) => {
    const { id } = server.engine.createProject({ name: priority, brief: "" });
    server.engine.updateProject(id, { priority });
    return id;
  }) as [string, string];
  weekPct = 80;
  await lookAtPlan();
  await chatIn(high);
  const held = server.engine.startChat({ projectId: low, firstMessage: "Later" }).id;
  await server.until("it to wait", () => bot(held).currentAction?.includes("80% of the week is used, the limit for low priority"));
  weekPct = 1;
  await lookAtPlan();
  await server.until("it to run", () => server.said(held).at(-1) === "Done.");
});

test("work moves to the next model when the plan refuses it, with that provider's key and no other", async () => {
  await assert.rejects(server.providers.connect("server", { name: "Work Station", url: "http://127.0.0.1:9", models: "qwen" }), /Could not reach/);
  await server.providers.connect("server", { name: "Work Station", url: other.url, models: "qwen", key: "their-key", inputPrice: "0", outputPrice: "1000000" });
  const { settings } = server.snap().director;
  server.engine.updateDirectorSettings({ models: [...settings.models, { model: "work-station/qwen", effort: "high" }] });
  const { id: projectId } = server.engine.createProject({ name: "Moves", brief: "" });
  answer = () => ({ status: 429, error: "rate_limit_error" });
  const { id } = server.engine.startChat({ projectId, firstMessage: "Carry on elsewhere" });
  await server.until("the other model to answer", () => server.said(id).at(-1) === "From qwen.");
  assert.ok(server.events(id).some((text) => text.startsWith("Running on work-station/qwen for now.")), server.events(id).join("\n"));
  const request = seenElsewhere.at(-1)!;
  assert.equal(request.headers.authorization, "Bearer their-key");
  assert.equal(request.headers["x-api-key"], undefined);
  await server.until("the cost", () => project(projectId).spentMonthUsd > 0);
  assert.equal(project(projectId).spentMonthUsd, 1, "one token out at a dollar a token");
  assert.equal(server.usage.monthUsd(), 1);
});

test("a project stops at its own budget and carries on when it is raised", async () => {
  const { id: projectId } = server.engine.createProject({ name: "Budget", brief: "" });
  server.engine.updateProject(projectId, { budgetMonthlyUsd: 1 });
  const { id } = server.engine.startChat({ projectId, firstMessage: "First", model: "work-station/qwen" });
  await server.until("the first answer", () => server.said(id).length === 2 && idle(id));
  server.engine.sendMessage(id, "Second");
  await server.until("it to wait", () => bot(id).currentAction === "Waiting for a new month: Budget has used its $1");
  assert.equal(server.said(id).length, 3);
  server.engine.updateProject(projectId, { budgetMonthlyUsd: 5 });
  await server.until("the second answer", () => server.said(id).length === 4 && idle(id));
  assert.equal(project(projectId).spentMonthUsd, 2, "the second turn counts only what it added");
});
