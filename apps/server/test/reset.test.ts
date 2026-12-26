import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const PUBLIC = "https://ops.example.com";
const HERE = "http://127.0.0.1:18793";
const dataDir = mkdtempSync(join(tmpdir(), "agentic-ops-reset-"));
let server: ChildProcess;
after(() => server?.kill());

async function start() {
  server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { env: { ...process.env, DATA_DIR: dataDir, PORT: "18793", PUBLIC_URL: PUBLIC, NODE_ENV: "production" }, stdio: "ignore" });
  for (let tries = 0; tries < 150; tries++) {
    if (await fetch(`${HERE}/api/health`).then((reply) => reply.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The server did not start.");
}
const post = (path: string, body: object, cookie = "", origin = PUBLIC) =>
  fetch(HERE + path, { method: "POST", headers: { "content-type": "application/json", origin, cookie, "x-forwarded-for": "203.0.113.9" }, body: JSON.stringify(body) });
const cookies = (reply: Response) => reply.headers.getSetCookie().map((entry) => entry.split(";")[0]).join("; ");
const setup = async (cookie = "") => (await (await fetch(`${HERE}/api/setup`, { headers: { cookie } })).json()) as { needsOwner: boolean; locked: boolean };
const signedIn = async (cookie: string) => (await fetch(`${HERE}/api/updates`, { headers: { cookie } })).ok;

test("a master reset leaves an empty app that only the one who reset it can claim", async () => {
  await start();
  const code = readFileSync(join(dataDir, "setup-code"), "utf8");
  const owner = { name: "Ann", email: "ann@example.com", password: "a-long-test-password" };
  const session = cookies(await post("/api/auth/sign-up/email", owner, cookies(await post("/api/setup", { code }))));
  assert.ok(await signedIn(session));
  const secret = readFileSync(join(dataDir, "auth-secret"), "utf8");
  // Such as Go's module cache.
  const locked = join(dataDir, "workspaces/p_1/locked");
  mkdirSync(locked, { recursive: true });
  writeFileSync(join(locked, "file"), "x");
  chmodSync(locked, 0o555);
  mkdirSync(join(dataDir, "claude"), { recursive: true });
  writeFileSync(join(dataDir, "claude/login"), "x");

  const upload = (cookie: string) => fetch(`${HERE}/api/uploads?name=${encodeURIComponent("../ü plan.bin")}`, { method: "POST", headers: { origin: PUBLIC, cookie }, body: Buffer.alloc(3_000_000, 1) });
  assert.equal((await upload("")).status, 401);
  const sent = (await (await upload(session)).json()) as { id: string; name: string; sizeBytes: number };
  assert.deepEqual([sent.name, sent.sizeBytes], ["ü plan.bin", 3_000_000]);
  assert.ok(existsSync(join(dataDir, "uploads", sent.id, sent.name)));

  assert.equal((await post("/api/reset", { confirm: "RESET" })).status, 401);
  assert.equal((await post("/api/reset", { confirm: "RESET" }, session, "https://evil.example")).status, 403);
  assert.equal((await post("/api/reset", { confirm: "yes" }, session)).status, 422);
  assert.equal(existsSync(join(dataDir, "reset-request")), false);

  const ended = new Promise((resolve) => server.once("exit", resolve));
  const reply = await post("/api/reset", { confirm: "RESET" }, session);
  assert.equal(reply.status, 200, await reply.clone().text());
  assert.deepEqual(await reply.json(), { restarts: false });
  const mine = cookies(reply);
  assert.equal(await ended, 0);
  await start();

  assert.ok(!existsSync(locked) && !existsSync(join(dataDir, "claude/login")), readdirSync(dataDir).join(" "));
  assert.equal(existsSync(join(dataDir, "reset-request")), false);
  assert.notEqual(readFileSync(join(dataDir, "auth-secret"), "utf8"), secret);
  assert.equal(await signedIn(session), false);
  assert.deepEqual([(await setup()).needsOwner, (await setup()).locked, (await setup(mine)).locked], [true, true, false]);
  assert.equal((await post("/api/auth/sign-up/email", owner)).ok, false);
  const again = await post("/api/auth/sign-up/email", { ...owner, email: "new@example.com" }, mine);
  assert.equal(again.status, 200, await again.clone().text());
  assert.ok(await signedIn(cookies(again)));

  // A start after that is an ordinary one.
  const stopped = new Promise((resolve) => server.once("exit", resolve));
  server.kill();
  await stopped;
  await start();
  assert.ok(await signedIn(cookies(again)));
});
