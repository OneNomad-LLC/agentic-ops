import { serveStatic } from "@hono/node-server/serve-static";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { Hono } from "hono";
import { getSessionUser, onSignedOut, sameOrigin } from "./auth";
import { config } from "./config";
import type { Computers } from "./sandbox/computers";
import { SandboxError } from "./sandbox/driver";

const LIVE_PATH = /^\/api\/screens\/([A-Za-z0-9_-]{1,64})\/live$/;
const MAX_HEAD = 8 * 1024;

/** The sandbox's own accounts. Its screen port is not reachable from outside, so these only pick the permission. */
const LOGIN = { watch: "watch:watch-only", drive: "drive:drive-it" };

const requestHeaders = (request: IncomingMessage) => {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) if (typeof value === "string") headers.set(key, value);
  return headers;
};

const refuse = (socket: Duplex, status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);

const headerValue = (head: string, name: string) => head.match(new RegExp(`^${name}:[ \\t]*([\\x21-\\x7e]+)[ \\t]*$`, "im"))?.[1];

/** Reads the sandbox's reply up to the blank line. */
function readHead(stream: Duplex): Promise<{ head: string; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    let seen = Buffer.alloc(0);
    const finish = (settle: () => void) => {
      stream.off("data", onData).off("close", onClose).off("error", reject);
      stream.pause();
      settle();
    };
    const onClose = () => finish(() => reject(new Error("The screen closed the connection.")));
    const onData = (chunk: Buffer) => {
      seen = Buffer.concat([seen, chunk]);
      const end = seen.indexOf("\r\n\r\n");
      if (end >= 0) finish(() => resolve({ head: seen.subarray(0, end).toString("latin1"), rest: seen.subarray(end + 4) }));
      else if (seen.length > MAX_HEAD) finish(() => reject(new Error("The screen sent a reply that is too long.")));
    };
    stream.on("data", onData).on("close", onClose).on("error", reject);
  });
}

/**
 * Joins the browser's socket to the screen in the sandbox. Both handshakes are rebuilt here: the sandbox never sees
 * the owner's cookie, and nothing in its reply but the accepted key reaches the browser.
 */
async function relay(request: IncomingMessage, socket: Duplex, head: Buffer, screen: Duplex, login: string) {
  const key = request.headers["sec-websocket-key"];
  const protocol = request.headers["sec-websocket-protocol"];
  screen.write(
    [
      "GET /websockify HTTP/1.1",
      "Host: 127.0.0.1",
      "Origin: http://127.0.0.1",
      "Upgrade: websocket",
      "Connection: Upgrade",
      "Sec-WebSocket-Version: 13",
      `Sec-WebSocket-Key: ${key}`,
      ...(protocol ? [`Sec-WebSocket-Protocol: ${protocol}`] : []),
      `Authorization: Basic ${Buffer.from(login).toString("base64")}`,
      "\r\n",
    ].join("\r\n"),
  );
  const reply = await readHead(screen);
  const accept = headerValue(reply.head, "Sec-WebSocket-Accept");
  if (!/^HTTP\/1\.1 101 /.test(reply.head) || !accept) throw new Error("The screen refused the connection.");
  const chosen = headerValue(reply.head, "Sec-WebSocket-Protocol");
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      ...(chosen ? [`Sec-WebSocket-Protocol: ${chosen}`] : []),
      "\r\n",
    ].join("\r\n"),
  );
  socket.write(reply.rest);
  screen.write(head);
  screen.pipe(socket);
  socket.pipe(screen);
}

export function addScreenRoutes(app: Hono, computers: Computers) {
  app.use("/api/screens/*", async (c, next) => {
    if (!(await getSessionUser(c.req.raw.headers))) return c.json({ error: "Sign in first." }, 401);
    await next();
  });
  app.post("/api/screens/:botId", async (c) => {
    if (!sameOrigin(c.req.header("origin"))) return c.json({ error: "Forbidden" }, 403);
    try {
      await computers.start(c.req.param("botId"));
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof SandboxError) return c.json({ error: error.message }, 503);
      console.error("Could not start a computer:", error);
      return c.json({ error: "The computer did not start. The server log has the reason." }, 500);
    }
  });
  // The viewer comes from this server, never from a sandbox, because it runs inside the signed-in app.
  app.use("/api/screens/viewer/*", async (c, next) => {
    await next();
    c.header("Content-Security-Policy", "frame-ancestors 'self'");
  });
  app.get(
    "/api/screens/viewer/*",
    serveStatic({ root: config.viewerDir, rewriteRequestPath: (path) => path.replace("/api/screens/viewer", "") }),
  );
}

export const isScreenUpgrade = (request: IncomingMessage) => (request.url ?? "").startsWith("/api/screens/");

export async function upgradeScreen(computers: Computers, request: IncomingMessage, socket: Duplex, head: Buffer) {
  socket.on("error", () => socket.destroy());
  const url = new URL(request.url ?? "/", config.publicUrl);
  const botId = url.pathname.match(LIVE_PATH)?.[1];
  const mode = url.searchParams.get("mode");
  if (!botId || (mode !== "watch" && mode !== "drive")) return refuse(socket, "404 Not Found");
  if (!sameOrigin(request.headers.origin)) return refuse(socket, "403 Forbidden");
  const headers = requestHeaders(request);
  if (!(await getSessionUser(headers))) return refuse(socket, "401 Unauthorized");

  let screen: Duplex | undefined;
  try {
    screen = await computers.openScreen(botId);
    const opened = screen;
    const stopChecking = onSignedOut(headers, () => socket.destroy());
    opened.on("error", () => opened.destroy());
    opened.once("close", () => socket.destroy());
    socket.once("close", () => {
      stopChecking();
      opened.destroy();
    });
    if (socket.destroyed) return void opened.destroy();
    await relay(request, socket, head, opened, LOGIN[mode]);
  } catch (error) {
    if (!(error instanceof SandboxError)) console.error("Could not open a screen:", error);
    screen?.destroy();
    refuse(socket, "502 Bad Gateway");
  }
}
