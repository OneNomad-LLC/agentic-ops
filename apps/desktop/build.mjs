// Bundles the app's own code. electron-builder packs the result.
import { build } from "esbuild";

const shared = { bundle: true, platform: "node", format: "cjs", target: "node24", external: ["electron", "bufferutil", "utf-8-validate"], outdir: "dist", outExtension: { ".js": ".cjs" }, logLevel: "warning" };
await build({ ...shared, entryPoints: ["src/main.ts"], sourcemap: "linked" });
await build({ ...shared, entryPoints: ["src/preload.ts"] });
