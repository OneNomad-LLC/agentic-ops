import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Everything this copy keeps is in this folder. */
export const dataDir = resolve(process.env.DATA_DIR || fileURLToPath(new URL("../../../data", import.meta.url)));
mkdirSync(dataDir, { recursive: true });
