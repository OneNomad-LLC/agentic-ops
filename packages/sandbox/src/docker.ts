import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chown, mkdir } from "node:fs/promises";
import { promisify } from "node:util";
import { connectThrough, SandboxError, type ExecOptions, type SandboxDriver, type SandboxSpec } from "./driver";

export interface DockerOptions {
  image: string;
  /** "runsc" for gVisor. Null uses Docker's own runtime, for development on a Mac. */
  runtime: string | null;
  memory: string;
  cpus: string;
  /** Used as /etc/resolv.conf, because Docker's own name server does not answer under gVisor. */
  resolvConf: string;
}

const NETWORK = "agentic-ops";
const SPEC_LABEL = "agentic-ops.spec";
/** The user bots run as, from infra/sandbox/Dockerfile. */
const AGENT_UID = 1000;
const MAX_OUTPUT = 32 * 1024 * 1024;

const execFileAsync = promisify(execFile);

function explain(error: unknown): Error {
  const text = String((error as { stderr?: unknown }).stderr || (error as Error).message).trim();
  if ((error as NodeJS.ErrnoException).code === "ENOENT") return new SandboxError("Docker is not installed.");
  if (/failed to connect to the docker API|cannot connect to the docker daemon/i.test(text)) return new SandboxError("Docker is not running.");
  if (/no such image|pull access denied/i.test(text)) return new SandboxError("The sandbox image is not built yet. Run pnpm sandbox:build.");
  return new Error(text);
}

async function docker(...args: string[]): Promise<Buffer> {
  try {
    const { stdout } = await execFileAsync("docker", args, { encoding: "buffer", maxBuffer: MAX_OUTPUT });
    return stdout;
  } catch (error) {
    throw explain(error);
  }
}

async function inspect(name: string) {
  const format = `{{.State.Status}} {{index .Config.Labels "${SPEC_LABEL}"}}`;
  try {
    const [status, spec] = (await docker("container", "inspect", "-f", format, name)).toString().trim().split(" ");
    return { status, spec };
  } catch (error) {
    if (/no such container/i.test((error as Error).message)) return null;
    throw error;
  }
}

/** Docker reads a mount as a line of CSV, so a comma in a folder's name needs quotes. */
const bind = (from: string, to: string) => `type=bind,"src=${from.replaceAll('"', '""')}",dst=${to}`;

/**
 * Keeps a sandbox off this machine and its network. Under gVisor the server's own firewall does it. Otherwise the rules
 * go inside the sandbox's network, put there by a helper, and nothing in the sandbox has the right to take them out.
 */
const FENCE = `set -e; PATH=/usr/sbin:/usr/bin
iptables -A OUTPUT -o lo -j ACCEPT
for range in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 224.0.0.0/4 240.0.0.0/4; do iptables -A OUTPUT -d $range -j DROP; done
ip6tables -A OUTPUT -o lo -j ACCEPT && ip6tables -P OUTPUT DROP || [ ! -e /proc/net/if_inet6 ]`;

async function ensureNetwork() {
  const exists = await docker("network", "ls", "-q", "-f", `name=^${NETWORK}$`);
  if (exists.length > 0) return;
  // icc=false keeps sandboxes from reaching each other. The firewall in infra/server/prepare-host.sh matches the bridge name.
  const settings = ["-o", "com.docker.network.bridge.enable_icc=false", "-o", `com.docker.network.bridge.name=${NETWORK}0`];
  await docker("network", "create", ...settings, NETWORK).catch((error: Error) => {
    if (!/already exists/i.test(error.message)) throw error;
  });
}

export function createDockerDriver(options: DockerOptions): SandboxDriver {
  const starting = new Map<string, Promise<void>>();

  function createArgs({ name, workspace, readOnly }: SandboxSpec): string[] {
    return [
      "--name", name,
      "--hostname", "computer",
      "--init",
      ...(options.runtime ? ["--runtime", options.runtime] : []),
      "--network", NETWORK,
      "--cap-drop", "ALL",
      "--security-opt", "no-new-privileges",
      "--memory", options.memory,
      "--cpus", options.cpus,
      "--pids-limit", "4096",
      "--shm-size", "1g",
      // Emptied on every start, so screens from before a restart leave nothing behind.
      "--tmpfs", "/tmp:exec,mode=1777,size=1g",
      "--mount", `type=volume,src=${name}-home,dst=/home/agent`,
      "--mount", `${bind(workspace, "/workspace")}${readOnly ? ",readonly" : ""}`,
      "--mount", `${bind(options.resolvConf, "/etc/resolv.conf")},readonly`,
    ];
  }

  async function start(spec: SandboxSpec) {
    const imageId = (await docker("image", "inspect", "-f", "{{.Id}}", options.image)).toString().trim();
    const args = createArgs(spec);
    const fingerprint = createHash("sha256").update(JSON.stringify([imageId, args])).digest("hex").slice(0, 16);

    let current = await inspect(spec.name);
    if (current?.status === "running") return;
    if (current?.status === "paused") return void (await docker("unpause", spec.name));
    // A new image or new limits only apply to a new container. The home and workspace live outside it.
    if (current && current.spec !== fingerprint) {
      await docker("rm", "-f", spec.name);
      current = null;
    }
    if (!current) {
      await mkdir(spec.workspace, { recursive: true });
      // A folder made by root is read-only to the bot. Docker Desktop hides this, Linux does not.
      if (process.getuid?.() === 0) await chown(spec.workspace, AGENT_UID, AGENT_UID);
      await ensureNetwork();
      await docker("create", ...args, "--label", `${SPEC_LABEL}=${fingerprint}`, options.image);
    }
    await docker("start", spec.name);
    if (options.runtime) return;
    try {
      const rights = ["--cap-drop", "ALL", "--cap-add", "NET_ADMIN", "--cap-add", "NET_RAW", "--user", "0"];
      await docker("run", "--rm", "--network", `container:${spec.name}`, ...rights, options.image, "sh", "-c", FENCE);
    } catch (error) {
      await docker("kill", spec.name).catch(() => {});
      throw error;
    }
  }

  const execArgs = (name: string, argv: string[], { env = {}, cwd }: ExecOptions = {}) => [
    "exec",
    "-i",
    ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
    ...(cwd ? ["-w", cwd] : []),
    name,
    ...argv,
  ];

  const spawnIn: SandboxDriver["spawn"] = (name, argv, execOptions) => spawn("docker", execArgs(name, argv, execOptions), { stdio: "pipe" });

  return {
    ensure(spec) {
      const running = starting.get(spec.name) ?? start(spec).finally(() => starting.delete(spec.name));
      starting.set(spec.name, running);
      return running;
    },
    run: (name, argv) => docker("exec", name, ...argv),
    spawn: spawnIn,
    connect: (name, port) => connectThrough({ spawn: spawnIn }, name, port),
    async list(prefix) {
      const rows = (await docker("ps", "-a", "-f", `name=^${prefix}`, "--format", "{{.Names}} {{.State}}")).toString().trim();
      return rows ? rows.split("\n").map((row) => ({ name: row.split(" ")[0] ?? "", status: row.split(" ")[1] ?? "" })) : [];
    },
    pause: async (name) => void (await docker("pause", name)),
    resume: async (name) => void (await docker("unpause", name)),
    stop: async (name) => void (await docker("stop", "-t", "5", name)),
    async remove(name) {
      await docker("rm", "-f", name);
      await docker("volume", "rm", "-f", `${name}-home`);
    },
  };
}
