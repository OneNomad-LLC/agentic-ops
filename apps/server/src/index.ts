// First, because it empties the folder that the others open.
import { wasReset } from "./wipe";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocketServer } from "ws";
import { auth } from "./auth";
import { createBackupRoutes } from "./backup-routes";
import { createClaudeRoutes } from "./claude";
import { createClaudeModels } from "./claude-code";
import { createCodex } from "./codex";
import { config } from "./config";
import { createConnectionRoutes } from "./connections/routes";
import { db } from "./db";
import { addFileRoutes } from "./files";
import { emptySnapshot } from "./initial";
import { createMachineSocket, isMachineUpgrade } from "./machine-socket";
import { createMachines } from "./machines";
import { createOps } from "./ops";
import { addPages } from "./pages";
import { startResetMail } from "./password-reset";
import { createComputers } from "./sandbox/computers";
import { createDockerDriver } from "@agentic-ops/sandbox";
import { createResetRoutes } from "./reset";
import { addScreenRoutes, isScreenUpgrade, upgradeScreen } from "./screens";
import { createSetupRoutes } from "./setup";
import { attachSocket } from "./socket";
import { openStore } from "./store";
import { openVault } from "./vault";
import { createUpdates } from "./updates";
import { createVoiceRoutes } from "./voice";
import { createWork } from "./work";

const store = openStore(db, emptySnapshot);
const ops = createOps(store);
const machines = createMachines(ops);
const computers = createComputers(store, createDockerDriver(config.sandbox), config.dataDir, machines.driverFor);
if (wasReset) await computers.eraseAll().catch((error) => console.error("The reset could not delete the old sandboxes:", error));
const vault = openVault(db, config.dataDir);
const { engine, runtime, accounts, providers, usage, backups, archive, shown, attachments, close: closeWork } = await createWork(store, ops, db, computers, vault, machines);
startResetMail(ops, accounts);
void accounts.checkRights();

const app = new Hono();
app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
app.route("/api/setup", createSetupRoutes());
app.get("/api/health", (c) => c.json({ ok: true }));
const claudeModels = createClaudeModels(ops, async () => {
  runtime.recheck();
  await providers.refresh();
});
void claudeModels.refresh();
const claude = createClaudeRoutes(ops, () => {
  runtime.retry();
  void claudeModels.refresh();
  void usage.refresh(true);
});
app.route("/api/claude", claude.routes);
const codex = createCodex(ops, () => {
  runtime.retry();
  void usage.refresh(true);
});
app.route("/api/codex", codex.routes);
const connections = createConnectionRoutes(ops, accounts, vault, providers, runtime.recheck);
app.route("/api/connections", connections.routes);
app.route("/api/models", connections.models);
app.route("/api/sign-in-return", connections.back);
app.route("/api/backups", createBackupRoutes(backups));
app.route("/api/earlier", archive.routes);
const updates = createUpdates(ops);
app.route("/api/updates", updates.routes);
app.route("/api/shown", shown.routes);
app.route("/api/uploads", attachments.routes);
void updates.check();
app.route(
  "/api/reset",
  createResetRoutes({
    updating: () => updates.status().state === "installing",
    backupFolder: () => vault.get("backup")?.folder ?? null,
    async letGo() {
      engine.updateWorkspace({ stopped: true });
      for (const { id, localMachine } of ops.snap().projects) if (localMachine) machines.unlink(id);
      for (const { id } of ops.snap().agentFolders) machines.unlink(id);
      await accounts.removeAll();
    },
    restart: () => void shutdown(() => computers.eraseAll()),
  }),
);
app.route("/api/voice", createVoiceRoutes());
addScreenRoutes(app, computers);
addFileRoutes(app, ops, computers);
attachSocket(app, store, engine);
addPages(app);

const machineSocket = createMachineSocket(machines);
const wss = new WebSocketServer({ noServer: true });
const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host, websocket: { server: wss } }, ({ port }) =>
  console.log(`Listening on port ${port}`),
);

// Screens are relayed byte for byte, so they skip the socket library. Everything else goes to Hono's own handler.
const upgradeHono = server.listeners("upgrade")[0] as (...args: unknown[]) => void;
server.removeAllListeners("upgrade");
server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
  if (isMachineUpgrade(request)) void machineSocket.upgrade(request, socket, head);
  else if (isScreenUpgrade(request)) void upgradeScreen(computers, request, socket, head);
  else upgradeHono.call(server, request, socket, head);
});

let stopping = false;
async function shutdown(last?: () => Promise<void>) {
  if (stopping) return;
  stopping = true;
  // A reset is not told to stop by the system, so nothing else would end a wait that hangs.
  if (last) setTimeout(() => process.exit(1), 60_000).unref();
  updates.close();
  claudeModels.close();
  claude.close();
  codex.close();
  machineSocket.close();
  await closeWork();
  await last?.().catch((error) => console.error("Not everything could be cleared:", error));
  for (const client of wss.clients) client.terminate();
  server.close();
  store.close();
  db.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
