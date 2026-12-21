import { upgradeWebSocket } from "@hono/node-server";
import { CALL_METHODS, SOCKET_PATH, type ClientFrame, type OpsBackend, type ServerFrame } from "@agentic-ops/shared";
import type { Hono } from "hono";
import { getSessionUser, onSignedOut, sameOrigin } from "./auth";
import type { Store } from "./types";

function parseCall(data: unknown): ClientFrame | null {
  if (typeof data !== "string") return null;
  try {
    const frame = JSON.parse(data) as Partial<ClientFrame> | null;
    const valid =
      frame?.type === "call" &&
      typeof frame.id === "number" &&
      Array.isArray(frame.args) &&
      CALL_METHODS.includes(frame.method as ClientFrame["method"]);
    return valid ? (frame as ClientFrame) : null;
  } catch {
    return null;
  }
}

function runCall(engine: OpsBackend, { id, method, args }: ClientFrame): ServerFrame {
  // JSON turns an omitted argument into null, and no method takes null as an argument.
  const given = args.slice();
  while (given.length > 0 && given.at(-1) === null) given.pop();
  try {
    const call = engine[method] as (...args: unknown[]) => unknown;
    return { type: "result", id, ok: true, value: call.apply(engine, given) };
  } catch (error) {
    return { type: "result", id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function attachSocket(app: Hono, store: Store, engine: OpsBackend) {
  app.get(
    SOCKET_PATH,
    async (c, next) => {
      if (!sameOrigin(c.req.header("origin"))) return c.text("Forbidden", 403);
      if (!(await getSessionUser(c.req.raw.headers))) return c.text("Unauthorized", 401);
      await next();
    },
    upgradeWebSocket((c) => {
      const headers = new Headers(c.req.raw.headers);
      let unsubscribe = () => {};
      let stopChecking = () => {};
      return {
        onOpen(_event, ws) {
          const send = (frame: ServerFrame) => ws.send(JSON.stringify(frame));
          send({ type: "hello", seq: store.seq(), snapshot: store.snapshot() });
          stopChecking = onSignedOut(headers, () => ws.close(4401, "Signed out"));
          unsubscribe = store.subscribe((events, seq) => send({ type: "events", seq, events }));
        },
        onMessage(event, ws) {
          const call = parseCall(event.data);
          if (call) ws.send(JSON.stringify(runCall(engine, call)));
        },
        onClose() {
          unsubscribe();
          stopChecking();
        },
      };
    }),
  );
}
