import { execFile } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Bot } from "@agentic-ops/shared";
import { ToolError } from "../bots/tools/tool";
import type { Computers } from "../sandbox/computers";

const exec = promisify(execFile);
const MAX_BUNDLE = 2 * 1024 * 1024 * 1024;

/** Where a repository lives, and the header that opens it. */
export interface Remote {
  url: string;
  authorization?: string;
}

/**
 * Git with none of the server's own settings. The token goes in by environment, so it is in no argument list and no
 * file, and hooks are off because the contents came from a bot.
 */
async function git(cwd: string, args: string[], remote?: Remote) {
  const settings: [string, string][] = [
    ["core.hooksPath", "/dev/null"],
    ["transfer.fsckObjects", "true"],
    ["protocol.ext.allow", "never"],
    ...(remote?.authorization ? [[`http.${remote.url}.extraHeader`, `Authorization: ${remote.authorization}`] as [string, string]] : []),
  ];
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_COUNT: String(settings.length) };
  settings.forEach(([key, value], i) => Object.assign(env, { [`GIT_CONFIG_KEY_${i}`]: key, [`GIT_CONFIG_VALUE_${i}`]: value }));
  try {
    return (await exec("git", args, { cwd, env, timeout: 10 * 60_000, maxBuffer: 16 * 1024 * 1024 })).stdout;
  } catch (error) {
    const said = String((error as { stderr?: string }).stderr ?? (error as Error).message).trim();
    throw new ToolError(`Git said: ${said.split("\n").slice(-4).join("\n")}`);
  }
}

async function withFolder<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "agentic-ops-git-"));
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Brings a repository into the bot's computer, or updates origin/* in a copy that is there. The token stays here. */
export function pull(computers: Computers, bot: Bot, remote: Remote, path: string, signal: AbortSignal): Promise<string> {
  return withFolder(async (folder) => {
    await git(folder, ["clone", "--quiet", "--mirror", remote.url, "repo"], remote);
    const repo = join(folder, "repo");
    const branch = (await git(repo, ["symbolic-ref", "--short", "HEAD"])).trim();
    if (!(await git(repo, ["for-each-ref", "--count=1"])).trim()) throw new ToolError("That repository is empty.");
    await git(repo, ["bundle", "create", "--quiet", join(folder, "bundle"), "--branches", "--tags"]);
    const script = `set -e
url=$1; branch=$2; path=$3
bundle=$(mktemp); trap 'rm -f "$bundle"' EXIT; cat > "$bundle"
if [ -e "$path/.git" ]; then
  git -C "$path" fetch --quiet --prune "$bundle" '+refs/heads/*:refs/remotes/origin/*' '+refs/tags/*:refs/tags/*'
  echo "Updated origin in $path."
else
  git clone --quiet --branch "$branch" "$bundle" "$path"
  git -C "$path" remote set-url origin "$url"
  echo "Cloned into $path, on $branch."
fi`;
    const { code, stdout, stderr } = await computers.run(bot.id, ["bash", "-c", script, "pull", remote.url, branch, path], {
      cwd: "/workspace",
      input: createReadStream(join(folder, "bundle")),
      signal,
    });
    if (code !== 0) throw new ToolError(stderr.trim() || "The repository could not be put on your computer.");
    return stdout.toString().trim();
  });
}

/** Pushes one branch from the bot's computer. Only what is committed on it leaves. */
export function push(computers: Computers, bot: Bot, remote: Remote, path: string, branch: string, signal: AbortSignal): Promise<string> {
  return withFolder(async (folder) => {
    const file = join(folder, "bundle");
    const { code, stderr } = await computers.run(bot.id, ["git", "-C", path, "bundle", "create", "--quiet", "-", `refs/heads/${branch}`], {
      cwd: "/workspace",
      output: createWriteStream(file, { mode: 0o600 }),
      outputLimit: MAX_BUNDLE,
      signal,
    });
    if (code !== 0) throw new ToolError(stderr.trim() || "That branch could not be read.");
    await git(folder, ["init", "--quiet", "--bare", "repo"]);
    const repo = join(folder, "repo");
    await git(repo, ["fetch", "--quiet", file, `refs/heads/${branch}:refs/heads/${branch}`]);
    await git(repo, ["push", "--quiet", remote.url, `refs/heads/${branch}:refs/heads/${branch}`], remote);
    return (await git(repo, ["rev-parse", "--short", `refs/heads/${branch}`])).trim();
  });
}
