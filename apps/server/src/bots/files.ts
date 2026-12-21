import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import type { Bot, FileEntry } from "@agentic-ops/shared";
import type { Ops } from "../ops";
import type { Computers } from "../sandbox/computers";

const SKIP = new Set(["node_modules", "dist", "build", "target", "vendor", "__pycache__"]);
const MAX_LISTED = 500;
const MAX_VISITED = 20_000;

interface Found {
  path: string;
  size: number;
  changedAt: Date;
}

/** Links are never followed, because a bot could point one at the server's own files. */
async function listHere(root: string): Promise<Found[]> {
  const found: Found[] = [];
  const folders = [root];
  let visited = 0;
  for (let folder = folders.pop(); folder && visited < MAX_VISITED; folder = folders.pop()) {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      visited += 1;
      if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) folders.push(path);
      if (!entry.isFile()) continue;
      const info = await lstat(path).catch(() => null);
      if (info) found.push({ path: relative(root, path), size: info.size, changedAt: info.mtime });
    }
  }
  return found;
}

/** The same for a folder on the owner's machine, listed by a program in the sandbox there. */
async function listThere(computers: Computers, botId: string): Promise<Found[]> {
  const skipped = [...SKIP].flatMap((name) => ["-o", "-name", name]);
  const find = ["find", ".", "-mindepth", "1", "(", "-name", ".*", ...skipped, ")", "-prune", "-o", "-type", "f", "-printf", "%T@ %s %P\\0"];
  const { stdout } = await computers.run(botId, ["bash", "-c", `"$@" 2>/dev/null | head -z -n ${MAX_VISITED}`, "find", ...find], { cwd: "/workspace" });
  return stdout
    .toString()
    .split("\0")
    .flatMap((line) => {
      const [, changed, size, path] = /^([\d.]+) (\d+) (.+)$/s.exec(line) ?? [];
      return path ? [{ path, size: Number(size), changedAt: new Date(Number(changed) * 1000) }] : [];
    });
}

/** Brings the file list of the bot's folder up to date after a turn that began at `since`. */
export async function recordFiles(ops: Ops, bot: Bot, computers: Computers, since: Date) {
  const workspace = computers.workspaceOf(bot.id);
  const found = workspace === null ? await listThere(computers, bot.id) : await listHere(workspace);
  const newest = found.sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime()).slice(0, MAX_LISTED);
  const shelf = { projectId: bot.projectId, botId: bot.kind === "agent" ? bot.id : null };
  const known = new Map(
    ops.snap().files.filter((file) => file.projectId === shelf.projectId && file.botId === shelf.botId).map((file) => [file.path, file]),
  );
  const changed: FileEntry[] = [];
  for (const { path, size, changedAt } of newest) {
    const before = known.get(path);
    known.delete(path);
    const updatedAt = changedAt.toISOString();
    if (before?.updatedAt === updatedAt && before.sizeBytes === size) continue;
    const id = `fl_${createHash("sha256").update(JSON.stringify([shelf, path])).digest("hex").slice(0, 16)}`;
    changed.push({ id, ...shelf, path, sizeBytes: size, byId: changedAt >= since ? bot.id : (before?.byId ?? null), updatedAt });
  }
  ops.emit(
    ...changed.map((file) => ({ type: "file_upsert" as const, file })),
    ...[...known.values()].map((file) => ({ type: "file_removed" as const, id: file.id })),
  );
}
