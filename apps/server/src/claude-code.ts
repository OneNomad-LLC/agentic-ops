import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual, promisify } from "node:util";
import { effortLevels, isNewer, newestClaude, newestFirst, type Efforts } from "@agentic-ops/shared";
import { accountEnv } from "./ai-accounts";
import { config } from "./config";
import { TEMPLATES } from "./initial";
import type { Ops } from "./ops";

const run = promisify(execFile);
const LOOK_EVERY_MS = 6 * 3_600_000;
const INSTALL_WITHIN_MS = 15 * 60_000;
const PACKAGE = "@anthropic-ai/claude-code";
const VERSION = /^\d+\.\d+\.\d+$/;

/** Versions this server fetched itself, each in a folder of its own. Only one that passed the check has its plain name. */
const folder = join(config.dataDir, "claude-code");
const binIn = (dir: string) => join(dir, "node_modules/.bin/claude");
const fetched = () =>
  (existsSync(folder) ? readdirSync(folder) : [])
    .filter((name) => VERSION.test(name) && existsSync(binIn(join(folder, name))))
    .sort((a, b) => (isNewer(a, b) ? -1 : 1));

let own: string | null = config.keepClaude ? (fetched()[0] ?? null) : null;

/** The published Claude Code, unmodified: the one installed with the server, or a newer one it fetched since. */
export const claudeBin = () => (own ? binIn(join(folder, own)) : config.claudeBin);

const versionOf = async (bin: string) => (await run(bin, ["--version"], { timeout: 30_000 })).stdout.split(" ")[0] ?? "";

/** Asks Claude Code one thing about an account, without a model turn. */
export function askClaude<T>(account: string, request: object): Promise<T> {
  return new Promise((resolve, reject) => {
    const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--setting-sources", "", "--strict-mcp-config", "--tools", "", "--no-session-persistence"];
    const child = spawn(claudeBin(), args, { env: accountEnv("claude", account), stdio: ["pipe", "pipe", "ignore"], timeout: 30_000 });
    child.once("error", reject);
    child.once("close", () => reject(new Error("Claude Code gave no answer.")));
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        const reply = JSON.parse(line) as { type?: string; response?: { response?: T; error?: string } };
        if (reply.type !== "control_response") return;
        if (reply.response?.response) resolve(reply.response.response);
        else reject(new Error(reply.response?.error ?? "Claude Code gave no answer."));
        child.stdin.end();
      } catch {
        // Anything else it prints is of no interest here.
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: "ask", request })}\n`);
  });
}

/** The models an account can use and how hard each can think, by Claude Code's own list. */
export async function readClaudeModels(account: string): Promise<Efforts> {
  const { models = [] } = await askClaude<{ models?: { value: string; resolvedModel?: string; supportedEffortLevels?: string[] }[] }>(account, { subtype: "initialize" });
  const listed = models.map(({ value, resolvedModel, supportedEffortLevels = [] }) => [resolvedModel ?? value, effortLevels.filter((level) => supportedEffortLevels.includes(level))] as const);
  return Object.fromEntries(listed.filter(([model]) => /^claude-[a-z0-9-]+$/.test(model)));
}

interface Options {
  keep?: boolean;
  read?(account: string): Promise<Efforts>;
  latest?(): Promise<string>;
  install?(version: string, dir: string): Promise<void>;
  /** Why a version must not be used, or null. */
  check?(bin: string): Promise<string | null>;
}

async function latestVersion(): Promise<string> {
  const reply = await fetch(`https://registry.npmjs.org/${PACKAGE}/latest`, { signal: AbortSignal.timeout(20_000) });
  if (!reply.ok) throw new Error(`npm answered with an error (${reply.status}).`);
  return ((await reply.json()) as { version: string }).version;
}

async function installVersion(version: string, dir: string) {
  await run("npm", ["install", "--prefix", dir, "--no-audit", "--no-fund", "--no-package-lock", "--loglevel=error", `${PACKAGE}@${version}`], { timeout: INSTALL_WITHIN_MS });
}

/**
 * Keeps the list of Claude models up to date. The list comes with Claude Code, so a new model needs a new Claude Code.
 * One is only used once it has shown that bots still get nothing but the tools they are given.
 */
export function createClaudeModels(ops: Ops, onChange: () => unknown, options: Options = {}) {
  const { keep = config.keepClaude, read = readClaudeModels, latest = latestVersion, install = installVersion } = options;
  const check = options.check ?? (async (bin: string) => (await import("./claude-check")).checkClaude(bin));
  const refused = new Set<string>();
  let going: Promise<void> | null = null;

  async function update() {
    const base = await versionOf(config.claudeBin);
    // An update of the server may have brought a newer one than it fetched before.
    if (own && !isNewer(own, base)) own = null;
    const current = own ?? base;
    const version = await latest();
    if (!VERSION.test(version) || !isNewer(version, current) || refused.has(version)) return;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const trial = join(folder, `${version}.new`);
    try {
      rmSync(trial, { recursive: true, force: true });
      mkdirSync(trial);
      await install(version, trial);
      const problem = await check(binIn(trial));
      if (problem) {
        refused.add(version);
        return ops.record("safety", "Agentic Ops", null, null, `Claude Code ${version} is out, but ${current} stays in use. ${problem}`);
      }
      rmSync(join(folder, version), { recursive: true, force: true });
      renameSync(trial, join(folder, version));
    } finally {
      rmSync(trial, { recursive: true, force: true });
    }
    own = version;
    ops.record("safety", "Agentic Ops", null, null, `Updated Claude Code from ${current} to ${version}`);
    // Turns that are under way may still run on the one before.
    for (const old of fetched().filter((name) => name !== version && name !== current)) rmSync(join(folder, old), { recursive: true, force: true });
  }

  async function readAll() {
    const accounts = ops.snap().aiAccounts.filter(({ kind, signedIn }) => kind === "claude" && signedIn).map(({ id }) => id);
    const efforts: Efforts = {};
    for (const id of accounts.length ? accounts : ["claude"]) Object.assign(efforts, await read(id));
    const models = newestFirst(Object.keys(efforts));
    const { claudeModels, claudeEfforts } = ops.snap();
    if (models.length === 0 || isDeepStrictEqual([models, efforts], [claudeModels, claudeEfforts])) return;
    ops.emit({ type: "claude_models", models, efforts });
    if (isDeepStrictEqual(models, claudeModels)) return;
    // The templates that came with the app keep up. The owner's own say what the owner chose.
    for (const { id, model } of TEMPLATES) {
      const template = ops.snap().templates.find((entry) => entry.id === id);
      const newest = newestClaude(models, model);
      if (template && template.model !== newest) ops.emit({ type: "template_upsert", template: { ...template, model: newest } });
    }
    await onChange();
  }

  const refresh = () =>
    (going ??= (async () => {
      // The list of the one in use first, because fetching another takes a while.
      await readAll();
      const before = own;
      if (keep) await update();
      if (own !== before) await readAll();
    })()
      .catch((error: Error) => console.error("Could not bring the Claude models up to date:", error.message))
      .finally(() => (going = null)));

  const timer = setInterval(() => void refresh(), LOOK_EVERY_MS).unref();
  return { refresh, close: () => clearInterval(timer) };
}
