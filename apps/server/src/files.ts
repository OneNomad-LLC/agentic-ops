import { posix } from "node:path";
import type { Bot } from "@agentic-ops/shared";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { requireOwner } from "./auth";
import type { Ops } from "./ops";
import type { Computers, Folder } from "./sandbox/computers";
import { SandboxError } from "@agentic-ops/sandbox";

const MAX_UPLOAD = 100 * 1024 * 1024;

/** A name that is safe in a folder and in a header, whatever the owner's file was called. */
const safeName = (name: string) => posix.basename(name.replaceAll("\\", "/")).replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/^\.+/, "").slice(0, 120) || "file";

const folderOf = (bot: Bot, parent: Bot | undefined): Folder => {
  const owner = parent ?? bot;
  return { projectId: owner.projectId, botId: owner.kind === "agent" ? owner.id : null };
};

/**
 * Files are written and read by a program inside the sandbox, never by this server, because a bot could have put a link
 * to one of the server's own files in the way.
 */
export function addFileRoutes(app: Hono, ops: Ops, computers: Computers) {
  const failed = (c: Context, error: unknown) => {
    if (error instanceof SandboxError) return c.json({ error: error.message }, 503);
    console.error("Could not reach a sandbox's files:", error);
    return c.json({ error: "Something went wrong on the server. Its log has the reason." }, 500);
  };

  app.use("/api/files/*", requireOwner);

  app.post("/api/files/bot/:botId", bodyLimit({ maxSize: MAX_UPLOAD, onError: (c) => c.json({ error: "Files can be up to 100 MB." }, 413) }), async (c) => {
    const bot = ops.botById(c.req.param("botId"));
    const file = (await c.req.parseBody()).file;
    if (!bot || bot.kind === "director" || !(file instanceof File)) return c.json({ error: "There is nowhere to put that file." }, 400);
    // A name already taken gets a number, and nothing is ever replaced.
    const script = `mkdir -p uploads && cd uploads || exit 1
name=$1; base=\${name%.*}; ext=\${name##*.}; [ "$base" = "$name" ] && ext= || ext=.$ext
n=1; until ( set -C; : > "$name" ) 2>/dev/null; do n=$((n+1)); name="$base-$n$ext"; [ $n -gt 999 ] && exit 1; done
cat > "$name" && printf %s "uploads/$name"`;
    try {
      const { code, stdout, stderr } = await computers.runIn(folderOf(bot, ops.botById(bot.parentId)), ["bash", "-c", script, "upload", safeName(file.name)], {
        cwd: "/workspace",
        input: Buffer.from(await file.arrayBuffer()),
      });
      if (code !== 0) throw new Error(stderr);
      return c.json({ path: stdout.toString() });
    } catch (error) {
      return failed(c, error);
    }
  });

  app.get("/api/files/:fileId", async (c) => {
    const file = ops.snap().files.find((entry) => entry.id === c.req.param("fileId"));
    if (!file) return c.json({ error: "That file is no longer there." }, 404);
    try {
      const { code, stdout } = await computers.runIn(file, ["cat", "--", posix.join("/workspace", file.path)]);
      if (code !== 0) return c.json({ error: "That file is no longer there." }, 404);
      const name = encodeURIComponent(posix.basename(file.path));
      // Always a download: a page a bot wrote must not run as part of this app.
      return c.body(new Uint8Array(stdout), 200, {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${name}`,
        "X-Content-Type-Options": "nosniff",
      });
    } catch (error) {
      return failed(c, error);
    }
  });
}
