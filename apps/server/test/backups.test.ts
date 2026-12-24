import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import Database from "better-sqlite3";
import type { Snapshot } from "@agentic-ops/shared";
import { startServer } from "./harness";

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  server = await startServer(() => ({ text: "The oven is ordered." }));
});
after(() => server.close());

const restore = (file: string, folder: string, key: string) =>
  new Promise<{ code: number; said: string }>((resolve) =>
    execFile(process.execPath, ["--import", "tsx", "src/restore.ts", file, folder], { env: { ...process.env, RECOVERY_KEY: key } }, (error, stdout, stderr) =>
      resolve({ code: error ? 1 : 0, said: stdout + stderr }),
    ),
  );

test("a backup comes back whole, opens only with its key and gives nothing away", async () => {
  const project = server.engine.createProject({ name: "Bakery", brief: "" });
  const chat = server.engine.startChat({ projectId: project.id, firstMessage: "Order the oven" });
  await server.until("the answer", () => server.said(chat.id).length === 2);
  const workspace = server.computers.workspaceOf(chat.id)!;
  mkdirSync(join(workspace, "site/node_modules/pkg"), { recursive: true });
  writeFileSync(join(workspace, "site/run.sh"), "echo hello\n");
  chmodSync(join(workspace, "site/run.sh"), 0o755);
  writeFileSync(join(workspace, "site/node_modules/pkg/big.js"), "x");
  mkdirSync(join(server.dataDir, "claude"), { recursive: true });
  writeFileSync(join(server.dataDir, "claude/.credentials.json"), "the claude login");
  server.vault.put("cn_mail", { password: "app-password" });

  // A sibling whose name starts like the data folder is still outside it.
  const place = `${server.dataDir}-place`;
  await assert.rejects(server.backups.set({ folder: join(server.dataDir, "backups") }), /outside the data folder/);
  assert.equal(server.backups.status().target, null);
  const key = await server.backups.set({ folder: place });
  assert.match(key, /^AGE-SECRET-KEY-1/);
  const [name] = readdirSync(place);
  const file = join(place, name!);
  assert.equal(server.backups.status().lastSize, readFileSync(file).length);
  assert.ok(!JSON.stringify([server.snap(), server.vault.get("backup")]).includes(key), "the server does not keep the key");

  const wrong = await restore(file, join(place, "wrong"), await server.backups.set({ folder: mkdtempSync(join(tmpdir(), "agentic-ops-place-")) }));
  assert.equal(wrong.code, 1);
  assert.match(wrong.said, /does not open this backup/);

  const back = join(place, "back");
  const done = await restore(file, back, key);
  assert.equal(done.code, 0, done.said);
  assert.equal(execFileSync(join(back, "workspaces", project.id, "site/run.sh"), { encoding: "utf8", shell: "/bin/sh" }), "hello\n");
  assert.ok(!existsSync(join(back, "workspaces", project.id, "site/node_modules")));
  assert.ok(!existsSync(join(back, "claude/.credentials.json")), "the Claude login is left out");
  assert.ok(existsSync(join(back, "claude/projects")), "conversations are kept, so chats remember");

  const { openStore } = await import("../src/store");
  const { openVault } = await import("../src/vault");
  const db = new Database(join(back, "agentic-ops.db"));
  const snapshot: Snapshot = openStore(db, server.snap).snapshot();
  assert.ok(snapshot.threads.some((message) => message.kind === "text" && message.text === "The oven is ordered."));
  assert.equal(openVault(db, back).get("cn_mail")?.password, "app-password");
  db.close();
  assert.match((await restore(file, back, key)).said, /not empty/);
});

test("the daily brief says what is done, moving and waiting, once a day", async () => {
  const { createNotices } = await import("../src/notices");
  const notices = createNotices(server.store, server.ops, server.db, server.accounts);
  const { id: projectId } = server.engine.createProject({ name: "Garden", brief: "" });
  const add = (title: string, status: "done" | "working") => server.ops.addWorkItem({ title, projectId, assigneeId: null, addedBy: "owner", status });
  add("Plant the hedge", "done");
  add("Build the shed", "working");
  const { timeZone } = server.snap().workspace.profile;
  const at = (days: number, time: string) => {
    const day = new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone });
    const guess = new Date(`${day}T${time}:00Z`);
    const shown = guess.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
    const gap = (Number(shown.slice(0, 2)) * 60 + Number(shown.slice(3)) - Number(time.slice(0, 2)) * 60 - Number(time.slice(3)) + 1440) % 1440;
    return new Date(guess.getTime() + (1440 - gap) * 60_000 * (gap ? 1 : 0));
  };
  const briefs = () => server.said("b_director").filter((text) => text.startsWith("Your brief for"));
  // The running server may have marked today already, depending on the time of day.
  server.db.prepare("DELETE FROM settings WHERE key = 'brief_day'").run();
  notices.briefWhenDue(at(-1, "08:00"));
  assert.equal(briefs().length, 0, "nothing on the first day");
  notices.briefWhenDue(at(1, "07:00"));
  assert.equal(briefs().length, 0, "not before its time");
  notices.briefWhenDue(at(0, "08:00"));
  notices.briefWhenDue(at(0, "09:00"));
  assert.equal(briefs().length, 1);
  assert.match(briefs()[0]!, /\*\*Garden\*\*\n- Done: Plant the hedge\n- Moving: Build the shed/);
  notices.close();
});
