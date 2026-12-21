import { createServer, type AddressInfo, type Server } from "node:net";
import type { Link } from "@agentic-ops/sandbox";

/** What the desktop app calls a connection to a model server on its own computer. */
export const MODEL_SERVER = "model-server";

/**
 * Ports on this server's loopback that lead to a model server on the owner's computer, through the desktop app. The app
 * only lets through the ports that the owner agreed to there.
 */
export function createRelays(linkOf: (machineId: string) => Link | null) {
  const open = new Map<string, { server: Server; url: string }>();
  return {
    async open(machineId: string, port: number): Promise<string> {
      const key = `${machineId}:${port}`;
      const before = open.get(key);
      if (before) return before.url;
      const server = createServer((socket) => {
        socket.on("error", () => socket.destroy());
        const link = linkOf(machineId);
        if (!link) return void socket.destroy();
        const far = link.spawn(MODEL_SERVER, port);
        far.stderr.resume();
        far.stdout.pipe(socket);
        socket.pipe(far.stdin);
        far.once("close", () => socket.end());
        socket.once("close", () => far.kill());
      });
      await new Promise<void>((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done));
      server.unref();
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      open.set(key, { server, url });
      return url;
    },
    /** The address of an open one, or null while its computer is away. */
    urlOf: (machineId: string, port: number) => (linkOf(machineId) ? (open.get(`${machineId}:${port}`)?.url ?? null) : null),
  };
}
export type Relays = ReturnType<typeof createRelays>;
