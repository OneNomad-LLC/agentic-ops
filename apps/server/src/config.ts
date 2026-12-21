import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const env = process.env;
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const dataDir = resolve(env.DATA_DIR || join(repoRoot, "data"));
mkdirSync(dataDir, { recursive: true });

function storedSecret(): string {
  const file = join(dataDir, "auth-secret");
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  return readFileSync(file, "utf8").trim();
}

function googleProvider() {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = env;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function githubProvider() {
  const { GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret } = env;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function appleProvider() {
  const { APPLE_CLIENT_ID: clientId, APPLE_CLIENT_SECRET: clientSecret, APPLE_APP_BUNDLE_IDENTIFIER } = env;
  return clientId && clientSecret ? { clientId, clientSecret, appBundleIdentifier: APPLE_APP_BUNDLE_IDENTIFIER } : null;
}

const { version, repository } = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { version: string; repository: string };

export const config = {
  version,
  /** Where new versions are published on GitHub, as owner/name. */
  repository: repository.replace(/^github:/, ""),
  /** Set by the installer. It says there how an update is going. */
  updateDir: env.UPDATE_DIR || null,
  port: Number(env.PORT) || 8787,
  /** Only this machine. The web server in front of it, or Vite, is what others reach. */
  host: env.HOST || "127.0.0.1",
  dataDir,
  publicUrl: new URL(env.PUBLIC_URL || "http://localhost:5173").origin,
  authSecret: env.AUTH_SECRET || storedSecret(),
  google: googleProvider(),
  github: githubProvider(),
  apple: appleProvider(),
  /** The published Claude Code, unmodified. */
  claudeBin: env.CLAUDE_BIN || "claude",
  /** Set by the installer, where nothing else keeps Claude Code up to date. */
  keepClaude: env.KEEP_CLAUDE_CURRENT === "1",
  /** Another Codex than the one installed with the server, for tests. */
  codexBin: env.CODEX_BIN || null,
  webDir: join(repoRoot, "apps/web/dist"),
  viewerDir: join(repoRoot, "infra/sandbox/viewer"),
  sandbox: {
    image: env.SANDBOX_IMAGE || "agentic-ops-sandbox",
    runtime: env.SANDBOX_RUNTIME || null,
    memory: env.SANDBOX_MEMORY || "3g",
    cpus: env.SANDBOX_CPUS || "2",
    resolvConf: join(repoRoot, "infra/sandbox/resolv.conf"),
  },
};
