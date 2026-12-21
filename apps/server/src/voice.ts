import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { Hono } from "hono";
import { requireOwner } from "./auth";
import { config } from "./config";

/** Whisper base in one fixed version, with what each file must hash to. Apache 2.0. */
const SOURCE = "https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c";
const FILES: Record<string, string> = {
  "config.json": "f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b",
  "generation_config.json": "61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0",
  "preprocessor_config.json": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
  "tokenizer.json": "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
  "tokenizer_config.json": "2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573",
  "onnx/decoder_model_merged_quantized.onnx": "fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b",
  "onnx/encoder_model_quantized.onnx": "5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46",
};

const folder = join(config.dataDir, "voice");
const fetching = new Map<string, Promise<void>>();

async function download(name: string) {
  const response = await fetch(`${SOURCE}/${name}`, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!response.ok) throw new Error(`${name} answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== FILES[name]) throw new Error(`${name} is not the file it should be`);
  const path = join(folder, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.part`, bytes);
  await rename(`${path}.part`, path);
}

/**
 * The speech model for dictation. It runs in the owner's browser, so what they say never leaves their computer. This
 * server fetches the files once and hands them out.
 */
export function createVoiceRoutes() {
  const routes = new Hono();
  routes.use(requireOwner);
  routes.get("/:name{.+}", async (c) => {
    const name = c.req.param("name");
    if (!Object.hasOwn(FILES, name)) return c.json({ error: "There is no such file." }, 404);
    const path = join(folder, name);
    let found = await stat(path).catch(() => null);
    if (!found) {
      const getting = fetching.get(name) ?? download(name).finally(() => fetching.delete(name));
      fetching.set(name, getting);
      try {
        await getting;
      } catch (error) {
        console.error("Could not get the speech model:", error);
        return c.json({ error: "The speech model could not be downloaded." }, 502);
      }
      found = await stat(path);
    }
    return c.body(Readable.toWeb(createReadStream(path)) as ReadableStream, 200, {
      "Content-Type": name.endsWith(".json") ? "application/json" : "application/octet-stream",
      "Content-Length": String(found.size),
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  });
  return routes;
}
