import { useEffect, useRef, useState } from "react";
import type { VoiceReply, VoiceRequest } from "./worker";

const RATE = 16_000;
const MAX_MS = 5 * 60_000;
/** Whisper makes up words for silence, so a recording this quiet is not sent to it. */
const SILENCE = 0.005;

let worker: Worker | null = null;
let count = 0;

function transcribe(sound: Float32Array, onProgress: (part: number) => void): Promise<string> {
  worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const mine = worker;
  const id = ++count;
  return new Promise((resolve, reject) => {
    const finish = () => {
      mine.removeEventListener("message", read);
      mine.removeEventListener("error", fail);
    };
    const fail = () => {
      finish();
      worker = null;
      reject(new Error("Speech recognition could not start in this browser."));
    };
    const read = ({ data }: MessageEvent<VoiceReply>) => {
      if (data.id !== id) return;
      if (data.progress !== undefined) return onProgress(data.progress);
      finish();
      if (data.error) reject(new Error("The speech could not be turned into text. Try again."));
      else resolve(data.text ?? "");
    };
    mine.addEventListener("message", read);
    mine.addEventListener("error", fail);
    mine.postMessage({ id, sound, language: navigator.language.split("-")[0] ?? "en" } satisfies VoiceRequest, [sound.buffer]);
  });
}

async function toSamples(recording: Blob): Promise<Float32Array> {
  const context = new AudioContext({ sampleRate: RATE });
  try {
    const audio = await context.decodeAudioData(await recording.arrayBuffer());
    // A copy, because the buffer is handed over to the worker.
    return audio.getChannelData(0).slice();
  } finally {
    void context.close();
  }
}

export type DictationState = "idle" | "listening" | "writing";

/** Records from the microphone and gives back text. It all happens in this browser. */
export function useDictation(onText: (text: string) => void, onProblem: (problem: string | null) => void) {
  const [state, setState] = useState<DictationState>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      recorder.current?.stop();
    };
  }, []);

  async function start() {
    onProblem(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      const release = () => stream.getTracks().forEach((track) => track.stop());
      if (gone.current) return release();
      const parts: Blob[] = [];
      const recording = (recorder.current = new MediaRecorder(stream));
      const limit = setTimeout(() => recording.stop(), MAX_MS);
      recording.ondataavailable = ({ data }) => parts.push(data);
      recording.onstop = () => {
        clearTimeout(limit);
        release();
        recorder.current = null;
        if (!gone.current) void write(new Blob(parts, { type: recording.mimeType }));
      };
      recording.start();
      setState("listening");
    } catch (error) {
      setState("idle");
      onProblem((error as Error).name === "NotAllowedError" ? "The microphone is not allowed here. Allow it in the browser's settings for this page." : "No microphone was found.");
    }
  }

  async function write(recording: Blob) {
    setState("writing");
    try {
      const sound = await toSamples(recording);
      const loudness = Math.sqrt(sound.reduce((sum, value) => sum + value * value, 0) / Math.max(1, sound.length));
      const text = loudness < SILENCE ? "" : await transcribe(sound, setProgress);
      if (gone.current) return;
      if (text) onText(text);
      else onProblem("Nothing was heard.");
    } catch (error) {
      if (!gone.current) onProblem((error as Error).message);
    } finally {
      setProgress(null);
      setState("idle");
    }
  }

  return {
    /** Browsers only give a microphone to pages on this computer or over HTTPS. */
    supported: typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder === "function",
    state,
    /** How much of the speech model has arrived, the first time. */
    progress,
    toggle: () => (state === "listening" ? recorder.current?.stop() : state === "idle" ? void start() : undefined),
  };
}
