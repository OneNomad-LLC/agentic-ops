import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { createServer as createSocketServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { startServer } from "./harness";
import type { Reply, Request } from "../src/stand-in";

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

test("an agent asks for an account it was not given, and fills an empty repository with it", async () => {
  const { GITHUB } = await import("../src/connections/clients");
  const { SERVICES } = await import("../src/connections/api");
  const folder = mkdtempSync(join(tmpdir(), "agentic-ops-empty-"));
  mkdirSync(join(folder, "octo"));
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(folder, "octo/new.git")]);
  const [web, base] = [GITHUB.web, SERVICES.github!.base];
  GITHUB.web = `file://${folder}`;
  SERVICES.github!.base = await listen((request, response) => {
    response.end(JSON.stringify(request.url === "/user" ? { login: "asked-for" } : request.url!.includes("/branches") ? [] : { default_branch: "main" }));
  });
  const connection = await server.accounts.connect("github", { token: "t" });
  const { id: agent } = server.engine.createAgent({ name: "Pusher", title: "Engineer", instructions: "" });
  let tools: string[] = [];
  answer = (request) => {
    tools = request.tools;
    if (request.last === "Ask") return { tool: "request_account", input: { account: "GitHub (asked-for)", why: "To push the code." } };
    if (request.last === "Commit") return { tool: "bash", input: { command: "git init -q -b main new && cd new && echo hi > a && git add a && git -c user.name=T -c user.email=t@example.com commit -qm one && echo committed", description: "Commit" } };
    if (request.last === "Push") return { tool: "open_pull_request", input: { account: "asked-for", repo: "octo/new", path: "new", branch: "main", title: "First", body: "All of it." } };
    return { text: request.last };
  };
  const has = (name: string) => tools.some((entry) => entry.endsWith(name));
  const said = (text: string) => server.until(text, () => server.said(agent).at(-1)?.includes(text));
  server.engine.sendMessage(agent, "Ask");
  await server.until("the card", () => pending().length === 1 && bot(agent).state === "waiting");
  assert.equal(pending()[0]?.title, "Let Pusher use GitHub (asked-for)");
  assert.ok(!has("open_pull_request"));
  server.engine.decideCard(pending()[0]!.id, "approved", { always: true });
  await said("You have tools for GitHub (asked-for) now");
  assert.ok(has("open_pull_request"));
  assert.deepEqual(server.snap().connections.find(({ id }) => id === connection.id)?.grantedTo, [agent]);
  assert.ok(!server.snap().rules.some((rule) => rule.action === "access"), "taking it back has to last");
  server.engine.sendMessage(agent, "Commit");
  await said("committed");
  server.engine.sendMessage(agent, "Push");
  await said("The repository was empty");
  assert.match(execFileSync("git", ["-C", join(folder, "octo/new.git"), "log", "--format=%s", "main"], { encoding: "utf8" }), /^one/);
  server.accounts.remove(connection.id);
  [GITHUB.web, SERVICES.github!.base] = [web, base];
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

  const { canEmailReset, emailReset, resetLink, startResetMail } = await import("../src/password-reset");
  startResetMail(server.ops, server.accounts);
  assert.ok(canEmailReset());
  emailReset("me@example.com", "the-token");
  const { ImapFlow } = await import("imapflow");
  const [host, imapPort] = port(3143).split(":");
  const client = new ImapFlow({ host: host!, port: Number(imapPort), secure: false, auth: { user: "me@example.com", pass: "pw" }, logger: false });
  await client.connect();
  let uid = 0;
  for (let tries = 0; !uid && tries < 40; tries++) {
    await client.mailboxOpen("INBOX");
    [uid = 0] = (await client.search({ subject: "Reset your" }, { uid: true })) || [];
    if (!uid) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const reset = await client.fetchOne(String(uid), { source: true }, { uid: true });
  const { simpleParser } = await import("mailparser");
  assert.ok(reset && (await simpleParser(reset.source!)).text?.includes(resetLink("the-token")), "the owner gets the link");
  emailReset("me@example.com", "another");
  await new Promise((resolve) => setTimeout(resolve, 500));
  await client.mailboxOpen("INBOX");
  assert.equal(((await client.search({ subject: "Reset your" }, { uid: true })) || []).length, 1, "asking again at once sends nothing more");
  await client.logout();
  assert.equal(await searchMail(details("me"), { text: "Reset your" }), "No email matches.", "bots do not see it");
  assert.ok(!(await searchMail(details("me"), {})).includes("Reset your"));
  assert.equal(await readMail(details("me"), uid), "There is no email with that number.");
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

test("Drive signs in with the owner's key, saves files to the computer and asks before changing one", async () => {
  const { SERVICES } = await import("../src/connections/api");
  const { GOOGLE } = await import("../src/connections/google");
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const picture = Buffer.from([0, 255, 1, 254]);
  const calls: string[] = [];
  const url = await listen(async (request, response) => {
    const body = await bodyOf(request);
    if (request.url === "/token") {
      const [head = "", claims = "", signature = ""] = new URLSearchParams(body).get("assertion")!.split(".");
      const real = createVerify("RSA-SHA256").update(`${head}.${claims}`).verify(publicKey, signature, "base64url");
      const { iss, aud } = JSON.parse(Buffer.from(claims, "base64url").toString());
      return void response.writeHead(real && iss === "bot@proj.iam" && aud === GOOGLE.token ? 200 : 400).end(JSON.stringify({ access_token: "short-lived", expires_in: 3600 }));
    }
    if (request.headers.authorization !== "Bearer short-lived") return void response.writeHead(401).end("{}");
    calls.push(`${request.method} ${request.url}`);
    response.end(request.url!.includes("alt=media") ? picture : JSON.stringify({ user: { emailAddress: "bot@proj.iam" } }));
  });
  GOOGLE.token = `${url}/token`;
  Object.assign(SERVICES.drive!, { base: url, parts: { "/v4/spreadsheets": `${url}/sheets` } });
  await assert.rejects(server.accounts.connect("drive", { key: "{}" }), /not a service account key/);
  const connection = await server.accounts.connect("drive", { key: JSON.stringify({ client_email: "bot@proj.iam", private_key: privateKey }) });
  assert.equal(connection.account, "bot@proj.iam");

  const projectId = newProject("Files");
  server.engine.setConnectionGranted(connection.id, projectId, true);
  useTool("call_service", { account: "Google Drive", method: "GET", path: "/drive/v3/files/one?alt=media", save_as: "in/logo.png" });
  const chat = server.engine.startChat({ projectId, firstMessage: "Get the logo" }).id;
  await server.until("the file", () => server.said(chat).at(-1)?.includes("Saved 4 bytes"));
  const { stdout } = await server.computers.run(chat, ["head", "-c", "99", "/workspace/in/logo.png"]);
  assert.deepEqual(stdout, picture);

  useTool("call_service", { account: "Google Drive", method: "PUT", path: "/v4/spreadsheets/s1/values/A1?valueInputOption=USER_ENTERED", body: '{"values":[[1]]}' });
  server.engine.sendMessage(chat, "Fill it in");
  await server.until("the card", () => pending().length === 1);
  server.engine.decideCard(pending()[0]!.id, "approved");
  await server.until("the result", () => server.said(chat).at(-1)?.includes("answered 200"));
  assert.equal(calls.at(-1), "PUT /sheets/v4/spreadsheets/s1/values/A1?valueInputOption=USER_ENTERED");
});

test("bank data is claimed once, filtered, and not asked for more than the bridge allows", async (t) => {
  const { transactions } = await import("../src/connections/bank");
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  const now = Math.floor(Date.now() / 1000);
  let claimed = false;
  let asked = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.host !== "bank.test") return real(input, init);
    if (url.pathname === "/claim/one") return claimed ? new Response("", { status: 403 }) : ((claimed = true), new Response("https://user:pass%21@bank.test/sfin"));
    assert.equal(new Headers(init?.headers).get("authorization"), `Basic ${Buffer.from("user:pass!").toString("base64")}`);
    asked++;
    const item = (days: number, amount: string, description: string) => ({ posted: now - days * 86_400, amount, description });
    return Response.json({
      errlist: [{ msg: "One bank <b>needs</b> you" }],
      connections: [{ conn_id: "c", name: "My Bank" }],
      accounts: [{ id: "1", name: "Checking", conn_id: "c", currency: "USD", balance: "10.00", "balance-date": now, transactions: [item(1, "-5.00", "Coffee"), item(20, "-7.00", "Coffee"), item(2, "-9.00", "Tea")] }],
    });
  };
  const token = Buffer.from("https://bank.test/claim/one").toString("base64");
  const connection = await server.accounts.connect("bank", { token });
  assert.equal(connection.account, "My Bank");
  await assert.rejects(server.accounts.connect("bank", { token }), /already used/);

  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const fields = { url: "https://user:pass%21@bank.test/sfin" };
  const found = await transactions(fields, { from: day(5), days: 6, text: "coffee" });
  assert.match(found, /-5\.00/);
  assert.doesNotMatch(found, /-7\.00|-9\.00|<b>/);
  assert.match(found, /SimpleFIN says: One bank/);
  await transactions(fields, { from: day(30), days: 31 });
  assert.equal(asked, 2, "recent questions share one answer");
  await assert.rejects(async () => {
    for (let ago = 100; ago < 130; ago++) await transactions(fields, { from: day(ago), days: 1 });
  }, /too often today/);
  assert.ok(asked <= 20);
});

/** Begins a sign-in that needs no setup first. */
async function signIn(...given: Parameters<typeof server.accounts.signIn>) {
  const begun = await server.accounts.signIn(...given);
  assert.ok("link" in begun);
  return begun;
}

/** A tool server whose owner has to sign in, with everything a login needs in one place. */
async function signInServer() {
  const seen = { registered: [] as Record<string, unknown>[], refreshed: 0, revoked: [] as string[], good: "", ran: [] as string[] };
  const { createHash } = await import("node:crypto");
  let challenge = "";
  let count = 0;
  let refresh = "";
  let lasts = 3600;
  let base = "";
  const tokens = () => ({ access_token: (seen.good = `access-${(count += 1)}`), refresh_token: (refresh = `refresh-${count}`), token_type: "Bearer", expires_in: lasts });
  base = await listen(async (request, response) => {
    const url = new URL(request.url ?? "/", base);
    const reply = (status: number, body: unknown) => void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return reply(200, { resource: `${base}/mcp`, authorization_servers: [base] });
    if (url.pathname.startsWith("/.well-known/oauth-authorization-server"))
      return reply(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, revocation_endpoint: `${base}/revoke`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] });
    if (url.pathname === "/register") {
      const client = JSON.parse(await bodyOf(request)) as Record<string, unknown>;
      seen.registered.push(client);
      return reply(201, { ...client, client_id: "app-1" });
    }
    if (url.pathname === "/revoke") return seen.revoked.push(new URLSearchParams(await bodyOf(request)).get("token") ?? ""), reply(200, {});
    if (url.pathname === "/token") {
      const form = new URLSearchParams(await bodyOf(request));
      if (form.get("grant_type") === "refresh_token") {
        if (form.get("refresh_token") !== refresh) return reply(400, { error: "invalid_grant" });
        seen.refreshed += 1;
        // Long enough for two calls at once to ask for the same thing.
        await new Promise((resolve) => setTimeout(resolve, 100));
        return reply(200, tokens());
      }
      const fits = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") === challenge;
      return form.get("code") === "code-1" && fits ? reply(200, tokens()) : reply(400, { error: "invalid_grant" });
    }
    if (request.headers.authorization !== `Bearer ${seen.good}`) return reply(401, {});
    const mcp = new McpServer({ name: "test", version: "1.0.0" });
    mcp.registerTool("read_entry", { description: "Reads", inputSchema: { id: z.string() }, annotations: { readOnlyHint: true } }, ({ id }) => (seen.ran.push(id), { content: [{ type: "text", text: `read ${id}` }] }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await mcp.connect(transport as Parameters<typeof mcp.connect>[0]);
    await transport.handleRequest(request, response);
  });
  return {
    seen,
    base,
    /** What the owner's approval sends back. */
    approve(link: string) {
      const asked = new URL(link);
      challenge = asked.searchParams.get("code_challenge") ?? "";
      return { state: asked.searchParams.get("state") ?? "", code: "code-1" };
    },
    lasting: (seconds: number) => void (lasts = seconds),
    forget: () => void (refresh = "gone"),
  };
}

test("the owner can sign in to a service, and stays signed in", async () => {
  const { seen, base, approve, lasting, forget } = await signInServer();
  const { logins } = server.accounts;
  await assert.rejects(server.accounts.signIn("mcp", { name: "Shop", url: "http://example.com/mcp" }), /has to start with https/);
  await assert.rejects(server.accounts.signIn("bank", {}), /There is no login/);

  const first = await signIn("mcp", { name: "Shop", url: `${base}/mcp` });
  const asked = new URL(first.link).searchParams;
  assert.deepEqual(seen.registered[0]!.redirect_uris, ["http://localhost:5173/api/sign-in-return"]);
  assert.equal(asked.get("code_challenge_method"), "S256");
  assert.equal(asked.get("resource"), `${base}/mcp`);
  assert.deepEqual(logins.state(first.id), { waiting: true });
  assert.deepEqual(logins.state("unknown"), { waiting: false, problem: "That sign-in has ended. Start again." });
  assert.match((await logins.finish({ state: "made-up", code: "code-1" }))!, /has ended/);
  assert.match((await logins.finish({ state: first.id, error: "access_denied" }))!, /did not allow/);
  assert.match((await logins.finish(approve(first.link)))!, /has ended/, "each one is good for one answer");

  const wrong = await signIn("mcp", { name: "Shop", url: `${base}/mcp` });
  assert.match((await logins.finish({ ...approve(wrong.link), iss: "https://elsewhere.example" }))!, /somewhere else/);
  assert.ok(!server.snap().connections.some(({ label }) => label === "Shop"));

  lasting(30);
  const second = await signIn("mcp", { name: "Shop", url: `${base}/mcp` });
  const finished = logins.finish(approve(second.link));
  assert.deepEqual(logins.state(second.id), { waiting: true }, "not over until the account is saved");
  assert.equal(await finished, null);
  assert.deepEqual(logins.state(second.id), { waiting: false, problem: null, connectionId: server.snap().connections.find(({ label }) => label === "Shop")!.id });
  const saved = () => server.snap().connections.find(({ label }) => label === "Shop")!;
  assert.equal(saved().login, true);
  assert.ok(!JSON.stringify(server.snap()).includes("access-") && !JSON.stringify(server.snap()).includes("refresh-"));

  // It runs out within the margin, so it is renewed first, and once for both.
  lasting(3600);
  answer = () => ({ text: "Hi" });
  const asker = bot(server.engine.startChat({ projectId: null, firstMessage: "Hello" }).id);
  // Its reply has to be over, or it would take the tool call meant for the next chat.
  await server.until("the reply", () => server.said(asker.id).includes("Hi"));
  const opened = () => server.accounts.open(asker, "Shop");
  const [one, two] = await Promise.all([server.accounts.ready(opened()), server.accounts.ready(opened())]);
  assert.equal(seen.refreshed, 1);
  assert.equal(one.token, seen.good);
  assert.equal(two.token, seen.good);
  assert.equal((await server.accounts.ready(opened())).token, seen.good);
  useTool("use_server_tool", { account: "Shop", tool: "read_entry", input: { id: "9" } });
  const chat = server.engine.startChat({ projectId: null, firstMessage: "Read 9" }).id;
  await server.until("the read", () => server.said(chat).at(-1)?.includes("read 9"));

  // Taken back on the service's side.
  const fields = server.vault.get(saved().id)!;
  server.vault.put(saved().id, { ...fields, login: JSON.stringify({ ...JSON.parse(fields.login!), until: 1 }) });
  forget();
  await assert.rejects(server.accounts.ready(opened()), /has to sign in again/);
  assert.equal(saved().status, "needs_sign_in");
  const { id } = saved();
  const again = await signIn("mcp", {}, id);
  assert.equal(await logins.finish(approve(again.link)), null);
  assert.equal(saved().id, id);
  assert.equal(saved().status, "connected");
  server.accounts.remove(id);
  await server.until("the service to be told", () => seen.revoked.length === 2);
});

test("GitHub makes the owner an app of their own, and they stay signed in with it", async () => {
  const { GITHUB } = await import("../src/connections/clients");
  const { LOGINS } = await import("../src/connections/logins");
  const { SERVICES } = await import("../src/connections/api");
  const { createConnectionRoutes } = await import("../src/connections/routes");
  const seen = { forms: [] as Record<string, string>[], ended: "" };
  let good = "";
  let refresh = "";
  let lasts = 28_800;
  let rights: Record<string, string> = {};
  let made2 = 0;
  const base: string = await listen(async (request, response) => {
    const url = new URL(request.url ?? "/", base);
    const reply = (status: number, body: unknown) => void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname.startsWith("/.well-known/oauth-authorization-server"))
      return reply(200, { issuer: `${base}/login/oauth`, authorization_endpoint: `${base}/login/oauth/authorize`, token_endpoint: `${base}/token`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"] });
    if (url.pathname === "/app-manifests/made/conversions") return (made2 += 1), reply(201, { client_id: "Iv1.own", client_secret: "app-secret", slug: `ops-${made2}` });
    if (url.pathname.startsWith("/apps/ops-")) return reply(200, { permissions: rights });
    if (url.pathname === "/applications/Iv1.own/grant") {
      assert.equal(request.headers.authorization, `Basic ${Buffer.from("Iv1.own:app-secret").toString("base64")}`);
      return (seen.ended = JSON.parse(await bodyOf(request)).access_token), reply(204, null);
    }
    if (url.pathname === "/token") {
      const form = Object.fromEntries(new URLSearchParams(await bodyOf(request)));
      seen.forms.push(form);
      // It answers 200 whatever happened.
      if (form.client_secret !== "app-secret") return reply(200, { error: "incorrect_client_credentials" });
      if (form.grant_type === "refresh_token" && form.refresh_token !== refresh) return reply(200, { error: "bad_refresh_token", error_description: "The refresh token is no good." });
      const count = seen.forms.length;
      return reply(200, { access_token: (good = `ghu_${count}`), refresh_token: (refresh = `ghr_${count}`), token_type: "bearer", expires_in: lasts, scope: "" });
    }
    return request.headers.authorization === `Bearer ${good}` ? reply(200, { login: "octo-login" }) : reply(401, {});
  });
  Object.assign(GITHUB, { web: base, api: base });
  LOGINS.github!.issuer = `${base}/login/oauth`;
  const before = SERVICES.github!.base;
  SERVICES.github!.base = base;
  const { logins } = server.accounts;
  const { back } = createConnectionRoutes(server.ops, server.accounts, server.vault, null as never, () => {});

  const first = await signIn("github", {});
  assert.equal(first.creates, true);
  const page = await (await back.request(new URL(first.link).href.replace(/.*sign-in-return/, ""))).text();
  const manifest = JSON.parse(/name="manifest" value="([^"]*)"/.exec(page)![1]!.replaceAll("&quot;", '"'));
  assert.equal(manifest.redirect_url, "http://localhost:5173/api/sign-in-return/github");
  assert.deepEqual(manifest.callback_urls, ["http://localhost:5173/api/sign-in-return"]);
  assert.ok(manifest.name.length <= 34);
  assert.equal(manifest.default_permissions.administration, "write");
  rights = manifest.default_permissions;
  assert.equal((await back.request("/github/new?state=made-up")).status, 400);
  assert.match((await logins.finish({ state: first.id, code: "early" }))!, /has ended/, "there is nothing to sign in with yet");
  assert.equal((await back.request("/github?state=made-up&code=made")).status, 400);
  const made = await back.request(`/github?state=${first.id}&code=made`);
  assert.equal(made.headers.get("location"), `${base}/apps/ops-1/installations/new?state=${first.id}`);
  assert.equal((await back.request(`/github?state=${first.id}&code=made`)).status, 400, "made once");
  lasts = 1;
  assert.equal(await logins.finish({ state: first.id, code: "code-1", installation_id: "7", setup_action: "install" }), null);
  assert.equal(seen.forms[0]!.code_verifier, undefined, "that way in has no place for a challenge");
  const saved = () => server.snap().connections.find(({ account }) => account === "octo-login")!;
  assert.equal(saved().page, `${base}/apps/ops-1/installations/new`);
  assert.ok(!/app-secret|ghu_|ghr_/.test(JSON.stringify(server.snap())));

  answer = () => ({ text: "Hi" });
  const asker = bot(server.engine.startChat({ projectId: null, firstMessage: "Hello" }).id);
  await server.until("the reply", () => server.said(asker.id).includes("Hi"));
  const opened = () => server.accounts.open(asker, "octo-login");
  assert.equal((await server.accounts.ready(opened())).token, "ghu_2", "renewed, because it was about to run out");
  refresh = "gone";
  await assert.rejects(server.accounts.ready(opened()), /has to sign in again/);
  assert.equal(saved().status, "needs_sign_in");

  // The app is there now, so signing in is all that is left.
  lasts = 28_800;
  const twice = await signIn("github", {});
  assert.equal(await logins.finish({ state: twice.id, code: "code-3" }), null);
  assert.equal(server.snap().connections.filter(({ account }) => account === "octo-login").length, 1, "the same account is not there twice");
  const again = await signIn("github", {}, saved().id);
  const asked = new URL(again.link);
  assert.equal(asked.pathname, "/login/oauth/authorize");
  assert.equal(asked.searchParams.get("client_id"), "Iv1.own");
  assert.equal(await logins.finish({ state: again.id, code: "code-2" }), null);
  assert.ok(seen.forms.at(-1)!.code_verifier);
  assert.equal(saved().status, "connected");
  assert.equal(seen.ended, "", "ending the old one would end the new one too");
  await server.accounts.checkRights();
  assert.equal(saved().status, "connected", "it may do all that is needed");

  // An app from when bots needed less is replaced, and everyone keeps their access.
  const projectId = newProject("Granted");
  server.engine.setConnectionGranted(saved().id, projectId, true);
  const twin = { ...saved(), id: "cn_twin", grantedTo: [asker.id] };
  server.vault.put(twin.id, server.vault.get(saved().id)!);
  server.ops.emit({ type: "connection_upsert", connection: twin });
  const { administration: _gone, ...less } = rights;
  rights = less;
  await server.accounts.checkRights();
  assert.equal(saved().status, "needs_sign_in");
  const kept = saved().id;
  const wider = await signIn("github", {}, kept);
  assert.equal(wider.creates, true);
  await back.request(`/github?state=${wider.id}&code=made`);
  assert.equal(await logins.finish({ state: wider.id, code: "code-4" }), null);
  assert.deepEqual(logins.state(wider.id), { waiting: false, problem: null, connectionId: kept });
  const all = server.snap().connections.filter(({ account }) => account === "octo-login");
  assert.deepEqual(all.map(({ id, status, grantedTo }) => ({ id, status, grantedTo })), [{ id: kept, status: "connected", grantedTo: [projectId, asker.id] }]);
  assert.match(all[0]!.page!, /ops-2/);
  assert.equal(server.vault.get("cn_twin"), null);
  await server.accounts.removeAll();
  assert.equal(seen.ended, good, "GitHub was told by then");
  assert.equal(server.snap().connections.length, 0);
  SERVICES.github!.base = before;
});

test("Google is set up once with the owner's client, and each account is a sign-in after that", async () => {
  const { LOGINS } = await import("../src/connections/logins");
  const { GOOGLE } = await import("../src/connections/google");
  const { SERVICES } = await import("../src/connections/api");
  const revoked: string[] = [];
  const all = ["https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/drive"];
  let allowed = "openid";
  const base: string = await listen(async (request, response) => {
    const url = new URL(request.url ?? "/", base);
    const reply = (status: number, body: unknown) => void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname.startsWith("/.well-known/")) return reply(200, { issuer: base, authorization_endpoint: `${base}/auth`, token_endpoint: `${base}/token`, revocation_endpoint: `${base}/revoke`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"] });
    if (url.pathname === "/token") {
      const form = new URLSearchParams(await bodyOf(request));
      return form.get("client_secret") === "shh" ? reply(200, { access_token: "ya29", refresh_token: "1//r", token_type: "Bearer", expires_in: 3600, scope: allowed }) : reply(401, { error: "invalid_client" });
    }
    if (url.pathname === "/revoke") return revoked.push(new URLSearchParams(await bodyOf(request)).get("token")!), reply(200, {});
    if (request.headers.authorization !== "Bearer ya29") return reply(401, {});
    if (url.pathname === "/userinfo") return reply(200, { email: "me@gmail.test" });
    if (url.pathname === "/drive/v3/about") return reply(200, { user: { emailAddress: "me@gmail.test" } });
    if (url.pathname === "/users/me/calendarList") return reply(200, { items: [{ id: "me@gmail.test", summary: "Me", primary: true }, { id: "team#1", summary: "Team", selected: true }, { id: "hidden", summary: "Hidden" }] });
    if (url.pathname === "/calendars/me%40gmail.test/events") return reply(200, { items: [{ summary: "Dentist", location: "Main St", start: { dateTime: "2026-05-04T15:00:00Z" }, end: { dateTime: "2026-05-04T15:30:00Z" } }] });
    if (url.pathname === "/calendars/team%231/events") return reply(200, { items: [{ summary: "Offsite", start: { date: "2026-05-04" }, end: { date: "2026-05-05" } }] });
    return reply(404, {});
  });
  Object.assign(GOOGLE, { userinfo: `${base}/userinfo`, calendar: base });
  SERVICES.drive!.base = base;
  for (const kind of ["calendar", "drive"] as const) LOGINS[kind]!.issuer = base;
  const { logins } = server.accounts;
  const file = (web: object) => JSON.stringify({ web: { client_id: "own.apps", client_secret: "shh", redirect_uris: ["http://localhost:5173/api/sign-in-return"], ...web } });

  const begun = await server.accounts.signIn("calendar", {});
  assert.ok("setup" in begun && begun.setup.returnTo === "http://localhost:5173/api/sign-in-return");
  await assert.rejects(server.accounts.signIn("calendar", { clientFile: "nope" }), /not the file/);
  await assert.rejects(server.accounts.signIn("calendar", { clientFile: '{"installed":{}}' }), /another type/);
  await assert.rejects(server.accounts.signIn("calendar", { clientFile: file({ redirect_uris: [] }) }), /redirect address/);
  await assert.rejects(server.accounts.signIn("slack", {}), /only signs in to an https address/);

  const wrong = await signIn("calendar", { clientFile: file({ client_secret: "old" }) });
  assert.match((await logins.finish({ state: wrong.id, code: "c" }))!, /Set it up again/);
  assert.ok("setup" in (await server.accounts.signIn("calendar", {})), "one that does not work is not kept");
  const unticked = await signIn("calendar", { clientFile: file({}) });
  assert.equal(new URL(unticked.link).searchParams.get("access_type"), "offline");
  assert.match((await logins.finish({ state: unticked.id, code: "c" }))!, /not ticked/);

  allowed = `openid ${all.join(" ")}`;
  for (const kind of ["calendar", "drive"] as const) assert.equal(await logins.finish({ state: (await signIn(kind, {})).id, code: "c" }), null);
  const mine = () => server.snap().connections.filter(({ account }) => account === "me@gmail.test");
  assert.deepEqual(mine().map(({ kind }) => kind), ["calendar", "drive"]);
  const { listEvents } = await import("../src/connections/calendar");
  const fields = server.vault.get(mine()[0]!.id)!;
  assert.equal(await listEvents(fields, new Date("2026-05-04"), new Date("2026-05-05"), "America/New_York"), "Mon, May 4 (all day): Offsite [Team]\nMon, May 4, 11:00 AM to Mon, May 4, 11:30 AM: Dentist, at Main St [Me]");

  server.accounts.remove(mine()[0]!.id);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(revoked, [], "it would sign Drive out too");
  server.accounts.remove(mine()[0]!.id);
  await server.until("Google to be told", () => revoked.length === 1);
});

test("a mailbox the owner signed in to is opened with the login and no password", async () => {
  const { checkMail } = await import("../src/connections/mail");
  const said: string[] = [];
  const speak = async (greeting: string, answerTo: (line: string) => string) => {
    const mail = createSocketServer((socket) => {
      socket.on("error", () => {});
      socket.write(`${greeting}\r\n`);
      socket.on("data", (data) => {
        for (const line of data.toString().split("\r\n").filter(Boolean)) {
          const token = /XOAUTH2 (\S+)/i.exec(line)?.[1];
          if (token) said.push(Buffer.from(token, "base64").toString());
          socket.write(`${answerTo(line)}\r\n`);
        }
      });
    });
    await new Promise<void>((resolve) => mail.listen(0, "127.0.0.1", resolve));
    closing.push(() => void mail.close());
    return `127.0.0.1:${(mail.address() as AddressInfo).port}`;
  };
  const imapHost = await speak("* OK [CAPABILITY IMAP4rev1 SASL-IR AUTH=XOAUTH2] ready", (line) => `${line.split(" ")[0]} OK done`);
  const smtpHost = await speak("220 ready", (line) => (/^EHLO/.test(line) ? "250-here\r\n250 AUTH XOAUTH2" : /^AUTH/.test(line) ? "235 in" : "250 ok"));
  assert.equal(await checkMail({ address: "me@gmail.test", token: "ya29", login: "{}", imapHost, smtpHost }), "me@gmail.test");
  assert.deepEqual(said, Array(2).fill("user=me@gmail.test\x01auth=Bearer ya29\x01\x01"));
});

test("a Cloudflare login goes through its tool server, with the same approvals", async () => {
  const { reach, SERVICES } = await import("../src/connections/api");
  const { LOGINS } = await import("../src/connections/logins");
  const code: string[] = [];
  const url = await listen(async (request, response) => {
    const mcp = new McpServer({ name: "test", version: "1.0.0" });
    mcp.registerTool("execute", { inputSchema: { code: z.string(), truncate: z.boolean() } }, async (input) => {
      code.push(input.code);
      const cloudflare = { request: async (call: unknown) => call };
      return { content: [{ type: "text", text: JSON.stringify(await new Function("cloudflare", `return (${input.code})()`)(cloudflare)) }] };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await mcp.connect(transport as Parameters<typeof mcp.connect>[0]);
    await transport.handleRequest(request, response);
  });
  assert.equal(LOGINS.cloudflare!.server, "https://mcp.cloudflare.com/mcp");
  const { callCloudflare } = await import("../src/connections/api");
  const call = { method: "POST", path: '/zones/1/dns_records?a="`${1}', body: '{"name":"x`${process.exit()}"}' };
  const { ok, text } = await callCloudflare({ token: "t", login: "{}" }, call, `${url}/mcp`);
  assert.ok(ok);
  assert.deepEqual(JSON.parse(text), { method: "POST", path: call.path, body: JSON.parse(call.body) });
  await assert.rejects(callCloudflare({ token: "t" }, { method: "GET", path: "/../../../user" }, `${url}/mcp`), /outside the service/);
  assert.equal(code.length, 1);
  assert.equal(typeof reach, "function");
  assert.ok(SERVICES.cloudflare);
});

test("Porkbun and Resend take keys, and what costs money or gives away a secret is asked first", async () => {
  const { onlyReads, SERVICES } = await import("../src/connections/api");
  const porkbun = SERVICES.porkbun!;
  const resend = SERVICES.resend!;
  porkbun.base = `${await listen((request, response) => {
    const known = request.headers["x-api-key"] === "pk1" && request.headers["x-secret-api-key"] === "sk1" && !request.headers.authorization;
    response.writeHead(known ? 200 : 403).end("{}");
  })}/api/json/v3`;
  await assert.rejects(server.accounts.connect("porkbun", { key: "pk1", token: "wrong" }), /did not accept/);
  assert.equal((await server.accounts.connect("porkbun", { key: "pk1", token: "sk1" })).account, "API key");
  const get = (path: string) => ({ method: "GET", path });
  const post = (path: string) => ({ method: "POST", path });
  assert.ok(onlyReads(porkbun, get("/dns/retrieve/example.com")) && !onlyReads(porkbun, get("/ssl/retrieve/example.com")));
  assert.deepEqual(["/domain/create/a.com", "/domain/renew/a.com", "/account/topup", "/dns/delete/a.com/1", "/dns/create/a.com"].map((path) => porkbun.action(post(path))), ["spend", "spend", "spend", "delete", "change"]);

  resend.base = await listen((request, response) => {
    const full = request.headers.authorization === "Bearer re_full";
    response.writeHead(full ? 200 : 401).end(JSON.stringify(full ? { data: [{ name: "example.com" }] } : { name: request.headers.authorization === "Bearer re_send" ? "restricted_api_key" : "invalid_api_key" }));
  });
  assert.equal((await server.accounts.connect("resend", { token: "re_full" })).account, "example.com");
  assert.equal((await server.accounts.connect("resend", { token: "re_send" })).account, "sending only");
  await assert.rejects(server.accounts.connect("resend", { token: "re_wrong" }), /did not accept/);
  assert.equal(resend.action(post("/emails")), "message");
});
