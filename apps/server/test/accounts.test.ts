import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { AiAccount, PlanStatus } from "@agentic-ops/shared";
import { startServer } from "./harness";
import type { Reply, Request } from "../src/stand-in";

let answer: (request: Request) => Reply = () => ({ text: "Fine." });
let server: Awaited<ReturnType<typeof startServer>>;
const weekPct: Record<string, number> = { claude: 10, claude_b: 40 };
const plan = (id: string): PlanStatus => ({ weekPct: weekPct[id] ?? 0, weekResetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), sessionPct: 0, sessionResetsAt: null, readAt: new Date().toISOString() });
const account = (id: string, email: string): AiAccount => ({ id, kind: "claude", email, plan: "max", signedIn: true, usage: null });
/** Which login a request came with. The test's Claude Code sends the name of its folder as the key. */
const from = (request: Request) => String(request.headers["x-api-key"]).replace("test-", "");

const bot = (id: string) => server.snap().bots.find((entry) => entry.id === id)!;
const idle = (id: string) => bot(id).state === "idle" && !bot(id).currentAction;
const last = (id: string, text: string) => server.until(`"${text}"`, () => server.said(id).at(-1) === text && idle(id));

before(async () => {
  server = await startServer((request) => answer(request), async (id) => plan(id));
  const { prepareHome } = await import("../src/ai-accounts");
  prepareHome("claude", "claude_b");
  server.store.emit({ type: "ai_accounts", accounts: [account("claude", "a@example.com"), account("claude_b", "b@example.com")] });
  await server.usage.refresh(true);
});
after(() => server.close());

test("work waits at a limit, or carries on in the same conversation with the next account once that is allowed", async () => {
  answer = (request) => ({ text: `From ${from(request)}.` });
  const { id } = server.engine.startChat({ projectId: null, firstMessage: "Remember the word plum" });
  await last(id, "From claude.");

  let heard: string[] = [];
  answer = (request) => (from(request) === "claude" ? { status: 429, error: "rate_limit_error" } : ((heard = request.said), { text: `From ${from(request)}.` }));
  server.engine.sendMessage(id, "Go on");
  await server.until("it to wait", () => bot(id).currentAction?.startsWith("Waiting for the limit on the Claude plan of a@example.com to reset"));
  assert.equal(server.said(id).at(-1), "Go on");

  server.engine.updateWorkspace({ switchAccounts: ["claude"] });
  await last(id, "From claude_b.");
  assert.ok(heard.some((text) => text.includes("Remember the word plum")) && !heard.some((text) => text.includes("<earlier>")), "it is the same conversation");
  assert.ok(server.events(id).some((text) => text.startsWith("Running on the Claude plan of b@example.com for now. Waiting for the limit on the Claude plan of a@example.com")), server.events(id).join("\n"));
});

test("the owner can put another account first", async () => {
  answer = (request) => ({ text: `First is ${from(request)}.` });
  server.engine.useAccountFirst("claude_b");
  assert.deepEqual(server.snap().aiAccounts.map((entry) => entry.id), ["claude_b", "claude"]);
  const { id } = server.engine.startChat({ projectId: null, firstMessage: "Hi" });
  await last(id, "First is claude_b.");
  server.engine.useAccountFirst("claude");
});

test("each plan is read, and shares are of all of them together", async () => {
  assert.deepEqual(server.snap().aiAccounts.map((entry) => entry.usage?.weekPct), [10, 40]);
  await server.usage.refresh(true);
  assert.equal(server.snap().plan?.weekPct, 25);
  const { id: projectId } = server.engine.createProject({ name: "One", brief: "" });
  answer = (request) => ({ text: `From ${from(request)}.` });
  server.engine.useAccountFirst("claude_b");
  const { id } = server.engine.startChat({ projectId, firstMessage: "Hi" });
  await last(id, "From claude_b.");
  // Whatever the chats before this used is on the same account, so only this project's part is looked at.
  weekPct.claude_b = 60;
  await server.usage.refresh(true);
  assert.equal(server.snap().plan?.weekPct, 35);
  const share = server.snap().projects.find((entry) => entry.id === projectId)!.planShareUsedPct;
  assert.ok(share > 0 && share <= 10, `${share}% is a part of the 10% that both plans together rose by`);
  // The first account is still at the limit from before, which a restart forgets.
  await server.restart();
  weekPct.claude_b = 97;
  await server.usage.refresh(true);
  server.engine.sendMessage(id, "More");
  await last(id, "From claude.");
  server.engine.updateWorkspace({ switchAccounts: [] });
});

test("a login is taken in once, and one that comes to nothing leaves nothing", async () => {
  const { createAiAccounts, prepareHome } = await import("../src/ai-accounts");
  const logins: Record<string, string | undefined> = { claude: "a@example.com", claude_b: "b@example.com" };
  const program = {
    read: async (id: string) => ({ signedIn: Boolean(logins[id]), email: logins[id] ?? null, plan: "max", identity: logins[id] ?? null }),
    signOut: async (id: string) => void delete logins[id],
  };
  const accounts = createAiAccounts(server.ops, "claude", program);
  const folder = (id: string) => join(server.dataDir, "claude-accounts", id);
  const ids = () => server.snap().aiAccounts.map((entry) => entry.id).sort();

  const again = accounts.place(undefined)!;
  assert.match(again, /^claude_[0-9a-f]{12}$/);
  prepareHome("claude", again);
  logins[again] = "b@example.com";
  assert.match((await accounts.adopt(again))!, /b@example\.com is connected already/);
  assert.equal(existsSync(folder(again)), false);
  assert.deepEqual(ids(), ["claude", "claude_b"]);

  const third = accounts.place(undefined)!;
  prepareHome("claude", third);
  logins[third] = "c@example.com";
  assert.equal(await accounts.adopt(third), null);
  assert.equal(ids().length, 3);
  const kept = join(server.dataDir, "claude/projects/kept");
  mkdirSync(kept, { recursive: true });
  writeFileSync(join(kept, "x.jsonl"), "");
  await accounts.remove(third);
  assert.equal(existsSync(folder(third)), false);
  assert.ok(existsSync(join(kept, "x.jsonl")), "the conversations they share stay");

  delete logins.claude_b;
  await accounts.look();
  assert.equal(server.snap().aiAccounts.find((entry) => entry.id === "claude_b")?.signedIn, false);
  assert.equal(accounts.place("claude_b"), "claude_b");
  assert.equal(accounts.place("claude_nobody"), null);
});
