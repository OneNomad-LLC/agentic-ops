import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const PUBLIC = "https://ops.example.com";
const HERE = "http://127.0.0.1:18791";
const dataDir = mkdtempSync(join(tmpdir(), "agentic-ops-setup-"));
let server: ChildProcess;

const post = (path: string, body: object, cookie = "", origin = PUBLIC) =>
  fetch(HERE + path, { method: "POST", headers: { "content-type": "application/json", origin, cookie, "x-forwarded-for": "203.0.113.9" }, body: JSON.stringify(body) });
const setup = async (cookie = "") => (await (await fetch(`${HERE}/api/setup`, { headers: { cookie } })).json()) as { needsOwner: boolean; locked: boolean };
const owner = { name: "Ann", email: "ann@example.com", password: "a-long-test-password" };

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { env: { ...process.env, DATA_DIR: dataDir, PORT: "18791", PUBLIC_URL: PUBLIC, NODE_ENV: "production" }, stdio: "ignore" });
  for (let tries = 0; tries < 100; tries++) {
    if (await fetch(`${HERE}/api/health`).then((reply) => reply.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The server did not start.");
});
after(() => server.kill());

test("a public server can only be claimed through its setup link, once", async () => {
  assert.deepEqual([(await setup()).needsOwner, (await setup()).locked], [true, true]);
  assert.equal((await post("/api/auth/sign-up/email", owner)).ok, false);
  assert.equal((await post("/api/auth/sign-up/email", owner, "first-owner=guess")).ok, false);
  assert.equal((await post("/api/setup", { code: "guess" })).status, 403);

  const code = readFileSync(join(dataDir, "setup-code"), "utf8");
  assert.equal((await post("/api/setup", { code }, "", "https://evil.example")).status, 403);
  const opened = await post("/api/setup", { code });
  const given = opened.headers.get("set-cookie") ?? "";
  assert.match(given, /HttpOnly/);
  assert.match(given, /Secure/);
  const cookie = given.split(";")[0]!;
  assert.equal((await setup(cookie)).locked, false);

  const created = await post("/api/auth/sign-up/email", owner, cookie);
  assert.equal(created.status, 200, await created.clone().text());
  assert.equal(existsSync(join(dataDir, "setup-code")), false);
  assert.deepEqual([(await setup()).needsOwner, (await setup()).locked], [false, false]);
  assert.equal((await post("/api/auth/sign-up/email", { ...owner, email: "bob@example.com" }, cookie)).ok, false);
});

test("password guesses are slowed down", async () => {
  const codes: number[] = [];
  for (let tries = 0; tries < 6; tries++) codes.push((await post("/api/auth/sign-in/email", { email: owner.email, password: "wrong-password-here" })).status);
  assert.ok(codes.includes(429), codes.join(" "));
});
