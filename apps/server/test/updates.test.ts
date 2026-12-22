import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { startServer } from "./harness";

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  server = await startServer(() => ({ text: "Hi" }));
});
after(() => server.close());

const REPO = join(import.meta.dirname, "../../..");
const readJson = (path: string) => JSON.parse(readFileSync(join(REPO, path), "utf8")) as { version: string; repository: string };

test("the server and the desktop app are released as one version from one place", () => {
  const [root, desktop] = [readJson("package.json"), readJson("apps/desktop/package.json")];
  assert.match(root.version, /^\d+\.\d+\.\d+$/);
  assert.match(root.repository, /^github:[\w.-]+\/[\w.-]+$/);
  assert.equal(desktop.version, root.version);
  assert.equal(desktop.repository, root.repository);
});

test("only a published release with a version it can read counts", async () => {
  const { latestRelease } = await import("../src/updates");
  let answer: [number, unknown] = [200, { tag_name: "v1.2.3" }];
  const http = createServer((request, response) => {
    assert.equal(request.url, "/repos/a/b/releases/latest");
    response.writeHead(answer[0]).end(JSON.stringify(answer[1]));
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const ask = () => latestRelease("a/b", `http://127.0.0.1:${(http.address() as AddressInfo).port}`);
  assert.deepEqual(await ask(), { version: "1.2.3", link: "https://github.com/a/b/releases/tag/v1.2.3" });
  answer = [404, {}];
  assert.equal(await ask(), null);
  answer = [200, { tag_name: "v1.2.3; reboot" }];
  await assert.rejects(ask(), /no version/);
  answer = [403, {}];
  await assert.rejects(ask(), /in an hour/);
  http.close();
});

test("a new version is offered, and installs by itself only if the owner wants that and nothing is going on", async () => {
  const { createUpdates } = await import("../src/updates");
  const dataDir = mkdtempSync(join(tmpdir(), "agentic-ops-updates-"));
  const stateDir = mkdtempSync(join(tmpdir(), "agentic-ops-update-state-"));
  const request = join(dataDir, "update-request");
  let version = "0.9.0";
  const make = (options = {}) => createUpdates(server.ops, { current: "0.9.0", dataDir, stateDir, find: async () => ({ version, link: "https://example.com" }), ...options });
  const says = (...lines: string[]) => writeFileSync(join(stateDir, "state"), lines.join("\n"));

  const updates = make();
  assert.equal((await updates.check()).newer, null);
  assert.throws(() => updates.install(), /no newer/);
  version = "0.8.9";
  assert.equal((await updates.check()).newer, null, "never back to an older one");
  version = "0.10.0";
  assert.equal((await updates.check()).newer?.version, "0.10.0");
  assert.equal(updates.status().auto, false);
  updates.look();
  assert.ok(!existsSync(request), "off unless the owner turns it on");

  server.engine.updateWorkspace({ autoUpdate: true });
  const chat = server.engine.startChat({ projectId: null, firstMessage: "Hello" });
  await server.until("the reply", () => server.said(chat.id).includes("Hi"));
  await server.until("quiet", () => server.snap().bots.every(({ state }) => state !== "working" && state !== "thinking"));
  const set = (state: "working" | "idle") => server.ops.emit({ type: "bot_upsert", bot: { ...server.snap().bots.find(({ id }) => id === chat.id)!, state } });
  set("working");
  updates.look();
  assert.ok(!existsSync(request), "a bot is working");
  set("idle");
  updates.look();
  assert.ok(existsSync(request));
  assert.equal(updates.status().state, "installing");

  // The installer takes the request, and fails.
  rmSync(request);
  says("installing", "0.10.0");
  assert.equal(updates.status().state, "installing");
  assert.equal(updates.status().progress, undefined);
  writeFileSync(join(stateDir, "step"), "3\t5\tBuilding the sandbox image\n");
  assert.deepEqual(updates.status().progress, { label: "Building the sandbox image", done: 2, total: 5 });
  assert.ok(Math.abs(Date.parse(updates.status().startedAt!) - Date.now()) < 5000);
  const past = new Date(Date.now() - 60_000);
  utimesSync(join(stateDir, "step"), past, past);
  assert.equal(updates.status().progress, undefined, "the step of an earlier update");
  says("installing", "0.10.0", "v0.10.0 did not work, so v0.9.0 is being put back.");
  assert.match(updates.status().problem!, /being put back/);
  says("failed", "0.10.0", "It did not start.");
  assert.deepEqual([updates.status().state, updates.status().problem], ["failed", "It did not start."]);
  updates.look();
  assert.ok(!existsSync(request), "the same version is not tried again and again");
  version = "0.10.1";
  assert.equal((await updates.check()).state, "idle");
  updates.look();
  assert.ok(existsSync(request), "the next one is");
  const old = new Date(Date.now() - 10 * 60_000);
  utimesSync(request, old, old);
  assert.match(updates.status().problem!, /did not start/);
  updates.close();

  rmSync(request);
  make({ current: "0.10.1" }).close();
  assert.ok(server.snap().activity.some(({ text }) => text === "Updated from 0.9.0 to 0.10.1"));
  const byHand = make({ stateDir: null });
  version = "0.11.0";
  assert.equal((await byHand.check()).canInstall, false);
  assert.throws(() => byHand.install(), /not set up by the installer/);
  byHand.look();
  assert.ok(!existsSync(request));
  byHand.close();
});
