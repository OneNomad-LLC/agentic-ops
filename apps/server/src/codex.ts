import { execFile, spawn, type ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual, stripVTControlCharacters } from "node:util";
import { effortLevels, type PlanStatus, type SignInState } from "@agentic-ops/shared";
import { Hono } from "hono";
import { accountEnv, createAiAccounts, prepareHome, type Login } from "./ai-accounts";
import { requireOwner } from "./auth";
import { handOn, returnedSchema } from "./callback";
import { config } from "./config";
import type { Ops } from "./ops";

export const CODEX_ID = "codex";
const CODE_WAIT_MS = 30_000;
const SIGN_IN_LIFETIME_MS = 15 * 60_000;
const MODELS_EVERY_MS = 6 * 3_600_000;

const catalogFile = (id: string) => join(prepareHome("codex", id), "ops-models.json");

/** The published Codex, unmodified. */
const [program, ...before] = config.codexBin ? [config.codexBin] : [process.execPath, createRequire(import.meta.url).resolve("@openai/codex/bin/codex.js")];
export const codexCommand = (args: string[]): [string, string[]] => [program!, [...before, ...args]];

/** Everything Codex could do on this server by itself. Bots act only through our own tools. */
const OFF = [
  "shell_tool", "unified_exec", "shell_snapshot", "view_image", "multi_agent", "apps", "plugins", "hooks", "browser_use", "computer_use", "in_app_browser",
  "image_generation", "goals", "sleep_tool", "tool_suggest", "skill_mcp_dependency_install", "model_catalog_lookup", "workspace_dependencies",
];
export const codexLimits = (account: string) => [
  ...OFF.flatMap((feature) => ["--disable", feature]),
  "--sandbox", "read-only",
  "-c", 'approval_policy="never"',
  "-c", `model_catalog_json=${JSON.stringify(catalogFile(account))}`,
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

const run = (id: string, args: string[]) =>
  new Promise<{ code: number; stdout: string }>((resolve, reject) => {
    const [command, all] = codexCommand(args);
    execFile(command, all, { env: accountEnv("codex", id), timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ code: error ? Number(error.code) : 0, stdout });
    });
  });

/** What each account can use, as saved in its folder. */
const catalogs = new Map<string, Model[]>();
function modelsOf(id: string): Model[] {
  let models = catalogs.get(id);
  if (!models) {
    try {
      models = (JSON.parse(readFileSync(catalogFile(id), "utf8")) as { models: Model[] }).models;
    } catch {
      return [];
    }
    catalogs.set(id, models);
  }
  return models;
}
export const codexModels = (id: string): string[] => modelsOf(id).filter((model) => model.visibility === "list").map((model) => model.slug);

/**
 * Saves the list of models without the tools that Codex ties to a model: patching files on this server, and agents of
 * its own that the owner would not see. Ours are put in plain view, not behind a search.
 */
async function readModels(id: string): Promise<void> {
  const { code, stdout } = await run(id, ["debug", "models"]);
  if (code !== 0) throw new Error("Codex did not list its models.");
  const catalog = JSON.parse(stdout) as { models: Model[] };
  const models = catalog.models.map((model) => ({ ...model, apply_patch_tool_type: null, supports_search_tool: false, experimental_supported_tools: [], shell_type: "disabled", multi_agent_version: "disabled" }));
  writeFileSync(catalogFile(id), JSON.stringify({ ...catalog, models }), { mode: 0o600 });
  catalogs.set(id, models);
}

const savedModel = (id: string, slug: string) => modelsOf(id).find((model) => model.slug === slug);

/** How many tokens a conversation with a model can hold. */
export const codexContext = (account: string, model: string): number => savedModel(account, model)?.context_window ?? 272_000;

/** Whether a model can be told to think this hard. */
export function codexThinks(account: string, model: string, effort: string): boolean {
  return savedModel(account, model)?.supported_reasoning_levels?.some((level) => level.effort === effort) ?? false;
}

interface Window {
  usedPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

interface AppServerLine {
  id?: number;
  method?: string;
  result?: {
    authUrl?: string;
    account?: { email?: string | null; planType?: string; workspaceName?: string | null } | null;
    rateLimits?: { primary: Window | null; secondary: Window | null };
  };
  params?: { success?: boolean; error?: string };
  error?: { message?: string };
}

function readLine(line: string): AppServerLine {
  try {
    return JSON.parse(line) as AppServerLine;
  } catch {
    return {};
  }
}

const HELLO = { id: 1, method: "initialize", params: { clientInfo: { name: "agentic-ops", title: "Agentic Ops", version: "1" } } };

/** Asks Codex one thing about an account, without a model turn. Null when it cannot say. */
function ask(id: string, method: string, params?: object): Promise<AppServerLine["result"] | null> {
  return new Promise((resolve) => {
    const [command, all] = codexCommand(["app-server"]);
    const child = spawn(command, all, { env: accountEnv("codex", id), stdio: ["pipe", "pipe", "ignore"], timeout: CODE_WAIT_MS });
    const say = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.stdin.on("error", () => {});
    child.once("error", () => resolve(null));
    child.once("close", () => resolve(null));
    createInterface({ input: child.stdout }).on("line", (text) => {
      const line = readLine(text);
      if (line.id === 1) {
        say({ method: "initialized" });
        say({ id: 2, method, params });
      }
      if (line.id !== 2) return;
      resolve(line.result ?? null);
      child.kill();
    });
    say(HELLO);
  });
}

/** How much of a ChatGPT plan is gone. */
export async function readCodexPlan(id: string): Promise<PlanStatus | null> {
  const { primary, secondary } = (await ask(id, "account/rateLimits/read"))?.rateLimits ?? {};
  const windows = [primary, secondary].filter((window) => window != null);
  const long = (window: Window) => (window.windowDurationMins ?? 0) > 24 * 60;
  const at = (window: Window | undefined) => (window?.resetsAt ? new Date(window.resetsAt * 1000).toISOString() : null);
  const week = windows.find(long);
  const session = windows.find((window) => !long(window));
  const weekResetsAt = at(week);
  if (!week || !weekResetsAt) return null;
  return { weekPct: week.usedPercent, weekResetsAt, sessionPct: session?.usedPercent ?? 0, sessionResetsAt: at(session), readAt: new Date().toISOString() };
}

async function readLogin(id: string): Promise<Login> {
  prepareHome("codex", id);
  if ((await run(id, ["login", "status"])).code !== 0) return { signedIn: false, email: null, plan: null, identity: null };
  const account = (await ask(id, "account/read", { refreshToken: false }))?.account;
  const email = account?.email ?? null;
  return { signedIn: true, email, plan: account?.planType ?? null, identity: email && `${email} ${account?.workspaceName ?? ""} ${account?.planType ?? ""}` };
}

/** Waits for Codex to say how to sign in, and stops it if it does not. */
function withLimit<T>(start: (resolve: (value: T) => void, reject: (error: Error) => void) => void, attempt: ChildProcess): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const late = setTimeout(() => {
      reject(new Error("Codex did not say how to sign in. Try again."));
      attempt.kill();
    }, CODE_WAIT_MS);
    start((value) => (clearTimeout(late), resolve(value)), (error) => (clearTimeout(late), reject(error)));
  });
}

export function createCodex(ops: Ops, onSignedIn: () => void) {
  let child: ChildProcess | null = null;
  const accounts = createAiAccounts(ops, "codex", { read: readLogin, signOut: async (id) => void (await run(id, ["logout"])) });
  /** Where the owner approves a sign-in that brings them back by itself. */
  let link: string | null = null;
  let problem: string | undefined;
  const state = (): SignInState => ({ waiting: child !== null, problem });
  const cancel = () => {
    const attempt = child;
    child = link = null;
    attempt?.kill();
  };

  /** Offers the models of every account that is signed in, and takes them back when none is. */
  async function refresh() {
    await accounts.look();
    const usable = ops.snap().aiAccounts.filter((account) => account.kind === "codex" && account.signedIn);
    for (const { id } of usable) await readModels(id);
    publish(usable.map(({ id }) => id));
  }

  function publish(ids: string[]) {
    const known = ops.snap().aiProviders.find((provider) => provider.id === CODEX_ID);
    const models = [...new Set(ids.flatMap(codexModels))];
    if (ids.length === 0) {
      if (known) ops.emit({ type: "ai_provider_removed", id: CODEX_ID });
      return;
    }
    const efforts = Object.fromEntries(models.map((model) => [model, effortLevels.filter((level) => ids.some((id) => codexThinks(id, model, level)))]));
    if (!isDeepStrictEqual([known?.models, known?.efforts], [models, efforts])) ops.emit({ type: "ai_provider_upsert", provider: { id: CODEX_ID, kind: "codex", label: "ChatGPT plan", models, efforts, paid: false } });
  }

  /** Notes how a sign-in ended, if it is still the one that matters. */
  async function ended(id: string, attempt: ChildProcess, failure: string | null) {
    const reason = failure ?? (await accounts.adopt(id).catch((error: Error) => error.message));
    if (reason === null) {
      ops.record("safety", "You", null, null, `Signed in to ChatGPT for Codex as ${accounts.find(id)?.email ?? "the owner"}`);
      refresh().then(onSignedIn, (error) => console.error("Could not read Codex's models:", error));
    } else accounts.abandon(id);
    if (child !== attempt) return;
    child = link = null;
    problem = reason ?? undefined;
  }

  function begin(id: string, args: string[]) {
    cancel();
    problem = undefined;
    prepareHome("codex", id);
    const [command, all] = codexCommand(args);
    const attempt = (child = spawn(command, all, { env: accountEnv("codex", id), stdio: "pipe" }));
    attempt.stdin.on("error", () => {});
    const expiry = setTimeout(() => attempt.kill(), SIGN_IN_LIFETIME_MS);
    attempt.once("close", () => clearTimeout(expiry));
    return attempt;
  }

  /** Has Codex wait for the owner to come back from OpenAI's page by themselves. */
  function signIn(id = CODEX_ID): Promise<{ link: string }> {
    const attempt = begin(id, ["app-server"]);
    const say = (message: object) => attempt.stdin.write(`${JSON.stringify(message)}\n`);
    let over = false;
    return withLimit((resolve, reject) => {
      const finish = (reason: string | null) => {
        if (over) return;
        over = true;
        reject(new Error(reason ?? "Codex is signed in already."));
        void ended(id, attempt, reason);
        attempt.kill();
      };
      createInterface({ input: attempt.stdout }).on("line", (line) => {
        const { id: answers, method, result, params, error } = readLine(line);
        if (error) finish(error.message ?? "Codex could not start the sign-in.");
        if (answers === 1) {
          say({ method: "initialized" });
          say({ id: 2, method: "account/login/start", params: { type: "chatgpt" } });
        }
        if (answers === 2 && result?.authUrl) resolve({ link: (link = result.authUrl) });
        if (method === "account/login/completed") finish(params?.success ? null : (params?.error ?? "OpenAI did not approve the sign-in."));
      });
      attempt.once("error", (error) => finish(error.message));
      attempt.once("close", () => finish("The sign-in ended before it was finished."));
      say(HELLO);
    }, attempt);
  }

  /** For a browser that cannot be sent back to Codex: it gives a code to type on OpenAI's page. */
  function signInByCode(id = CODEX_ID): Promise<{ link: string; code: string }> {
    const attempt = begin(id, ["login", "--device-auth"]);
    let output = "";
    return withLimit((resolve, reject) => {
      const read = (chunk: Buffer) => {
        output += stripVTControlCharacters(chunk.toString());
        const page = /https:\/\/auth\.openai\.com\/\S+/.exec(output)?.[0];
        const code = /^\s*([A-Z0-9]{4,}-[A-Z0-9]{4,})\s*$/m.exec(output)?.[1];
        if (page && code) resolve({ link: page, code });
      };
      attempt.stdout.on("data", read);
      attempt.stderr.on("data", read);
      attempt.once("error", reject);
      attempt.once("close", (status) => {
        const reason = output.trim().split("\n").at(-1) || "The sign-in ended before it was finished.";
        reject(new Error(reason));
        void ended(id, attempt, status === 0 ? null : reason);
      });
    }, attempt);
  }

  const look = () => void refresh().then(onSignedIn).catch((error) => console.error("Could not look at Codex:", error));
  const timer = setInterval(look, MODELS_EVERY_MS);
  look();

  const routes = new Hono();
  routes.use(requireOwner);
  routes.get("/account", async (c) => {
    if (!child) await accounts.look();
    return c.json(state());
  });
  routes.post("/sign-in", async (c) => {
    const { byCode, account } = (await c.req.json().catch(() => ({}))) as { byCode?: unknown; account?: unknown };
    const id = accounts.place(account);
    if (!id) return c.json({ error: "That account is not there any more." }, 422);
    try {
      return c.json(await (byCode === true ? signInByCode(id) : signIn(id)));
    } catch (error) {
      return c.json({ error: (error as Error).message }, 422);
    }
  });
  routes.post("/callback", async (c) => {
    const body = returnedSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success || !link || !(await handOn(link, body.data.query))) return c.json({ error: "That sign-in did not work. Start again." }, 422);
    return c.json({ ok: true });
  });
  routes.post("/cancel", (c) => {
    cancel();
    return c.json({ ok: true });
  });
  routes.post("/sign-out", async (c) => {
    const { account } = (await c.req.json().catch(() => ({}))) as { account?: unknown };
    const known = accounts.find(String(account));
    if (!known) return c.json({ error: "That account is not there any more." }, 422);
    cancel();
    await accounts.remove(known.id);
    catalogs.delete(known.id);
    publish(ops.snap().aiAccounts.filter((entry) => entry.kind === "codex" && entry.signedIn).map(({ id }) => id));
    ops.record("safety", "You", null, null, `Signed out of ChatGPT for Codex${known.email ? ` as ${known.email}` : ""}`);
    return c.json(state());
  });

  return {
    routes,
    refresh,
    state,
    signIn,
    cancel,
    close() {
      clearInterval(timer);
      cancel();
    },
  };
}
export type Codex = ReturnType<typeof createCodex>;
