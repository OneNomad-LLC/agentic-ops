import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { auth, hasOwner } from "./auth";
import { config } from "./config";
import { db } from "./db";
import { createEngine } from "./engine";
import { emptySnapshot } from "./initial";
import { createNullRuntime } from "./runtime";
import { attachSocket } from "./socket";
import { openStore } from "./store";

const store = openStore(db, emptySnapshot);
const engine = createEngine(store, createNullRuntime(store));

const app = new Hono();
app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
app.get("/api/setup", (c) =>
  c.json({ needsOwner: !hasOwner(), providers: { google: config.google !== null, github: config.github !== null, apple: config.apple !== null } }),
);
app.get("/api/health", (c) => c.json({ ok: true }));
const { injectWebSocket, wss } = attachSocket(app, store, engine);

const server = serve({ fetch: app.fetch, port: config.port }, ({ port }) => console.log(`Listening on port ${port}`));
injectWebSocket(server);

function shutdown() {
  for (const client of wss.clients) client.terminate();
  server.close();
  store.close();
  db.close();
  process.exit(0);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
