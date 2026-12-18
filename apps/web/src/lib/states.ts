import type { CSSProperties } from "react";
import type { AgentState, WorkStatus } from "@agentic-ops/shared";

/** Style for a `.tint` pill: one colour in, readable in both themes. */
export const tint = (color: string) => ({ "--tint": color }) as CSSProperties;

export const STATE_META: Record<AgentState, { label: string; color: string }> = {
  idle: { label: "Idle", color: "#9d9dae" },
  thinking: { label: "Thinking", color: "#d97706" },
  working: { label: "Working", color: "#2563eb" },
  waiting: { label: "Waiting", color: "#7c3aed" },
  blocked: { label: "Blocked", color: "#e11d48" },
  done: { label: "Done", color: "#059669" },
};

export const WORK_STATUS_META: Record<WorkStatus, { label: string; color: string }> = {
  idea: { label: "Idea", color: "#94a3b8" },
  queued: { label: "Queued", color: "#0ea5e9" },
  working: { label: "Working", color: "#2563eb" },
  waiting: { label: "Waiting on you", color: "#d97706" },
  blocked: { label: "Blocked", color: "#e11d48" },
  done: { label: "Done", color: "#059669" },
};

export const AGENT_PALETTE = [
  "#6366f1",
  "#8b5cf6",
  "#ec4899",
  "#f43f5e",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#0ea5e9",
  "#a855f7",
];

export const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "gpt-5.2", "grok-4.1"];

export const TOOL_OPTIONS = [
  "Email",
  "Calendar",
  "Drive",
  "GitHub",
  "Browser",
  "Shell",
  "Files",
  "Notes",
  "Search",
  "Figma",
];