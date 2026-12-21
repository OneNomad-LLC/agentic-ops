import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const server = `http://localhost:${process.env.SERVER_PORT ?? 8787}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The plain runtime is half the size of the one for graphics cards, which speech this short does not need.
  resolve: { alias: { "onnxruntime-web/webgpu": "onnxruntime-web/wasm" } },
  worker: { format: "es" },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: server, changeOrigin: false, ws: true },
      "/ws": { target: server.replace("http", "ws"), ws: true },
    },
  },
});
