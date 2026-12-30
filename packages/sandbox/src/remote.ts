import { connectThrough, type ExecOptions, type SandboxDriver, type SandboxSpec } from "./driver";
import type { Handlers, Link } from "./link";

/** Not a program: it asks the owner's machine to run a command there itself, outside any sandbox. Its app decides whether that is allowed. */
export const DIRECT = "ops-direct";

/**
 * A driver whose sandboxes are on the owner's machine. The other side knows a sandbox only by its id, and picks the
 * folder and every setting itself, so nothing sent from here can reach the rest of that machine.
 */
export function createRemoteDriver(link: () => Link): SandboxDriver {
  const call = (op: string, ...args: unknown[]) => link().call(op, ...args);
  const driver: SandboxDriver = {
    ensure: async ({ name }) => void (await call("ensure", name)),
    run: async (name, argv) => Buffer.from((await call("run", name, argv)) as string, "base64"),
    spawn: (name, argv, options = {}) => link().spawn(name, argv, options),
    connect: (name, port) => connectThrough(driver, name, port),
    list: async () => (await call("list")) as { name: string; status: string }[],
    pause: async (name) => void (await call("pause", name)),
    resume: async (name) => void (await call("resume", name)),
    stop: async (name) => void (await call("stop", name)),
    remove: async (name) => void (await call("remove", name)),
  };
  return driver;
}

const isText = (value: unknown): value is string => typeof value === "string";
const isArgv = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every(isText);

/** The owner's side of it. `specOf` gives the sandbox of a linked folder and refuses any other. */
export function serveDriver(driver: SandboxDriver, specOf: (id: string) => SandboxSpec, all: () => string[]): Handlers {
  const nameOf = (id: unknown) => specOf(String(id)).name;
  return {
    async call(op, [id, argv]) {
      if (op === "ensure") return driver.ensure(specOf(String(id)));
      if (op === "list") {
        const found = await Promise.all(all().map(async (id) => ({ name: id, status: (await driver.list(nameOf(id))).find((entry) => entry.name === nameOf(id))?.status })));
        return found.filter((entry) => entry.status);
      }
      if (op === "run" && isArgv(argv)) return (await driver.run(nameOf(id), argv)).toString("base64");
      if (op === "pause" || op === "resume" || op === "stop" || op === "remove") return driver[op](nameOf(id));
      throw new Error("That cannot be asked of this computer.");
    },
    spawn([id, argv, given]) {
      if (!isArgv(argv)) throw new Error("There is nothing to run.");
      const { env, cwd } = (given ?? {}) as ExecOptions;
      const name = nameOf(id);
      const child = driver.spawn(name, argv, { cwd: isText(cwd) ? cwd : undefined, env: Object.fromEntries(Object.entries(env ?? {}).filter(([, value]) => isText(value))) });
      const [program, action, key] = argv;
      if (program !== "ops-exec" || action !== "run" || !key) return child;
      // Ending the program that started a command leaves the command running, which happens when the server is out of reach.
      const kill = () => (driver.run(name, ["ops-exec", "stop", key]).catch(() => {}), child.kill());
      return { stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, kill, once: child.once.bind(child) as typeof child.once };
    },
  };
}
