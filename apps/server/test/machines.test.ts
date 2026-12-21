import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createDockerDriver } from "@agentic-ops/sandbox";
import { WebSocketServer } from "ws";
import { startMachine, type Folder } from "../../desktop/src/machine";
import { startServer } from "./harness";
import { startModel, type Reply, type Request } from "./model";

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

function laptop(folders: Folder[] = [], ports: number[] = []) {
  const online: boolean[] = [];
  const machine = startMachine({
    server: `http://127.0.0.1:${(door.address() as AddressInfo).port}`,
    id: "mc_test_laptop",
    name: "Laptop",
    folders: {
      all: () => folders,
      set(projectId, folder) {
        folders.splice(0, folders.length, ...folders.filter((entry) => entry.projectId !== projectId), ...(folder ? [{ projectId, folder }] : []));
      },
    },
    driver: createDockerDriver({ image, runtime: null, memory: "1g", cpus: "2", resolvConf: fileURLToPath(new URL("../../../infra/sandbox/resolv.conf", import.meta.url)) }),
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

test("a server cannot reach a folder that was not linked", async () => {
  const { machine, online } = laptop([{ projectId: "p_unknown", folder: "/" }]);
  await server.until("the laptop", () => online.at(-1));
  const link = server.machines.driverFor({ localMachine: { id: "mc_test_laptop", name: "Laptop" } } as never)!;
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
  machine.rest();
  await server.until("the laptop to leave", () => server.providers.access(`${provider.id}/small-one`) === null);
  server.providers.remove(provider.id);
});
