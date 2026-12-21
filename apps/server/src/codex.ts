import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { CodexAccount } from "@agentic-ops/shared";
import { Hono } from "hono";
import { requireOwner } from "./auth";
import { config } from "./config";
import type { Ops } from "./ops";

export const CODEX_ID = "codex";
const CODE_WAIT_MS = 30_000;
const SIGN_IN_LIFETIME_MS = 15 * 60_000;
const MODELS_EVERY_MS = 24 * 3_600_000;

const home = join(config.dataDir, "codex");
const catalogFile = join(home, "ops-models.json");
mkdirSync(home, { recursive: true, mode: 0o700 });

/** The published Codex, unmodified. It keeps its own login in its folder, and nothing in this server reads it. */
const [program, ...before] = config.codexBin ? [config.codexBin] : [process.execPath, createRequire(import.meta.url).resolve("@openai/codex/bin/codex.js")];
export const codexCommand = (args: string[]): [string, string[]] => [program!, [...before, ...args]];
export const codexEnv = { HOME: homedir(), PATH: process.env.PATH ?? "", CODEX_HOME: home };

/** Everything Codex could do on this server by itself. Bots act only through our own tools. */
const OFF = [
  "shell_tool", "unified_exec", "shell_snapshot", "view_image", "multi_agent", "apps", "plugins", "hooks", "browser_use", "computer_use", "in_app_browser",
  "image_generation", "goals", "sleep_tool", "tool_suggest", "skill_mcp_dependency_install", "model_catalog_lookup", "workspace_dependencies",
];
export const codexLimits = [
  ...OFF.flatMap((feature) => ["--disable", feature]),
  "--sandbox", "read-only",
  "-c", 'approval_policy="never"',
  "-c", `model_catalog_json=${JSON.stringify(catalogFile)}`,
  "-c", "skills.bundled.enabled=false",
  "-c", "skills.include_instructions=false",
  "-c", "include_permissions_instructions=false",
  "-c", "include_environment_context=false",
  "-c", "include_apps_instructions=false",
  "-c", "include_collaboration_mode_instructions=false",
  "-c", "project_doc_max_bytes=0",
  "-c", "analytics.enabled=false",
  "-c", "check_for_update_on_startup=false",
];

interface Model {
  slug: string;
  visibility: string;
  context_window: number;
  supported_reasoning_levels?: { effort: string }[];
}

const run = (args: string[]) =>
  new Promise<{ code: number; stdout: string }>((resolve, reject) => {
    const [command, all] = codexCommand(args);
    execFile(command, all, { env: codexEnv, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ code: error ? Number(error.code) : 0, stdout });
    });
  });

/**
 * Saves the list of models without the tools that Codex ties to a model: patching files on this server, and agents of
 * its own that the owner would not see. Ours are put in plain view, not behind a search.
 */
async function readModels(): Promise<Model[]> {
  const { code, stdout } = await run(["debug", "models"]);
  if (code !== 0) throw new Error("Codex did not list its models.");
  const catalog = JSON.parse(stdout) as { models: Model[] };
  const models = catalog.models.map((model) => ({ ...model, apply_patch_tool_type: null, supports_search_tool: false, experimental_supported_tools: [], shell_type: "disabled", multi_agent_version: "disabled" }));
  writeFileSync(catalogFile, JSON.stringify({ ...catalog, models }), { mode: 0o600 });
  return models;
}

const savedModel = (slug: string) => (JSON.parse(readFileSync(catalogFile, "utf8")) as { models: Model[] }).models.find((model) => model.slug === slug);

/** How many tokens a conversation with a model can hold. */
export const codexContext = (model: string): number => savedModel(model)?.context_window ?? 272_000;

/** Whether a model can be told to think this hard. */
export function codexThinks(model: string, effort: string): boolean {
  return savedModel(model)?.supported_reasoning_levels?.some((level) => level.effort === effort) ?? false;
}

export function createCodex(ops: Ops, onSignedIn: () => void) {
  let child: ChildProcess | null = null;
  const signedIn = async () => (await run(["login", "status"])).code === 0;
  const account = async (): Promise<CodexAccount> => ({ signedIn: await signedIn() });
  const cancel = () => {
    child?.kill();
    child = null;
  };

  /** Offers its models to bots while it is signed in, and takes them back when it is not. */
  async function refresh() {
    const known = ops.snap().aiProviders.find((provider) => provider.id === CODEX_ID);
    if (!(await signedIn())) {
      if (known) ops.emit({ type: "ai_provider_removed", id: CODEX_ID });
      return;
    }
    const models = (await readModels()).filter((model) => model.visibility === "list").map((model) => model.slug);
    if (JSON.stringify(known?.models) !== JSON.stringify(models)) ops.emit({ type: "ai_provider_upsert", provider: { id: CODEX_ID, kind: "codex", label: "ChatGPT plan", models, paid: false } });
  }

  /** Runs Codex's own sign-in, which prints a page to open and a code to type there. */
  function signIn(): Promise<{ link: string; code: string }> {
    cancel();
    const [command, args] = codexCommand(["login", "--device-auth"]);
    const attempt = (child = spawn(command, args, { env: codexEnv, stdio: ["ignore", "pipe", "pipe"] }));
    const expiry = setTimeout(() => attempt.kill(), SIGN_IN_LIFETIME_MS);
    let output = "";
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => {
        attempt.kill();
        reject(new Error("Codex did not give a sign-in code. Try again."));
      }, CODE_WAIT_MS);
      const read = (chunk: Buffer) => {
        output += stripVTControlCharacters(chunk.toString());
        const link = /https:\/\/auth\.openai\.com\/\S+/.exec(output)?.[0];
        const code = /^\s*([A-Z0-9]{4,}-[A-Z0-9]{4,})\s*$/m.exec(output)?.[1];
        if (link && code) resolve({ link, code });
      };
      attempt.stdout.on("data", read);
      attempt.stderr.on("data", read);
      attempt.once("error", reject);
      attempt.once("close", (status) => {
        clearTimeout(late);
        clearTimeout(expiry);
        if (child === attempt) child = null;
        reject(new Error(output.trim().split("\n").at(-1) || "The sign-in ended before it was finished."));
        if (status !== 0) return;
        ops.record("safety", "You", null, null, "Signed in to ChatGPT for Codex");
        refresh().then(onSignedIn, (error) => console.error("Could not read Codex's models:", error));
      });
    });
  }

  const look = () => void refresh().catch((error) => console.error("Could not look at Codex:", error));
  const timer = setInterval(look, MODELS_EVERY_MS);
  look();

  const routes = new Hono();
  routes.use(requireOwner);
  routes.get("/account", async (c) => c.json(await account()));
  routes.post("/sign-in", async (c) => {
    try {
      return c.json(await signIn());
    } catch (error) {
      return c.json({ error: (error as Error).message }, 422);
    }
  });
  routes.post("/cancel", (c) => {
    cancel();
    return c.json({ ok: true });
  });
  routes.post("/sign-out", async (c) => {
    cancel();
    await run(["logout"]);
    await refresh();
    ops.record("safety", "You", null, null, "Signed out of ChatGPT for Codex");
    return c.json(await account());
  });

  return {
    routes,
    refresh,
    close() {
      clearInterval(timer);
      cancel();
    },
  };
}
export type Codex = ReturnType<typeof createCodex>;
