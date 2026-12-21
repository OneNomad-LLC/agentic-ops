import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { getSessionUser, onSignedOut, sameOrigin } from "./auth";
import type { Machines } from "./machines";
import { refuse, requestHeaders } from "./screens";

const PATH = "/api/machine";
const PING_MS = 10_000;

export const isMachineUpgrade = (request: IncomingMessage) => request.url === PATH;

/** Lets the owner's desktop app offer its computer, for as long as it is signed in. */
export function createMachineSocket(machines: Machines) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false });
  return {
    async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
      socket.on("error", () => socket.destroy());
      const headers = requestHeaders(request);
      if (!sameOrigin(request.headers.origin)) return refuse(socket, "403 Forbidden");
      if (!(await getSessionUser(headers))) return refuse(socket, "401 Unauthorized");
      sockets.handleUpgrade(request, socket, head, (ws) => {
        const link = machines.attach(ws);
        const stopChecking = onSignedOut(headers, () => ws.close(4401, "Signed out"));
        // A laptop that goes to sleep does not say so.
        let heard = true;
        const pulse = setInterval(() => {
          if (!heard) return ws.terminate();
          heard = false;
          ws.ping();
        }, PING_MS);
        ws.on("pong", () => (heard = true));
        ws.on("message", (data: Buffer, binary) => {
          heard = true;
          try {
            link.receive(data, binary);
          } catch (error) {
            console.error("A desktop app sent something that could not be read:", error);
            ws.terminate();
          }
        });
        ws.on("error", () => ws.terminate());
        ws.on("close", () => {
          clearInterval(pulse);
          stopChecking();
          link.close(new Error("The computer went offline."));
        });
      });
    },
    close() {
      for (const client of sockets.clients) client.terminate();
    },
  };
}
