import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chown, mkdir } from "node:fs/promises";
import { Duplex } from "node:stream";
import type { ReadableWritablePair } from "node:stream/web";
import { promisify } from "node:util";
import { SandboxError, type ExecOptions, type SandboxDriver, type SandboxSpec } from "./driver";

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
  if ((error as NodeJS.ErrnoException).code === "ENOENT") return new SandboxError("Docker is not installed on the server.");
  if (/failed to connect to the docker API|cannot connect to the docker daemon/i.test(text)) return new SandboxError("Docker is not running on the server.");
  if (/no such image|pull access denied/i.test(text)) return new SandboxError("The sandbox image is not built yet. Run pnpm sandbox:build on the server.");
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

  function createArgs({ name, workspace }: SandboxSpec): string[] {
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
      "--mount", `type=bind,src=${workspace},dst=/workspace`,
      "--mount", `type=bind,src=${options.resolvConf},dst=/etc/resolv.conf,readonly`,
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
  }

  const execArgs = (name: string, argv: string[], { env = {}, cwd }: ExecOptions = {}) => [
    "exec",
    "-i",
    ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
    ...(cwd ? ["-w", cwd] : []),
    name,
    ...argv,
  ];

  return {
    ensure(spec) {
      const running = starting.get(spec.name) ?? start(spec).finally(() => starting.delete(spec.name));
      starting.set(spec.name, running);
      return running;
    },
    run: (name, argv) => docker("exec", name, ...argv),
    spawn: (name, argv, execOptions) => spawn("docker", execArgs(name, argv, execOptions), { stdio: "pipe" }),
    connect(name, port) {
      const child = spawn("docker", execArgs(name, ["socat", "-", `TCP:127.0.0.1:${port},nodelay`]), {
        stdio: ["pipe", "pipe", "ignore"],
      });
      // Node takes its own streams here too, which the types leave out.
      const stream = Duplex.from({ readable: child.stdout, writable: child.stdin } as unknown as ReadableWritablePair);
      // A dropped connection ends in "close". Without this, a caller that missed its error would stop the server.
      stream.on("error", () => {});
      child.once("error", (error) => stream.destroy(error));
      stream.once("close", () => child.kill());
      return stream;
    },
    async list(prefix) {
      const rows = (await docker("ps", "-a", "-f", `name=^${prefix}`, "--format", "{{.Names}} {{.State}}")).toString().trim();
      return rows ? rows.split("\n").map((row) => ({ name: row.split(" ")[0] ?? "", status: row.split(" ")[1] ?? "" })) : [];
    },
    pause: async (name) => void (await docker("pause", name)),
    resume: async (name) => void (await docker("unpause", name)),
    stop: async (name) => void (await docker("stop", "-t", "5", name)),
  };
}
