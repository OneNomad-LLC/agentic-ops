import { posix } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { contentTypeOf, fileViewOf } from "@agentic-ops/shared";
import type { Context, Hono } from "hono";
import { requireOwner } from "./auth";
import type { Ops } from "./ops";
import type { Computers } from "./sandbox/computers";
import { SandboxError } from "@agentic-ops/sandbox";

/** A name that is safe in a folder and in a header, whatever the owner's file was called. */
export const safeName = (name: string) => posix.basename(name.replaceAll("\\", "/")).replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/^\.+/, "").slice(0, 120) || "file";

/**
 * What a bot made never runs as part of this app. A page may run its own scripts, but as if from another site, so it
 * has no way to the owner's session. A PDF is opened by the browser's own viewer, which such a policy would stop.
 */
export function fileHeaders(path: string, view: boolean): Record<string, string> {
  const kind = fileViewOf(path);
  const own = "frame-ancestors 'self'";
  const page = `sandbox allow-scripts; default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; form-action 'none'; ${own}`;
  const policy = kind === "pdf" ? own : kind === "page" ? page : `sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; ${own}`;
  return {
    "Content-Type": view ? contentTypeOf(path) : "application/octet-stream",
    "Content-Disposition": `${view ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(posix.basename(path))}`,
    "Content-Security-Policy": policy,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
}

/**
 * Files are read by a program inside the sandbox, never by this server, because a bot could have put a link
 * to one of the server's own files in the way.
 */
export function addFileRoutes(app: Hono, ops: Ops, computers: Computers) {
  const failed = (c: Context, error: unknown) => {
    if (error instanceof SandboxError) return c.json({ error: error.message }, 503);
    console.error("Could not reach a sandbox's files:", error);
    return c.json({ error: "Something went wrong on the server. Its log has the reason." }, 500);
  };

  app.use("/api/files/*", requireOwner);

  app.get("/api/files/:fileId", async (c) => {
    const file = ops.snap().files.find((entry) => entry.id === c.req.param("fileId"));
    if (!file) return c.json({ error: "That file is no longer there." }, 404);
    try {
      const path = posix.join("/workspace", file.path);
      const { code } = await computers.runIn(file, ["bash", "-c", '[ -f "$1" ] && [ -r "$1" ]', "look", path]);
      if (code !== 0) return c.json({ error: "That file is no longer there." }, 404);
      const output = new PassThrough();
      computers.runIn(file, ["cat", "--", path], { output }).catch((error) => output.destroy(error as Error));
      return c.body(Readable.toWeb(output) as ReadableStream, 200, { ...fileHeaders(file.path, c.req.query("view") !== undefined), "Cache-Control": "no-store" });
    } catch (error) {
      return failed(c, error);
    }
  });
}
