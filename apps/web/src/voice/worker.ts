import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import runtime from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";

export type VoiceRequest = { id: number; sound: Float32Array; language: string };
export type VoiceReply = { id: number; text?: string; error?: string; progress?: number };

// The model comes from this app's own server, never from another site.
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = "/api/";
env.backends.onnx.wasm!.wasmPaths = { wasm: new URL(runtime, self.location.origin).href };

const answer = (reply: VoiceReply) => self.postMessage(reply);
let model: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let current = 0;

function load() {
  const sizes = new Map<string, { loaded: number; total: number }>();
  model ??= pipeline("automatic-speech-recognition", "voice", {
    dtype: "q8",
    device: "wasm",
    progress_callback(step) {
      if (step.status !== "progress") return;
      sizes.set(step.file, step);
      const all = [...sizes.values()];
      // The two big files start together, so their sizes are known early.
      if (all.some((file) => file.total > 10_000_000)) answer({ id: current, progress: all.reduce((sum, file) => sum + file.loaded, 0) / all.reduce((sum, file) => sum + file.total, 0) });
    },
  }).catch((error) => {
    model = null;
    throw error;
  });
  return model;
}

self.onmessage = async ({ data: { id, sound, language } }: MessageEvent<VoiceRequest>) => {
  current = id;
  try {
    const hear = await load();
    const heard = await hear(sound, { chunk_length_s: 30, stride_length_s: 5, language, task: "transcribe" });
    answer({ id, text: [heard].flat().map((part) => part.text).join(" ").trim() });
  } catch (error) {
    console.error("Speech recognition failed:", error);
    answer({ id, error: (error as Error).message });
  }
};
