// Puts a backup back: pnpm restore <backup file> [folder]. It asks for the recovery key and writes only to an empty folder.
// A file named "-" is read from standard input, with the key in RECOVERY_KEY.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { Decrypter } from "age-encryption";

const [file, folder = process.env.DATA_DIR ?? fileURLToPath(new URL("../../../data", import.meta.url))] = process.argv.slice(2);

async function restore() {
  if (!file || (file !== "-" && !existsSync(file))) throw new Error("Name the backup file: pnpm restore agentic-ops-....tar.gz.age [folder]");
  const target = resolve(folder);
  if (existsSync(target) && readdirSync(target).length > 0) throw new Error(`${target} is not empty. Move it away first, so nothing is overwritten.`);
  let key = process.env.RECOVERY_KEY;
  if (!key) {
    const prompt = createInterface({ input: process.stdin, output: process.stderr });
    key = await prompt.question("Recovery key: ");
    prompt.close();
  }
  const decrypter = new Decrypter();
  try {
    decrypter.addIdentity(key.trim());
  } catch {
    throw new Error("That is not a recovery key. It starts with AGE-SECRET-KEY-1.");
  }
  const opened = await decrypter.decrypt(Readable.toWeb(file === "-" ? process.stdin : createReadStream(file)) as never);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const tar = spawn("tar", ["-xzpf", "-", "-C", target], { stdio: ["pipe", "inherit", "inherit"] });
  const ended = new Promise<number | null>((done, fail) => tar.once("error", fail).once("close", done));
  await pipeline(Readable.fromWeb(opened as never), tar.stdin);
  if ((await ended) !== 0) throw new Error("The backup could not be unpacked.");
  console.log(`Restored to ${target}. Once the server is running, sign in to Claude again under Settings, Connections.`);
}

restore().catch((error: Error) => {
  console.error(/no identity matched/i.test(error.message) ? "That key does not open this backup." : error.message);
  process.exit(1);
});
