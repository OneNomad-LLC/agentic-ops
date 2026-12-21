import { existsSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";
import { config } from "./config";

/**
 * Pictures and connections only from this server: text a bot repeats from a web page or an email may hold a picture
 * address made to carry something away.
 */
const POLICY = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  // The speech model runs as WebAssembly. This allows that and no other way of making code.
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** Serves the built app. While developing there is none, and Vite serves it instead. */
export function addPages(app: Hono) {
  if (!existsSync(join(config.webDir, "index.html"))) return;
  app.use("/*", async (c, next) => {
    await next();
    if (c.req.path.startsWith("/api/")) return;
    c.header("Content-Security-Policy", POLICY);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cache-Control", c.req.path.startsWith("/assets/") && c.res.ok ? "public, max-age=31536000, immutable" : "no-cache");
  });
  app.get("/*", serveStatic({ root: config.webDir }));
}
