import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createDockerDriver, DIRECT, type SandboxDriver } from "@agentic-ops/sandbox";
import { WebSocketServer } from "ws";
import { startMachine, type Folder } from "../../desktop/src/machine";
import { findModels } from "../../desktop/src/models";
import { unsafe } from "../../desktop/src/unsafe";
import { startServer } from "./harness";
import { startModel, type Reply, type Request } from "../src/stand-in";

const image = "agentic-ops-sandbox";
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: "pipe" }).trim();
const ready = (() => {
  try {
    return Boolean(docker("image", "inspect", "-f", "{{.Id}}", image));
  } catch {
    return false;
  }
})();

let server: Awaited<ReturnType<typeof startServer>>;
let answer: (request: Request) => Reply | Promise<Reply> = () => ({ text: "ok" });
const door = createServer();
const sockets = new WebSocketServer({ server: door });

before(async () => {
  server = await startServer((request) => answer(request));
  // The same as machine-socket.ts, without the sign-in.
  sockets.on("connection", (ws) => {
    const link = server.machines.attach(ws);
    ws.on("message", (data: Buffer, binary) => link.receive(data, binary));
    ws.on("close", () => link.close(new Error("gone")));
  });
  await new Promise<void>((done) => door.listen(0, "127.0.0.1", done));
});
after(async () => {
  for (const client of sockets.clients) client.terminate();
  door.close();
  await server.close();
});

const dockerDriver = () => createDockerDriver({ image, runtime: null, memory: "1g", cpus: "2", resolvConf: fileURLToPath(new URL("../../../infra/sandbox/resolv.conf", import.meta.url)) });

function laptop(folders: Folder[] = [], ports: number[] = [], driver = dockerDriver()) {
  const online: boolean[] = [];
  const machine = startMachine({
    server: `http://127.0.0.1:${(door.address() as AddressInfo).port}`,
    id: "mc_test_laptop",
    name: "Laptop",
    folders: {
      all: () => folders,
      put: (folder) => void folders.push(folder),
      drop: (id) => void folders.splice(0, folders.length, ...folders.filter((entry) => entry.id !== id)),
    },
    driver,
    cookie: async () => "session=test",
    modelPorts: () => ports,
    ready: async () => true,
    onState: (state) => online.push(state),
  });
  return { machine, folders, online };
}

test("a linked project works in the owner's folder, waits while the laptop is away and carries on after", { skip: ready ? false : "needs Docker and the sandbox image", timeout: 180_000 }, async (t) => {
  const folder = mkdtempSync(join(realpathSync(homedir()), ".agentic-ops-test-"));
  writeFileSync(join(folder, "hello, world.txt"), "from the laptop\n");
  const { machine, folders, online } = laptop();
  let container = "";
  t.after(async () => {
    await machine.close();
    if (container) docker("rm", "-f", container);
    if (container) docker("volume", "rm", "-f", `${container}-home`);
    execFileSync("rm", ["-rf", folder]);
  });
  await server.until("the laptop", () => online.at(-1));

  const project = server.engine.createProject({ name: "Site", brief: "" });
  const place = () => server.snap().projects.find((entry) => entry.id === project.id)!;
  await machine.link(project.id, folder);
  assert.deepEqual([place().localFolder, place().localMachine?.name, place().localOffline], [folder, "Laptop", false]);

  // Without the fence this address refuses at once, which is 7. Behind it nothing comes back, which is 28.
  const look = `cat *.txt; echo made > made.txt; id -un; curl -s -m 2 http://${docker("network", "inspect", "-f", "{{(index .IPAM.Config 0).Gateway}}", "agentic-ops")}:9; echo $?; curl -s -m 10 -o /dev/null -w '%{http_code}\\n' https://example.com`;
  let slow = 0;
  answer = async ({ last }) => {
    if (last === "Look around") return { tool: "bash", input: { command: look, description: "Looking" } };
    if (last === "Do something slow") return { tool: "bash", input: { command: "echo started >> slow.txt; sleep 20; echo finished >> slow.txt", description: "Slow" } };
    if (last.includes("You were cut off")) return { text: `Carried on ${++slow}` };
    return { text: `I got ${last}` };
  };
  const chat = server.engine.startChat({ projectId: project.id, firstMessage: "Look around" });
  await server.until("the first look", () => server.said(chat.id).length === 2, 120_000);
  container = docker("ps", "--filter", `name=${project.id}`, "--format", "{{.Names}}");
  assert.match(server.said(chat.id)[1]!, /from the laptop\s+agent\s+28\s+200/, "it reads the folder and reaches the internet, but not this computer or its network");
  assert.equal(readFileSync(join(folder, "made.txt"), "utf8"), "made\n");
  await server.until("the file list", () => server.snap().files.filter((file) => file.projectId === project.id).length === 2);

  const big = Buffer.alloc(20 * 1024 * 1024, "agentic");
  const echoed = await server.computers.runIn({ projectId: project.id, botId: null }, ["sh", "-c", "cat > big.bin; sha256sum big.bin | cut -c1-64; head -c 3000000 big.bin"], { cwd: "/workspace", input: big });
  assert.equal(echoed.stdout.length, 3_000_065, "large input and output arrive whole");
  assert.equal(echoed.stdout.toString("utf8", 0, 64), execFileSync("shasum", ["-a", "256", join(folder, "big.bin")], { encoding: "utf8" }).slice(0, 64));
  await assert.rejects(server.computers.runIn({ projectId: project.id, botId: null }, ["not-there"], {}).then(({ code }) => code === 0 || Promise.reject(new Error("failed as it should"))));

  server.engine.sendMessage(chat.id, "Do something slow");
  await server.until("the slow command", () => {
    try {
      return readFileSync(join(folder, "slow.txt"), "utf8") === "started\n";
    } catch {
      return false;
    }
  });
  machine.rest();
  await server.until("the pause", () => place().localOffline);
  assert.equal(server.snap().bots.find((bot) => bot.id === chat.id)?.state, "idle");
  assert.equal(server.snap().bots.find((bot) => bot.id === chat.id)?.currentAction, "Computer offline");
  await server.until("the command to be stopped", () => docker("exec", container, "sh", "-c", "pgrep -x sleep | wc -l") === "1");
  server.engine.sendMessage(chat.id, "Are you there?");
  assert.match(server.events(chat.id).at(-1)!, /Laptop is offline/);
  machine.reconnect();
  await server.until("it to carry on", () => slow === 1 && !place().localOffline);
  assert.equal(readFileSync(join(folder, "slow.txt"), "utf8"), "started\n");

  server.engine.unlinkFolder(project.id);
  assert.deepEqual([place().localFolder, place().localMachine], [null, null]);
  await server.until("the laptop to forget it", () => folders.length === 0);
  await server.until("its computer to stop", () => docker("inspect", "-f", "{{.State.Status}}", container) === "exited");
});

test("a permanent agent uses folders on the laptop beside its own computer, and only as far as it was allowed", { skip: ready ? false : "needs Docker and the sandbox image", timeout: 180_000 }, async (t) => {
  const papers = mkdtempSync(join(realpathSync(homedir()), ".agentic-ops-test-"));
  const drafts = mkdtempSync(join(realpathSync(homedir()), ".agentic-ops-test-"));
  writeFileSync(join(papers, "bill.txt"), "42 dollars\n");
  const { machine, folders, online } = laptop();
  const boxes = () => docker("ps", "-a", "--filter", "name=fl_", "--format", "{{.Names}}").split("\n").filter((name) => folders.some((entry) => name.endsWith(entry.id)));
  t.after(async () => {
    for (const name of boxes()) docker("rm", "-f", name), docker("volume", "rm", "-f", `${name}-home`);
    await machine.close();
    execFileSync("rm", ["-rf", papers, drafts]);
  });
  await server.until("the laptop", () => online.at(-1));
  const agent = server.engine.createAgent({ name: "Marcus", title: "Finance advisor", instructions: "" });
  const other = server.engine.createAgent({ name: "Jenny", title: "Assistant", instructions: "" });
  await machine.share(agent.id, papers, true);
  await machine.share(agent.id, drafts, false);
  await assert.rejects(machine.share("b_nobody", drafts, false), /not there/);
  assert.equal(folders.length, 2, "a link the server refused is not kept");
  const mine = () => server.snap().agentFolders.filter((entry) => entry.agentId === agent.id);
  const [read, write] = mine().map((entry) => entry.name) as [string, string];
  assert.deepEqual(mine().map((entry) => [entry.path, entry.readOnly, entry.offline]), [[papers, true, false], [drafts, false, false]]);

  const tools = new Map<string, string[]>();
  answer = ({ last, tools: offered, system }) => {
    tools.set(system.includes("Jenny, a permanent") ? "Jenny" : "Marcus", offered);
    const [, tool, input] = /^use (\w+) (\{.*\})$/s.exec(last) ?? [];
    return tool && input ? { tool, input: JSON.parse(input) } : { text: `I got ${last}` };
  };
  let said = 0;
  async function use(tool: string, input: object) {
    server.engine.sendMessage(agent.id, `use ${tool} ${JSON.stringify(input)}`);
    said += 2;
    await server.until(`${tool} ${JSON.stringify(input)}`, () => server.said(agent.id).length === said && server.snap().bots.find((bot) => bot.id === agent.id)?.state === "idle", 120_000);
    return server.said(agent.id).at(-1)!;
  }
  const bash = (folder: string, command: string) => use("linked_folder_bash", { folder, command, description: "Test" });

  assert.match(await bash(read, "cat bill.txt; touch new.txt; rm bill.txt; ls"), /42 dollars[\s\S]*Read-only file system[\s\S]*Read-only file system[\s\S]*bill\.txt/);
  assert.equal(readFileSync(join(papers, "bill.txt"), "utf8"), "42 dollars\n");
  await bash(write, "mkdir -p out && echo hello > out/draft.txt");
  assert.equal(readFileSync(join(drafts, "out/draft.txt"), "utf8"), "hello\n");

  assert.match(await use("linked_folder_copy", { folder: read, direction: "to_my_computer", path: "bill.txt", into: "in" }), /Copied it to \/workspace\/in\/bill\.txt/);
  assert.equal(readFileSync(join(server.dataDir, "workspaces", agent.id, "in/bill.txt"), "utf8"), "42 dollars\n");
  await use("linked_folder_copy", { folder: write, direction: "to_linked_folder", path: "in", into: "." });
  assert.equal(readFileSync(join(drafts, "in/bill.txt"), "utf8"), "42 dollars\n");
  assert.match(await use("linked_folder_copy", { folder: read, direction: "to_linked_folder", path: "in" }), /can only be read/);
  assert.match(await use("linked_folder_copy", { folder: read, direction: "to_my_computer", path: "nope.txt" }), /No such file/);
  assert.match(await bash("Secrets", "ls"), /no folder called Secrets/);

  server.engine.sendMessage(other.id, "Hi");
  await server.until("Jenny", () => server.said(other.id).length === 2);
  assert.ok(tools.get("Marcus")!.some((name) => name.endsWith("linked_folder_bash")));
  assert.ok(!tools.get("Jenny")!.some((name) => name.includes("linked_folder")), "another agent has no such tool");

  // Paused with its agent, and awake again with it.
  const states = () => boxes().map((name) => docker("inspect", "-f", "{{.State.Status}}", name));
  server.engine.updateBot(agent.id, { paused: true });
  await server.until("the pause", () => states().length === 2 && states().every((state) => state === "paused"));
  server.engine.updateBot(agent.id, { paused: false });
  await server.until("the end of the pause", () => states().every((state) => state === "running"));

  // The agent goes on without the laptop.
  machine.rest();
  await server.until("the laptop to leave", () => mine().every((entry) => entry.offline));
  assert.match(await bash(read, "ls"), /Laptop is offline/);
  assert.match(await use("bash", { command: "echo still here", description: "Test" }), /still here/);
  machine.reconnect();
  await server.until("the laptop to return", () => mine().every((entry) => !entry.offline));

  // A folder that has gone is not made again.
  const [box] = boxes().filter((name) => name.endsWith(mine()[1]!.id));
  docker("stop", "-t", "1", box!);
  renameSync(drafts, `${drafts}-moved`);
  assert.match(await bash(write, "ls"), /is not there/);
  assert.equal(existsSync(drafts), false);
  renameSync(`${drafts}-moved`, drafts);

  server.engine.unlinkFolder(mine()[1]!.id);
  await server.until("the laptop to forget it", () => folders.length === 1);
  await server.until("its computer to be deleted", () => !docker("ps", "-a", "--format", "{{.Names}}").includes(box!));
  assert.equal(readFileSync(join(drafts, "out/draft.txt"), "utf8"), "hello\n", "the folder is left as it is");
  server.engine.setBotArchived(agent.id, true);
  server.engine.removeBot(agent.id);
  assert.equal(server.snap().agentFolders.length, 0);
  await server.until("the laptop to forget the rest", () => folders.length === 0);
});

test("a folder that Docker is kept from opening is not linked", async (t) => {
  let allow = () => {};
  const removed: string[] = [];
  const kept: Folder[] = [];
  const online: boolean[] = [];
  const stuck = { ensure: () => new Promise<void>((resolve) => (allow = resolve)), list: async () => [], remove: async (name: string) => void removed.push(name) } as unknown as SandboxDriver;
  const machine = startMachine({
    server: `http://127.0.0.1:${(door.address() as AddressInfo).port}`,
    id: "mc_stuck_laptop",
    folders: { all: () => kept, put: (folder) => void kept.push(folder), drop: () => void kept.splice(0) },
    driver: stuck,
    cookie: async () => "session=test",
    modelPorts: () => [],
    ready: async () => true,
    onState: (state) => online.push(state),
    openWithin: 100,
  });
  t.after(() => machine.close());
  await server.until("the laptop", () => online.at(-1));
  const agent = server.engine.createAgent({ name: "Ada", title: "Researcher", instructions: "" });
  await assert.rejects(machine.share(agent.id, homedir(), true), /did not open that folder in time/);
  assert.deepEqual([kept.length, server.snap().agentFolders.length], [0, 0]);
  allow();
  await server.until("the computer that came too late to be deleted", () => removed.length === 1);
});

test("a project's bots run commands on the laptop itself only when its owner allowed that there", async (t) => {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), "agentic-ops-direct-"));
  // Nothing in this test needs the Linux computer, so it only says that it is there.
  const nothing = { ensure: async () => {}, run: async () => Buffer.from(""), list: async () => [], spawn: () => spawn(process.execPath, ["-e", "process.exit(124)"]) } as unknown as SandboxDriver;
  const { machine, online } = laptop([], [], nothing);
  t.after(() => machine.close());
  await server.until("the laptop", () => online.at(-1));
  const project = server.engine.createProject({ name: "Engine", brief: "" });
  const place = () => server.snap().projects.find((entry) => entry.id === project.id)!;
  const offered: boolean[] = [];
  const script = "const fs = require('fs'); fs.writeFileSync('made.txt', 'here'); console.log('on the laptop'); process.exit(3)";
  answer = ({ last, tools }) => {
    offered.push(tools.some((name) => name.endsWith("owner_computer_shell")));
    return last === "Test it" ? { tool: "owner_computer_shell", input: { command: `node -e "${script}"`, description: "Testing" } } : { text: `I got ${last}` };
  };

  await machine.link(project.id, folder);
  assert.equal(place().localDirect, false);
  const chat = server.engine.startChat({ projectId: project.id, firstMessage: "Hello" });
  await server.until("an answer", () => server.said(chat.id).length === 2);
  assert.deepEqual([...new Set(offered.splice(0))], [false]);
  const asked = server.machines.driverFor({ id: "mc_test_laptop", name: "Laptop" }).spawn(project.id, [DIRECT, "5", "node -v"]);
  assert.match(await new Promise<string>((done) => asked.once("error", ({ message }) => done(message))), /not allowed/, "the server cannot allow it");

  await machine.link(project.id, folder, true);
  assert.equal(place().localDirect, true);
  server.engine.sendMessage(chat.id, "Test it");
  await server.until("the test", () => server.said(chat.id).length === 4);
  assert.match(server.said(chat.id)[3]!, /on the laptop\s+Exit code 3/);
  assert.equal(readFileSync(join(folder, "made.txt"), "utf8"), "here");
  assert.deepEqual([...new Set(offered)], [true]);

  assert.equal((await server.computers.shellDirect(chat.id, 'node -e "setTimeout(() => {}, 60000)"', 1)).code, 124);
  const stop = new AbortController();
  const long = server.computers.shellDirect(chat.id, `node -e "require('fs').writeFileSync('pid.txt', String(process.pid)); setTimeout(() => {}, 60000)"`, 60, stop.signal);
  const pid = () => (existsSync(join(folder, "pid.txt")) ? Number(readFileSync(join(folder, "pid.txt"), "utf8")) : 0);
  await server.until("the long command", pid);
  stop.abort();
  await assert.rejects(long);
  await server.until("it to be stopped with what it started", () => {
    try {
      return !process.kill(pid(), 0);
    } catch {
      return true;
    }
  });

  server.engine.unlinkFolder(project.id);
  assert.equal(place().localDirect, false);
  await assert.rejects(server.computers.shellDirect(chat.id, "node -v", 5), /not allowed/);
});

test("the desktop app keeps private folders out of reach", () => {
  const why = (folder: string) => unsafe(folder, "/Users/sam", "/Users/sam/Library/Application Support/Agentic Ops");
  for (const folder of ["/", "/Users", "/Users/sam", "/Users/sam/.ssh", "/Users/sam/.config/google-chrome", "/Users/sam/Library", "/Users/sam/Library/Keychains"]) assert.ok(why(folder), folder);
  for (const folder of ["/Users/sam/Documents", "/Users/sam/.sshfs", "/Volumes/Drive", "/Users/sam/Library/Mobile Documents/notes"]) assert.equal(why(folder), null, folder);
});

test("a server cannot reach a folder that was not linked", async () => {
  const { machine, online } = laptop([{ id: "p_unknown", folder: "/" }]);
  await server.until("the laptop", () => online.at(-1));
  const link = server.machines.driverFor({ id: "mc_test_laptop", name: "Laptop" });
  await assert.rejects(link.ensure({ name: "p_other", workspace: "/" }), /not linked/);
  await assert.rejects(link.run("../../etc", ["cat"]), /not linked/);
  await server.until("the stale folder to be forgotten", () => link.ensure({ name: "p_unknown", workspace: "/" }).then(() => false, () => true));
  await machine.close();
});

test("bots can use a model on the laptop, through the one port its owner shared", async (t) => {
  const model = await startModel(() => ({ text: "Hello from the laptop" }));
  const port = Number(new URL(model.url).port);
  const shared: number[] = [];
  const { machine, online } = laptop([], shared);
  t.after(async () => {
    await machine.close();
    model.close();
  });
  await server.until("the laptop", () => online.at(-1));
  const details = { name: "Laptop models", url: `http://localhost:${port}`, models: "small-one", machine: "mc_test_laptop" };
  await assert.rejects(server.providers.connect("server", details), /Nothing usable answered at http:\/\/localhost:\d+ on Laptop/);
  shared.push(port);
  const provider = await server.providers.connect("server", details);
  const chat = server.engine.startChat({ projectId: null, firstMessage: "Hi", model: `${provider.id}/small-one` });
  await server.until("the answer", () => server.said(chat.id).length === 2);
  assert.equal(server.said(chat.id)[1], "Hello from the laptop");
  const place = () => server.snap().aiProviders.find(({ id }) => id === provider.id)?.machine;
  assert.deepEqual(place(), { id: "mc_test_laptop", name: "Laptop", port, away: false });
  const listed = () => server.snap().machines.find(({ id }) => id === "mc_test_laptop");
  assert.deepEqual([listed()?.name, listed()?.named, listed()?.online], ["Laptop", false, true]);
  assert.ok(listed()?.system);
  server.engine.renameMachine("mc_test_laptop", "  Office tower ");
  assert.deepEqual([listed()?.name, place()?.name, server.machines.nameOf("mc_test_laptop")], ["Office tower", "Office tower", "Office tower"]);
  server.engine.renameMachine("mc_test_laptop", " ");
  assert.equal(listed()?.name, "Office tower");
  // The same program there again is the same entry, whatever it is called now.
  assert.equal((await server.providers.connect("server", { ...details, name: "Renamed" })).id, provider.id);
  machine.rest();
  await server.until("the laptop to leave", () => server.providers.access(`${provider.id}/small-one`).length === 0);
  assert.equal(place()?.away, true);
  machine.reconnect();
  await server.until("the laptop to come back", () => place()?.away === false);
  assert.equal(listed()?.name, "Office tower", "the owner's name stays, not the computer's own");
  server.engine.removeMachine("mc_test_laptop");
  assert.ok(listed(), "it is connected");
  machine.rest();
  await server.until("the laptop to leave again", () => listed()?.online === false);
  assert.ok(listed()?.seenAt);
  server.engine.removeMachine("mc_test_laptop");
  assert.ok(listed(), "a model there is in use");
  server.providers.remove(provider.id);
  server.engine.removeMachine("mc_test_laptop");
  assert.equal(listed(), undefined);
});

test("model servers on this computer are found, and one that reads too little at a time is turned down", async (t) => {
  const model = await startModel(() => ({ text: "Hi" }), [
    { id: "roomy", owned_by: "llamacpp", meta: { n_ctx: 64_000 } },
    { id: "cramped", owned_by: "llamacpp", meta: { n_ctx: 4096 } },
    { id: "some-embedder", owned_by: "llamacpp", meta: { n_ctx: 64_000 } },
  ]);
  const other = createServer((_request, response) => void response.end("<h1>Not a model</h1>"));
  await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
  t.after(() => {
    model.close();
    other.close();
  });
  const port = Number(new URL(model.url).port);
  const found = await findModels([[port, "Whatever"], [(other.address() as AddressInfo).port, "Other"], [1, "Nothing"]]);
  assert.deepEqual(found, [{ port, name: "llama.cpp", models: ["roomy", "cramped"] }]);
  const connect = (models: string) => server.providers.connect("server", { name: "Here", url: model.url, models });
  await assert.rejects(connect("roomy, cramped"), /cramped is set to read 4,096 tokens at a time/);
  const provider = await connect("roomy");
  assert.equal(server.providers.access(`${provider.id}/roomy`)[0]?.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, "64000");
  server.providers.remove(provider.id);
});

test("a chat on a small model is summed up before the model runs out of room", async (t) => {
  const requests: Request[] = [];
  const model = await startModel((request) => {
    requests.push(request);
    // Nearly all that it can read, and far from what Claude Code takes for granted.
    if (/summary/i.test(request.last) && !request.last.includes("Ask ")) return { text: "<summary>The owner said fig.</summary>" };
    return { text: `Reply to ${request.last.match(/Ask \w+/)?.[0]}`, tokens: 60_000 };
  }, [{ id: "roomy", owned_by: "llamacpp", meta: { n_ctx: 64_000 } }]);
  t.after(() => model.close());
  const provider = await server.providers.connect("server", { name: "Small", url: model.url, models: "roomy" });
  const { id } = server.engine.startChat({ projectId: null, firstMessage: "Ask one", model: `${provider.id}/roomy` });
  await server.until("the first answer", () => server.said(id).length === 2);
  server.engine.sendMessage(id, "Ask two");
  await server.until("the second answer", () => server.said(id).at(-1) === "Reply to Ask two");
  assert.ok(requests.some(({ said }) => said.some((text) => text.includes("The owner said fig."))));
  server.providers.remove(provider.id);
});
