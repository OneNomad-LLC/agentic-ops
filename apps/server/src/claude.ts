import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ClaudeAccount } from "@agentic-ops/shared";
import { Hono } from "hono";
import { z } from "zod";
import { requireOwner } from "./auth";
import { createNotedBrowser, handOn, returnedSchema } from "./callback";
import { config } from "./config";

const LINK_WAIT_MS = 20_000;
const BROWSER_WAIT_MS = 3000;
const CODE_WAIT_MS = 30_000;
const SIGN_IN_LIFETIME_MS = 10 * 60_000;
/** The page that shows a code. The other one, which sends the owner back, is only given to a browser. */
const CODE_LINK = /https:\/\/(?:claude\.ai|claude\.com|platform\.claude\.com)\/\S+/;

/** Something the owner can act on, with a message fit to show them. */
class ClaudeError extends Error {}

interface SignIn {
  child: ChildProcess;
  /** Approving here brings the owner back to Claude Code by itself. Null if it gave none. */
  link: Promise<string | null>;
  /** Approving here shows a code to paste. */
  codeLink: Promise<string>;
  /** Null once signed in, or the reason it failed. */
  finished: Promise<string | null>;
}

const configDir = join(config.dataDir, "claude");
mkdirSync(configDir, { recursive: true, mode: 0o700 });

/**
 * Claude Code keeps its own login here and nothing in this server reads it. The environment is built from scratch so a
 * key set for the server is never used by accident.
 */
export const claudeEnv = {
  HOME: homedir(),
  PATH: process.env.PATH ?? "",
  CLAUDE_CONFIG_DIR: configDir,
};

function readStatus(): Promise<Omit<ClaudeAccount, "waiting">> {
  return new Promise((resolve, reject) => {
    execFile(config.claudeBin, ["auth", "status"], { env: claudeEnv, timeout: 15_000 }, (error, stdout) => {
      if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return resolve({ installed: false, signedIn: false });
      try {
        // It exits with 1 when signed out, and still prints the status.
        const status = JSON.parse(stdout) as { loggedIn?: boolean; email?: string; subscriptionType?: string };
        resolve({ installed: true, signedIn: status.loggedIn === true, email: status.email, plan: status.subscriptionType });
      } catch {
        reject(error ?? new Error("Claude Code gave a status that could not be read."));
      }
    });
  });
}

const withTimeout = <T>(promise: Promise<T>, ms: number, message: string) => {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new ClaudeError(message)), ms)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

/** Runs Claude Code's own login, which waits for the owner to come back from Claude or for a code from there. */
export function beginSignIn(): SignIn {
  const browser = createNotedBrowser();
  const child = spawn(config.claudeBin, ["auth", "login", "--claudeai"], { env: { ...claudeEnv, BROWSER: browser.command }, stdio: "pipe" });
  const expiry = setTimeout(() => child.kill(), SIGN_IN_LIFETIME_MS);
  let output = "";
  let problems = "";
  child.stdin.on("error", () => {});
  child.stderr.on("data", (chunk: Buffer) => (problems += chunk));

  const finished = new Promise<string | null>((resolve) => {
    child.once("error", (error) => resolve(error.message));
    child.once("close", (code) => {
      clearTimeout(expiry);
      browser.remove();
      resolve(code === 0 ? null : problems.trim().split("\n").at(-1) || "The sign-in ended before it was finished.");
    });
  });
  const codeLink = new Promise<string>((resolve, reject) => {
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk;
      // The prompt follows the link, so by then the link has arrived whole.
      const found = output.includes("Paste code") && output.match(CODE_LINK)?.[0];
      if (found) resolve(found);
    });
    void finished.then((problem) => reject(new ClaudeError(problem ?? "Claude Code is already signed in.")));
  });
  codeLink.catch(() => {});
  const link = codeLink.then(() => browser.link(BROWSER_WAIT_MS), () => null);
  return { child, link, codeLink, finished };
}

export function createClaudeRoutes(record: (text: string) => void, onSignedIn: () => void) {
  const routes = new Hono();
  let current: SignIn | null = null;
  let problem: string | undefined;
  const account = async (): Promise<ClaudeAccount> => ({ ...(await readStatus()), waiting: current !== null, problem });
  const cancel = () => {
    current?.child.kill();
    current = null;
  };

  routes.use(requireOwner);
  routes.onError((error, c) => {
    if (error instanceof ClaudeError) return c.json({ error: error.message }, 422);
    console.error(error);
    return c.json({ error: "Something went wrong on the server. Its log has the reason." }, 500);
  });

  routes.get("/account", async (c) => c.json(await account()));

  routes.post("/sign-in", async (c) => {
    if (!(await readStatus()).installed) throw new ClaudeError("Claude Code is not installed on the server.");
    cancel();
    const attempt = (current = beginSignIn());
    problem = undefined;
    void attempt.finished.then((reason) => {
      if (reason === null) {
        record("Signed in to Claude");
        onSignedIn();
      }
      if (current !== attempt) return;
      current = null;
      problem = reason ?? undefined;
    });
    try {
      const codeLink = await withTimeout(attempt.codeLink, LINK_WAIT_MS, "Claude did not give a sign-in link. Try again.");
      return c.json({ link: await attempt.link, codeLink });
    } catch (error) {
      attempt.child.kill();
      throw error;
    }
  });

  routes.post("/callback", async (c) => {
    const body = returnedSchema.safeParse(await c.req.json().catch(() => null));
    const link = await current?.link;
    if (!body.success || !link || !(await handOn(link, body.data.query))) throw new ClaudeError("That sign-in did not work. Start again.");
    return c.json({ ok: true });
  });

  routes.post("/code", async (c) => {
    const body = z.object({ code: z.string().trim().regex(/^[\x21-\x7e]{1,2000}$/) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ClaudeError("That does not look like a code from Claude.");
    if (!current) throw new ClaudeError("That sign-in has ended. Start again.");
    const attempt = current;
    attempt.child.stdin?.write(`${body.data.code}\n`);
    const failure = await withTimeout(attempt.finished, CODE_WAIT_MS, "Claude did not answer. Try again.").catch((error) => {
      attempt.child.kill();
      throw error;
    });
    if (failure !== null) throw new ClaudeError(failure);
    return c.json(await account());
  });

  routes.post("/cancel", (c) => {
    cancel();
    return c.json({ ok: true });
  });

  routes.post("/sign-out", async (c) => {
    cancel();
    await new Promise<void>((resolve, reject) =>
      execFile(config.claudeBin, ["auth", "logout"], { env: claudeEnv, timeout: 15_000 }, (error) => (error ? reject(error) : resolve())),
    );
    record("Signed out of Claude");
    return c.json(await account());
  });

  return { routes, close: cancel };
}
