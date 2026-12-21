import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { startServer } from "./harness";
import type { Reply, Request } from "./model";

let answer: (request: Request) => Reply | Promise<Reply> = () => ({ text: "Fine." });
let server: Awaited<ReturnType<typeof startServer>>;
before(async () => void (server = await startServer((request) => answer(request))));
after(() => server.close());

const at = (path: string) => join(server.dataDir, "workspaces/personal", path);
const read = (path: string) => readFileSync(at(path), "utf8");
const bot = (id: string) => server.snap().bots.find((entry) => entry.id === id)!;
const changes = (id: string) => server.snap().threads.flatMap((message) => (message.threadId === id && message.kind === "event" && message.changes ? [message] : []));

/** Has a chat run one command. */
async function run(command: string, id?: string): Promise<string> {
  answer = ({ last }) => (last.includes("Go") ? { tool: "bash", input: { command, description: "Works" } } : { text: "Done." });
  if (id) server.engine.sendMessage(id, "Go");
  else ({ id } = server.engine.startChat({ projectId: null, firstMessage: "Go" }));
  const chat = id;
  const turns = server.said(chat).filter((text) => text === "Done.").length;
  await server.until("the turn", () => server.said(chat).filter((text) => text === "Done.").length > turns && bot(chat).state === "idle");
  return chat;
}

test("the files of a turn can be put back, in a repo and out of one", async () => {
  mkdirSync(at("site/src"), { recursive: true });
  execFileSync("git", ["init", "-q", at("site")]);
  writeFileSync(at("site/.gitignore"), "build\n");
  writeFileSync(at("site/src/a.txt"), "one\r\ntwo\r\n");
  writeFileSync(at("site/.gitattributes"), "* text=auto\n");
  writeFileSync(at("site/gone.txt"), "still here\n");
  writeFileSync(at("loose [1].txt"), "loose\n");
  const chat = await run("cd site && printf changed > src/a.txt && rm gone.txt && mkdir -p new/deep build && echo x > new/deep/file.txt && echo y > build/out.js && echo more >> '../loose [1].txt'");
  const [turn] = changes(chat);
  assert.deepEqual(
    turn!.changes!.files.map(({ path, how }) => `${how} ${path}`).sort(),
    ["added site/new/deep/file.txt", "changed loose [1].txt", "changed site/src/a.txt", "deleted site/gone.txt"],
  );
  assert.equal(execFileSync("git", ["-C", at("site"), "status", "--porcelain", "-uno"], { encoding: "utf8" }), "", "the project's own git is left alone");

  server.engine.undoChanges(turn!.id);
  await server.until("the files", () => server.events(chat).includes("Put back 4 files."));
  assert.equal(read("site/src/a.txt"), "one\r\ntwo\r\n");
  assert.equal(read("site/gone.txt"), "still here\n");
  assert.equal(read("loose [1].txt"), "loose\n");
  assert.ok(!existsSync(at("site/new")) && existsSync(at("site/build/out.js")));
  assert.equal(changes(chat)[0]!.changes!.undone, true);

  let told = "";
  answer = ({ last }) => ((told = last), { text: "I see." });
  assert.equal(bot(chat).state, "idle", "it is not woken for this");
  server.engine.sendMessage(chat, "Now what?");
  await server.until("an answer", () => server.said(chat).at(-1) === "I see.");
  assert.match(told, /The owner has undone your changes[\s\S]*site\/src\/a\.txt[\s\S]*Now what\?/);
});

test("a file that has changed again since is left as it is", async () => {
  const chat = await run("echo first > both.txt; echo first > mine.txt");
  writeFileSync(at("both.txt"), "by hand\n");
  server.engine.undoChanges(changes(chat)[0]!.id);
  await server.until("the outcome", () => server.events(chat).some((text) => text.includes("changed again since: both.txt.")));
  assert.equal(read("both.txt"), "by hand\n");
  assert.ok(!existsSync(at("mine.txt")));
});

test("a turn that only looks says nothing about files", async () => {
  const chat = await run("ls; git status; cat both.txt");
  assert.equal(changes(chat).length, 0);
});
