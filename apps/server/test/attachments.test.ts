import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AttachedFile, Upload } from "@agentic-ops/shared";
import type { Reply, Request } from "../src/stand-in";
import { startServer } from "./harness";

const DIRECTOR = "b_director";
const MODEL = "claude-sonnet-5-6";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

let answer: (request: Request) => Reply = () => ({ text: "Got it." });
const server = await startServer((request) => answer(request));
after(() => server.close());

let count = 0;
/** As the upload route leaves it. */
function uploaded(name: string, body: string | Buffer): Upload {
  const id = `f_test${(count += 1)}`;
  mkdirSync(join(server.dataDir, "uploads", id), { recursive: true });
  writeFileSync(join(server.dataDir, "uploads", id, name), body);
  return { id, name, sizeBytes: Buffer.byteLength(body) };
}
const filesOf = (id: string): AttachedFile[] => server.snap().threads.flatMap((message) => (message.threadId === id && message.kind === "text" ? (message.files ?? []) : []));
const idle = (id: string, said: string) => server.until(`${id} to answer`, () => server.said(id).at(-1) === said && server.snap().bots.find((bot) => bot.id === id)?.state === "idle");
const folderOf = (key: string) => join(server.dataDir, "workspaces", key);

test("files of any type go with the first message and are on the computer when the bot starts", async () => {
  const prompts: string[] = [];
  answer = ({ last }) => (prompts.push(last), { text: "Got it." });
  const files = [uploaded("image.png", PNG), uploaded("image.png", "second"), uploaded("Q3 plan.xyz", "a\0b")];
  const { id } = server.engine.startChat({ projectId: null, firstMessage: "", model: MODEL, files });
  await idle(id, "Got it.");
  const got = filesOf(id);
  assert.deepEqual(got.map(({ name, sizeBytes }) => [name, sizeBytes]), [["image.png", PNG.length], ["image-2.png", 6], ["Q3 plan.xyz", 3]]);
  for (const { path } of got) assert.ok(prompts[0]!.includes(path!), prompts[0]);
  assert.deepEqual(readFileSync(join(folderOf("personal"), got[0]!.path!)), PNG);
  assert.equal(readFileSync(join(folderOf("personal"), got[2]!.path!), "utf8"), "a\0b");
  assert.equal(readFileSync(join(folderOf("personal"), "uploads/.gitignore"), "utf8"), "*\n");
  assert.equal(server.snap().bots.find((bot) => bot.id === id)?.name, "Image png");
  assert.deepEqual(readdirSync(join(server.dataDir, "uploads")), [], "nothing is left waiting");
  assert.ok(existsSync(join(server.dataDir, "shown", id, got[0]!.id, "image.png")), "the owner's copy stays with the conversation");
});

test("a file sent to a paused bot reaches it once it runs", async () => {
  const { id } = server.engine.createAgent({ name: "Ann", title: "Reader", instructions: "", model: MODEL });
  server.engine.updateBot(id, { paused: true });
  server.engine.sendMessage(id, "Read this", false, [uploaded("notes.txt", "hello")]);
  const [file] = filesOf(id);
  assert.equal(existsSync(join(folderOf(id), file!.path!)), false);
  server.engine.updateBot(id, { paused: false });
  await idle(id, "Got it.");
  assert.equal(readFileSync(join(folderOf(id), file!.path!), "utf8"), "hello");
});

test("a file that is gone is left out, and the owner is told", async () => {
  const { id } = server.engine.startChat({ projectId: null, firstMessage: "Look", model: MODEL, files: [{ id: "../../vault-key", name: "x", sizeBytes: 1 }] });
  await idle(id, "Got it.");
  assert.deepEqual(filesOf(id), []);
  assert.ok(server.events(id).some((text) => text.includes("did not arrive")));
});

test("the Director reads what is attached and passes it on to a project's lead", async () => {
  const results: string[] = [];
  let file = "";
  answer = ({ system, said, last }) => {
    if (!system.includes("the one bot over all")) return { text: "On it." };
    results.push(last);
    if (said.length === 1) return { tool: "read_attachment", input: { file } };
    if (said.length === 3) return { tool: "create_project", input: { name: "Menu", brief: "A menu.", first_message: "Build it from the list", files: [file] } };
    return { text: "Passed on." };
  };
  const upload = uploaded("list.csv", "dish,price\nsoup,4\n");
  // The id is made when the message is sent, and the turn starts after that.
  server.engine.sendMessage(DIRECTOR, "Make a menu", false, [upload]);
  file = filesOf(DIRECTOR)[0]!.id;
  await idle(DIRECTOR, "Passed on.");
  assert.ok(results[0]!.includes(`list.csv (18 B, id ${file})`), results[0]);
  assert.ok(results[1]!.includes("2: soup,4"), results[1]);
  const project = server.snap().projects.find(({ name }) => name === "Menu")!;
  await idle(project.leadId!, "On it.");
  const [passed] = filesOf(project.leadId!);
  assert.equal(readFileSync(join(folderOf(project.id), passed!.path!), "utf8"), "dish,price\nsoup,4\n");
});

test("a picture is told by what is in it, and what cannot be read says how to go on", async () => {
  const { readAny } = await import("../src/bots/tools/reader");
  const ok = (stdout: string | Buffer) => ({ code: 0, stdout: Buffer.from(stdout), stderr: "" });
  const source = (path: string, bytes: string | Buffer) => ({ path, run: async () => ok(bytes), start: async () => Buffer.from(bytes) });
  assert.deepEqual(await readAny(source("photo.jpg", PNG), {}), [{ type: "image", data: PNG.toString("base64"), mimeType: "image/png" }]);
  await assert.rejects(readAny(source("photo.png", "<html>"), {}), /could not be opened/);
  await assert.rejects(readAny(source("clip.mp4", "\0\0\0"), {}), /ffmpeg/);
  assert.equal(await readAny(source("excel.csv", Buffer.from("\ufeffcafé\n", "utf16le")), {}), "1: café");
  assert.match((await readAny(source("scan.pdf", "\f\f"), {})) as string, /2 pages and no text/);
  assert.match((await readAny(source("a.pdf", "One\fTwo\f"), {})) as string, /page 2 of 2/);
  await assert.rejects(readAny(source("a.pdf", ""), { pages: "1-9" }), /up to 5/);
});
