import { createServer, type Server } from "node:http";

const LIFETIME_MS = 15 * 60_000;
const PAGE = (text: string) => `<!doctype html><meta charset="utf-8"><title>Agentic Ops</title><body style="font:15px system-ui;display:grid;place-items:center;height:90vh;color:#555">${text}</body>`;

let waiting: Server | null = null;

/** Waits on this computer for an approval page to send the owner back, and passes on what it brings. */
export function catchCallback(link: string, passOn: (query: string) => Promise<boolean>): Promise<boolean> {
  waiting?.close();
  const address = URL.canParse(link) ? new URL(link).searchParams.get("redirect_uri") : null;
  if (!address || !URL.canParse(address)) return Promise.resolve(false);
  const { protocol, hostname, port, pathname } = new URL(address);
  if (protocol !== "http:" || !["localhost", "127.0.0.1"].includes(hostname) || Number(port) < 1024) return Promise.resolve(false);

  const server = (waiting = createServer(async (request, response) => {
    const { pathname: path, search } = new URL(request.url ?? "/", address);
    if (request.method !== "GET" || path !== pathname || !search) return void response.writeHead(404).end();
    const worked = await passOn(search.slice(1));
    response.writeHead(worked ? 200 : 400, { "content-type": "text/html; charset=utf-8", connection: "close" });
    response.end(PAGE(worked ? "You can close this page and go back to Agentic Ops." : "That did not work. Go back to Agentic Ops and start again."));
    server.close();
  }));
  const expiry = setTimeout(() => server.close(), LIFETIME_MS);
  server.on("close", () => clearTimeout(expiry));
  return new Promise((resolve) => {
    server.once("error", () => resolve(false));
    server.listen(Number(port), "127.0.0.1", () => resolve(true));
  });
}
