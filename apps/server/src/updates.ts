import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isNewer, type UpdateProgress, type UpdateStatus } from "@agentic-ops/shared";
import { Hono } from "hono";
import { requireOwner } from "./auth";
import { config } from "./config";
import { nowIso, type Ops } from "./ops";

const CHECK_EVERY_MS = 6 * 3_600_000;
const LOOK_EVERY_MS = 60_000;
/** Work goes on for as long as this before an automatic update stops waiting for a quiet moment. */
const WAIT_AT_MOST_MS = 24 * 3_600_000;
/** A failure before there was a version, such as GitHub being away, counts for this long. */
const FORGET_MS = 3_600_000;
/** The part that installs starts at once. After this long it is not coming. */
const START_WITHIN_MS = 2 * 60_000;

export interface Release {
  version: string;
  link: string;
}

/** The latest release that is published on GitHub, or null when there is none. */
export async function latestRelease(repository = config.repository, api = "https://api.github.com"): Promise<Release | null> {
  const reply = await fetch(`${api}/repos/${repository}/releases/latest`, { headers: { accept: "application/vnd.github+json", "user-agent": "agentic-ops" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (reply?.status === 404) return null;
  if (!reply?.ok) throw new Error(reply?.status === 403 || reply?.status === 429 ? "GitHub is answering too many questions right now. Try again in an hour." : "GitHub could not be reached.");
  const { tag_name: tag } = (await reply.json()) as { tag_name?: string };
  if (!tag || !/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error("The latest release has no version this app can read.");
  return { version: tag.slice(1), link: `https://github.com/${repository}/releases/tag/${tag}` };
}

interface Options {
  find?(): Promise<Release | null>;
  current?: string;
  /** Where the installer says how it is going. Null when this copy was not set up by it. */
  stateDir?: string | null;
  dataDir?: string;
}

/**
 * New versions of the server. It runs without the rights to replace itself, so it only leaves a request. A service of
 * the installer's sees that, finds the release itself and installs it. See infra/server/agentic-ops.
 */
export function createUpdates(ops: Ops, { find = latestRelease, current = config.version, stateDir = config.updateDir, dataDir = config.dataDir }: Options = {}) {
  const request = join(dataDir, "update-request");
  const lastRun = join(dataDir, "version");
  let latest: Release | null = null;
  let checkedAt: string | null = null;
  let problem: string | null = null;
  let seenAt = 0;

  const before = existsSync(lastRun) ? readFileSync(lastRun, "utf8") : null;
  if (before && before !== current) ops.record("safety", "Agentic Ops", null, null, `Updated from ${before} to ${current}`);
  if (before !== current) writeFileSync(lastRun, current);

  /** What the installer last said: how it is going, which version, and what went wrong. */
  function installer(): { state: string; version: string; reason: string } {
    const file = stateDir && join(stateDir, "state");
    const [state = "", version = "", reason = ""] = file && existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
    if (!existsSync(request)) return state === "failed" && !version && Date.now() - statSync(file!).mtimeMs > FORGET_MS ? { state: "", version, reason } : { state, version, reason };
    if (Date.now() - statSync(request).mtimeMs < START_WITHIN_MS) return { state: "installing", version: latest?.version ?? "", reason: "" };
    return { state: "failed", version: latest?.version ?? "", reason: "The installer did not start. On the server, run: agentic-ops update" };
  }

  /** The step that install.sh is on, and since when the whole goes on. What it said the time before does not count. */
  function progress(): { progress?: UpdateProgress; startedAt?: string } {
    const [begun, at] = ["state", "step"].map((name) => statSync(join(stateDir!, name), { throwIfNoEntry: false })?.mtimeMs);
    if (!begun || existsSync(request)) return {};
    const startedAt = new Date(begun).toISOString();
    if (!at || at < begun) return { startedAt };
    const [step, total, label = ""] = readFileSync(join(stateDir!, "step"), "utf8").trim().split("\t");
    return Number(step) > 0 && Number(total) > 0 ? { startedAt, progress: { label, done: Number(step) - 1, total: Number(total) } } : { startedAt };
  }

  const newer = () => (latest && isNewer(latest.version, current) ? latest : null);

  function status(): UpdateStatus {
    const { state, version, reason } = installer();
    // What went wrong with one version says nothing about the next.
    const failed = state === "failed" && (!latest || !version || version === latest.version);
    return {
      current,
      newer: newer(),
      state: state === "installing" ? "installing" : failed ? "failed" : "idle",
      ...(state === "installing" && progress()),
      problem: failed || (state === "installing" && reason) ? reason : problem,
      checkedAt,
      auto: ops.snap().workspace.autoUpdate,
      canInstall: stateDir !== null,
    };
  }

  async function check() {
    try {
      const found = await find();
      if (found?.version !== latest?.version) seenAt = Date.now();
      latest = found;
      // GitHub says the same about a repository that is private as about one with nothing published.
      problem = found ? null : `There is no published version at github.com/${config.repository}, or that page is private.`;
      checkedAt = nowIso();
    } catch (error) {
      problem = (error as Error).message;
    }
    return status();
  }

  function install() {
    if (!stateDir) throw new Error("This copy was not set up by the installer, so it cannot update itself.");
    if (!newer()) throw new Error("There is no newer version.");
    if (status().state !== "installing") writeFileSync(request, "");
    return status();
  }

  /** Installs by itself if the owner wants that, once no bot is in the middle of something. */
  function look() {
    const { auto, state, canInstall, newer } = status();
    if (!auto || !canInstall || !newer || state !== "idle") return;
    const busy = ops.snap().bots.some((bot) => !bot.archivedAt && (bot.state === "thinking" || bot.state === "working"));
    if (!busy || Date.now() - seenAt > WAIT_AT_MOST_MS) install();
  }

  const checks = setInterval(() => void check(), CHECK_EVERY_MS).unref();
  const looks = setInterval(look, LOOK_EVERY_MS).unref();

  const routes = new Hono();
  routes.use(requireOwner);
  routes.onError((error, c) => c.json({ error: error.message || "That did not work." }, 422));
  routes.get("/", (c) => c.json(status()));
  routes.post("/check", async (c) => c.json(await check()));
  routes.post("/install", (c) => c.json(install()));

  return {
    routes,
    status,
    check,
    install,
    look,
    close() {
      clearInterval(checks);
      clearInterval(looks);
    },
  };
}
