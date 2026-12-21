import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { startServer } from "./harness";
import type { Reply, Request } from "./model";

const TOKEN = "github_pat_very-secret";
let answer: (request: Request) => Reply | Promise<Reply>;
let server: Awaited<ReturnType<typeof startServer>>;
const closing: (() => void)[] = [];

const pending = () => server.snap().cards.filter((card) => card.status === "pending");
const bot = (id: string) => server.snap().bots.find((b) => b.id === id)!;
const newProject = (name: string) => server.engine.createProject({ name, brief: "" }).id;
const bodyOf = async (request: IncomingMessage) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body;
};

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const http = createServer(handler!);
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  closing.push(() => (http.closeAllConnections(), http.close()));
  return `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
}

/** Calls one tool, then says what came back. Later messages are repeated too. */
const useTool = (tool: string, input: unknown) => {
  let called = false;
  answer = (request) => {
    if (called) return { text: `Heard: ${request.last}` };
    called = true;
    return { tool, input };
  };
};

before(async () => {
  server = await startServer((request) => answer(request));
});
after(async () => {
  for (const close of closing) close();
  await server.close();
});

test("an account is saved only if it works, and its token is in no event and no readable file", async () => {
  const { SERVICES } = await import("../src/connections/api");
  const calls: string[] = [];
  SERVICES.github!.base = await listen(async (request, response) => {
    calls.push(`${request.method} ${request.url} ${await bodyOf(request)}`);
    const known = request.headers.authorization === `Bearer ${TOKEN}`;
    response.writeHead(known ? 200 : 401).end(JSON.stringify(known ? { login: "octo" } : { message: "Bad credentials" }));
  });
  await assert.rejects(server.accounts.connect("github", { token: "wrong" }), /did not accept that token/);
  assert.equal(server.snap().connections.length, 0);
  const connection = await server.accounts.connect("github", { token: TOKEN });
  assert.equal(connection.account, "octo");
  assert.ok(!JSON.stringify(server.snap()).includes(TOKEN));
  for (const file of ["agentic-ops.db", "agentic-ops.db-wal"]) {
    const path = join(server.dataDir, file);
    assert.ok(!readFileSync(path).includes(TOKEN), `${file} holds the token in the clear`);
  }

  const projectId = newProject("Site");
  let tools: string[] = [];
  answer = (request) => ((tools = request.tools), { text: "Hi." });
  const chat = server.engine.startChat({ projectId, firstMessage: "Hello" }).id;
  await server.until("the first answer", () => server.said(chat).at(-1) === "Hi." && bot(chat).state === "idle");
  assert.ok(!tools.some((name) => name.endsWith("call_service")), "nothing is granted by default");

  server.engine.setConnectionGranted(connection.id, projectId, true);
  useTool("call_service", { account: "GitHub", method: "GET", path: "/repos/a/b" });
  server.engine.sendMessage(chat, "Look");
  await server.until("the read", () => server.said(chat).at(-1)?.startsWith("Heard:"));
  assert.equal(calls.at(-1), "GET /repos/a/b ");
  assert.equal(pending().length, 0);

  const before = calls.length;
  useTool("call_service", { account: "GitHub", method: "POST", path: "/repos/a/b/issues", body: '{"title":"One"}' });
  server.engine.sendMessage(chat, "File an issue");
  await server.until("the card", () => pending().length === 1 && bot(chat).state === "waiting");
  assert.equal(calls.length, before, "a change waits for the owner");
  server.engine.decideCard(pending()[0]!.id, "approved", { editedPayload: 'POST /repos/a/b/issues\n\n{"title":"Two"}' });
  await server.until("the result", () => server.said(chat).at(-1)?.includes("answered 200"));
  assert.equal(calls.at(-1), 'POST /repos/a/b/issues {"title":"Two"}');

  useTool("call_service", { account: "GitHub", method: "DELETE", path: "/repos/a/b" });
  server.engine.sendMessage(chat, "Delete it");
  await server.until("the card", () => pending().length === 1);
  const card = pending()[0]!;
  assert.equal(card.kind === "approval" && card.action, "delete");
  server.engine.setConnectionGranted(connection.id, projectId, false);
  const count = calls.length;
  server.engine.decideCard(pending()[0]!.id, "approved");
  await server.until("the refusal", () => server.said(chat).at(-1)?.includes("no longer available"));
  assert.equal(calls.length, count, "access taken away counts even after approval");
});

test("a path cannot leave the service, and Slack's writes by GET still need approval", async () => {
  const { addressOf, onlyReads, SERVICES } = await import("../src/connections/api");
  const slack = SERVICES.slack!;
  assert.throws(() => addressOf(slack, "/../oauth"), /outside/);
  assert.throws(() => addressOf(slack, "/%2e%2e/oauth"), /outside/);
  assert.equal(addressOf(slack, "//evil.example/x").host, "slack.com");
  assert.equal(addressOf(slack, "@evil.example/x").host, "slack.com");
  assert.equal(onlyReads(slack, { method: "GET", path: "/conversations.history?channel=C1" }), true);
  assert.equal(onlyReads(slack, { method: "GET", path: "/chat.postMessage?text=hi" }), false);
  assert.equal(onlyReads(slack, { method: "GET", path: "/x.list/../chat.postMessage?a=.list" }), false);
});

test("a private repository goes in and a branch comes out without the token reaching the computer", async () => {
  const { pull, push } = await import("../src/connections/git");
  const folder = mkdtempSync(join(tmpdir(), "agentic-ops-remote-"));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: "pipe" });
  git(folder, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(folder, "clone", "-q", join(folder, "origin.git"), "seed");
  const seed = join(folder, "seed");
  execFileSync("sh", ["-c", "echo one > a.txt"], { cwd: seed });
  git(seed, "add", "a.txt");
  git(seed, "commit", "-qm", "first");
  git(seed, "push", "-q", "origin", "HEAD:main");

  const projectId = newProject("Repo");
  answer = () => ({ text: "Hi." });
  const chat = server.engine.startChat({ projectId, firstMessage: "Hello" });
  const remote = { url: `file://${join(folder, "origin.git")}`, authorization: `Basic ${TOKEN}` };
  const { signal } = new AbortController();
  assert.match(await pull(server.computers, bot(chat.id), remote, "site", signal), /Cloned into site, on main/);
  const copy = join(server.computers.workspaceOf(chat.id)!, "site");
  assert.equal(readFileSync(join(copy, "a.txt"), "utf8"), "one\n");
  assert.ok(!readFileSync(join(copy, ".git/config"), "utf8").includes(TOKEN));

  git(copy, "checkout", "-qb", "ops/change");
  execFileSync("sh", ["-c", "echo two > a.txt"], { cwd: copy });
  git(copy, "commit", "-qam", "second");
  assert.match(await push(server.computers, bot(chat.id), remote, "site", "ops/change", signal), /^[0-9a-f]{7,}$/);
  assert.equal(git(folder, "-C", "origin.git", "show", "ops/change:a.txt"), "two\n");
  assert.equal(git(folder, "-C", "origin.git", "show", "main:a.txt"), "one\n");
  assert.match(await pull(server.computers, bot(chat.id), remote, "site", signal), /Updated origin/);
  await assert.rejects(push(server.computers, bot(chat.id), remote, "site", "nope", signal), /nope|branch/);
});

test("git sends the token to the repository's own address", async () => {
  const { pull } = await import("../src/connections/git");
  const seen: (string | undefined)[] = [];
  const base = await listen((request, response) => (seen.push(request.headers.authorization), response.writeHead(404).end()));
  const chat = server.snap().bots.find((b) => b.kind === "chat")!;
  await assert.rejects(pull(server.computers, chat, { url: `${base}/a/b.git`, authorization: `Basic ${TOKEN}` }, "x", new AbortController().signal), (error: Error) => {
    assert.ok(!error.message.includes(TOKEN));
    return true;
  });
  assert.equal(seen[0], `Basic ${TOKEN}`);
});

test("tools on a connected server run at once if they only read, and ask first if they do not", async () => {
  const ran: string[] = [];
  const url = await listen(async (request, response) => {
    if (request.headers.authorization !== "Bearer mcp-key") return void response.writeHead(401).end();
    const mcp = new McpServer({ name: "test", version: "1.0.0" });
    const add = (name: string, readOnlyHint: boolean) =>
      mcp.registerTool(name, { description: name, inputSchema: { id: z.string() }, annotations: { readOnlyHint } }, ({ id }) => {
        ran.push(`${name} ${id}`);
        return { content: [{ type: "text", text: `${name} did ${id}` }] };
      });
    add("read_entry", true);
    add("publish_entry", false);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await mcp.connect(transport as Parameters<typeof mcp.connect>[0]);
    await transport.handleRequest(request, response);
  });
  await assert.rejects(server.accounts.connect("mcp", { name: "CMS", url: `${url}/mcp` }), /Could not use that server/);
  const connection = await server.accounts.connect("mcp", { name: "CMS", url: `${url}/mcp`, token: "mcp-key" });
  assert.equal(connection.label, "CMS");

  useTool("use_server_tool", { account: "CMS", tool: "read_entry", input: { id: "7" } });
  const chat = server.engine.startChat({ projectId: null, firstMessage: "Read 7" }).id;
  await server.until("the read", () => server.said(chat).at(-1)?.includes("read_entry did 7"));
  useTool("use_server_tool", { account: "CMS", tool: "publish_entry", input: { id: "7" } });
  server.engine.sendMessage(chat, "Publish 7");
  await server.until("the card", () => pending().length === 1);
  assert.deepEqual(ran, ["read_entry 7"]);
  server.engine.decideCard(pending()[0]!.id, "approved", { always: true });
  await server.until("the result", () => server.said(chat).at(-1)?.includes("publish_entry did 7"));
  useTool("use_server_tool", { account: "CMS", tool: "publish_entry", input: { id: "8" } });
  server.engine.sendMessage(chat, "Publish 8");
  await server.until("the rule to let it through", () => ran.includes("publish_entry 8"));
  assert.equal(pending().length, 0);
});

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: "pipe" }).trim();
const hasMailServer = () => {
  try {
    return Boolean(docker("image", "inspect", "-f", "{{.Id}}", "greenmail/standalone:2.1.3"));
  } catch {
    return false;
  }
};

test("an email is found, read, answered and sent only with the owner's words", { skip: hasMailServer() ? false : "needs Docker and greenmail/standalone:2.1.3" }, async () => {
  const container = docker(
    "run", "-d", "--rm", "-p", "127.0.0.1::3025", "-p", "127.0.0.1::3143",
    "-e", "GREENMAIL_OPTS=-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=me:pw@example.com,ann:pw@example.com -Dgreenmail.users.login=email",
    "greenmail/standalone:2.1.3",
  );
  closing.push(() => void docker("rm", "-f", container));
  const port = (inside: number) => docker("port", container, String(inside)).split("\n")[0]!;
  const details = (user: string) => ({ address: `${user}@example.com`, password: "pw", imapHost: port(3143), smtpHost: port(3025) });
  const { checkMail, readMail, searchMail, sendMail } = await import("../src/connections/mail");
  let up = false;
  for (let tries = 0; !up && tries < 60; tries++) {
    up = await checkMail(details("ann")).then(() => true, () => new Promise<false>((resolve) => setTimeout(() => resolve(false), 500)));
  }
  await assert.rejects(server.accounts.connect("imap", { ...details("me"), password: "wrong" }), /did not accept/);
  const mailbox = await server.accounts.connect("imap", details("me"));
  server.engine.updateWorkspace({ notify: { ...server.snap().workspace.notify, accountId: mailbox.id } });
  await sendMail(details("ann"), { to: "me@example.com", subject: "Quote for the oven", text: "Can you do Friday?" });

  let step = 0;
  let id = "";
  answer = (request) => {
    step++;
    if (step === 1) return { tool: "search_mail", input: { account: "me@example.com", text: "oven", unread: true } };
    if (step === 2) return { tool: "read_mail", input: { account: "me@example.com", number: Number(/^\d+/.exec(request.last)?.[0]) } };
    if (step === 3) {
      assert.match(request.last, /Can you do Friday\?/);
      id = /Message id: (\S+)/.exec(request.last)![1]!;
      return { tool: "send_mail", input: { account: "me@example.com", to: "ann@example.com", subject: "Re: Quote for the oven", body: "Yes.", in_reply_to: id, why: "Ann asked about Friday." } };
    }
    return { text: `Heard: ${request.last}` };
  };
  const chat = server.engine.startChat({ projectId: null, firstMessage: "Answer Ann" }).id;
  await server.until("the draft", () => pending().length === 1 && bot(chat).state === "waiting");
  assert.equal(await searchMail(details("ann"), {}), "No email matches.", "nothing is sent before approval");
  let copy = "";
  for (let tries = 0; !copy.includes("Needs you: Email to ann@example.com") && tries < 20; tries++) copy = await searchMail(details("me"), {});
  assert.match(copy, /Needs you: Email to ann@example\.com/, "the owner hears about the card by email");
  server.engine.decideCard(pending()[0]!.id, "approved", { editedPayload: "Friday at ten works." });
  await server.until("it to be sent", () => server.said(chat).at(-1)?.includes("Sent to ann@example.com"));
  const got = await readMail(details("ann"), 1);
  assert.match(got, /Friday at ten works\./);
  assert.match(got, /From: me@example.com/);
});

test("a project's secret goes only to its site, and an echo does not give it away", async () => {
  const projectId = newProject("Keys");
  const secret = { id: "sec_test", service: "api.example.com", label: "CMS key", addedAt: new Date().toISOString() };
  server.vault.put(secret.id, { value: "s3cr3t value" });
  server.ops.emit({ type: "project_upsert", project: { ...server.ops.projectById(projectId)!, secrets: [secret] } });
  const real = globalThis.fetch;
  const asked: { url: string; key: string | null }[] = [];
  globalThis.fetch = (async (input: string | URL | globalThis.Request, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://")) return real(input, init);
    const key = new Headers(init?.headers).get("x-key");
    asked.push({ url, key });
    return new Response(`You sent ${key}`);
  }) as typeof fetch;
  try {
    useTool("call_with_secret", { secret: "cms key", method: "GET", path: "/entries", headers: { "X-Key": "{{secret}}" } });
    const chat = server.engine.startChat({ projectId, firstMessage: "Read the entries" }).id;
    await server.until("the answer", () => server.said(chat).at(-1)?.startsWith("Heard:"));
    assert.deepEqual(asked, [{ url: "https://api.example.com/entries", key: "s3cr3t value" }]);
    assert.equal(server.said(chat).at(-1), "Heard: You sent {{secret}}");
    assert.ok(!JSON.stringify(server.snap()).includes("s3cr3t"));
  } finally {
    globalThis.fetch = real;
  }
  server.engine.removeProjectSecret(projectId, secret.id);
  assert.equal(server.vault.get(secret.id), null);
});

test("calendar events come out in the owner's time zone, repeats included", async () => {
  const { listEvents } = await import("../src/connections/calendar");
  const real = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//t//EN", "BEGIN:VEVENT", "UID:1", "SUMMARY:Standup", "DTSTART:20260105T140000Z", "DTEND:20260105T143000Z", "RRULE:FREQ=WEEKLY", "END:VEVENT", "END:VCALENDAR"].join("\r\n"),
    )) as typeof fetch;
  try {
    const listed = await listEvents({ url: "https://example.com/c.ics" }, new Date("2026-01-12T00:00:00Z"), new Date("2026-01-20T00:00:00Z"), "America/New_York");
    assert.equal(listed.replaceAll("\u202f", " "), "Mon, Jan 12, 9:00 AM to Mon, Jan 12, 9:30 AM: Standup\nMon, Jan 19, 9:00 AM to Mon, Jan 19, 9:30 AM: Standup");
  } finally {
    globalThis.fetch = real;
  }
});
