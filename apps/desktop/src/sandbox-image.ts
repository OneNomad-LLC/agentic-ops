import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { homedir } from "node:os";

const DOCKER_PLACES = ["/usr/local/bin", "/opt/homebrew/bin", join(homedir(), ".docker/bin"), "/Applications/Docker.app/Contents/Resources/bin"];

/** An app started from the desktop does not get the path a terminal has. */
export function findDocker() {
  process.env.PATH = [...new Set([...(process.env.PATH ?? "").split(delimiter), ...(process.platform === "win32" ? [] : DOCKER_PLACES)])].join(delimiter);
}

const works = (...args: string[]) => new Promise<boolean>((resolve) => execFile("docker", args, { timeout: 20_000 }, (error) => resolve(!error)));

export const dockerRuns = () => works("version", "--format", "{{.Server.Version}}");

/** The same files always give the same name, so an update of the app builds a new image and nothing else does. */
export function imageName(folder: string): string {
  const hash = createHash("sha256");
  for (const name of (readdirSync(folder, { recursive: true, withFileTypes: true }).flatMap((entry) => (entry.isFile() ? [join(entry.parentPath, entry.name)] : []))).sort()) {
    hash.update(name.slice(folder.length)).update(readFileSync(name));
  }
  return `agentic-ops-sandbox:${hash.digest("hex").slice(0, 12)}`;
}

let building: Promise<void> | null = null;

/** Builds the image if it is not there, which downloads about 700 MB. */
export function prepareImage(folder: string, image: string, onStep: (text: string) => void): Promise<void> {
  building ??= build(folder, image, onStep).finally(() => (building = null));
  return building;
}

async function build(folder: string, image: string, onStep: (text: string) => void) {
  if (await works("image", "inspect", image)) return;
  const uid = process.platform === "linux" ? process.getuid?.() || 1000 : 1000;
  await new Promise<void>((resolve, reject) => {
    const child = spawn("docker", ["build", "--progress=plain", "--build-arg", `AGENT_UID=${uid}`, "-t", image, folder], { stdio: ["ignore", "pipe", "pipe"] });
    let last = "";
    const read = (chunk: Buffer) => {
      last = (last + chunk).slice(-4000);
      const [, step, of] = [...last.matchAll(/\[stage-\d+ +(\d+)\/(\d+)\]/g)].at(-1) ?? [];
      if (step) onStep(`Setting up its computer, step ${step} of ${of}`);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`Docker could not build the computer: ${last.trim().split("\n").at(-1) ?? code}`))));
  });
}
