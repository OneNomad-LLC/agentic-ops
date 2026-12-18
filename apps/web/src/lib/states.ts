import type { AgentState, WorkStatus } from "@agentic-ops/shared";

export const STATE_META: Record<AgentState, { label: string; color: string; soft: string }> = {
  idle: { label: "Idle", color: "#9d9dae", soft: "#f0f0f4" },
  thinking: { label: "Thinking", color: "#d97706", soft: "#fdf3e3" },
  working: { label: "Working", color: "#2563eb", soft: "#e8effc" },
  waiting: { label: "Waiting", color: "#7c3aed", soft: "#f1eafc" },
  blocked: { label: "Blocked", color: "#e11d48", soft: "#fde8ec" },
  done: { label: "Done", color: "#059669", soft: "#e5f5ef" },
};

export const WORK_STATUS_META: Record<WorkStatus, { label: string; color: string; soft: string }> = {
  idea: { label: "Idea", color: "#94a3b8", soft: "#f1f5f9" },
  queued: { label: "Queued", color: "#0ea5e9", soft: "#e6f6fd" },
  working: { label: "Working", color: "#2563eb", soft: "#e8effc" },
  waiting: { label: "Waiting on you", color: "#d97706", soft: "#fdf3e3" },
  blocked: { label: "Blocked", color: "#e11d48", soft: "#fde8ec" },
  done: { label: "Done", color: "#059669", soft: "#e5f5ef" },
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

export const MODELS = ["claude-sonnet-4-5", "claude-haiku-4-5", "gpt-5.2", "grok-4.1"];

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