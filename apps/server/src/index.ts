import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocketServer } from "ws";
import { auth, hasOwner } from "./auth";
import { createClaudeRoutes } from "./claude";
import { config } from "./config";
import { db } from "./db";
import { createEngine } from "./engine";
import { emptySnapshot } from "./initial";
import { createNullRuntime } from "./runtime";
import { createComputers } from "./sandbox/computers";
import { createDockerDriver } from "./sandbox/docker";
import { addScreenRoutes, isScreenUpgrade, upgradeScreen } from "./screens";
import { attachSocket } from "./socket";
import { openStore } from "./store";

const store = openStore(db, emptySnapshot);
const engine = createEngine(store, createNullRuntime(store));

const computers = createComputers(store, createDockerDriver(config.sandbox), config.dataDir);

const app = new Hono();
app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
app.get("/api/setup", (c) =>
  c.json({ needsOwner: !hasOwner(), providers: { google: config.google !== null, github: config.github !== null, apple: config.apple !== null } }),
);
app.get("/api/health", (c) => c.json({ ok: true }));
const claude = createClaudeRoutes((text) =>
  store.emit({
    type: "activity",
    entry: { id: `ac_${randomUUID()}`, at: new Date().toISOString(), kind: "safety", actor: "You", projectId: null, botId: null, text },
  }),
);
app.route("/api/claude", claude.routes);
addScreenRoutes(app, computers);
attachSocket(app, store, engine);

const wss = new WebSocketServer({ noServer: true });
const server = serve({ fetch: app.fetch, port: config.port, websocket: { server: wss } }, ({ port }) =>
  console.log(`Listening on port ${port}`),
);

// Screens are relayed byte for byte, so they skip the socket library. Everything else goes to Hono's own handler.
const upgradeHono = server.listeners("upgrade")[0] as (...args: unknown[]) => void;
server.removeAllListeners("upgrade");
server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
  if (isScreenUpgrade(request)) void upgradeScreen(computers, request, socket, head);
  else upgradeHono.call(server, request, socket, head);
});

function shutdown() {
  claude.close();
  for (const client of wss.clients) client.terminate();
  server.close();
  store.close();
  db.close();
  process.exit(0);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
