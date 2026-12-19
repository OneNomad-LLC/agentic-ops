import type { OpsBackend } from "@agentic-ops/shared";
import { createMockBackend } from "@agentic-ops/mock";
import { createRemoteBackend, type RemoteBackend } from "./remote";

/** "mock" runs on sample data in the browser; anything else talks to the server. */
export const BACKEND_MODE = import.meta.env.VITE_BACKEND === "mock" ? "mock" : "remote";

export const remote: RemoteBackend | null = BACKEND_MODE === "remote" ? createRemoteBackend() : null;

export const backend: OpsBackend = remote ?? createMockBackend();
