import type { CSSProperties } from "react";
import type { BotState, CardAction, Priority, WorkStatus } from "@agentic-ops/shared";

/** Style for a `.tint` pill: one colour in, readable in both themes. */
export const tint = (color: string) => ({ "--tint": color }) as CSSProperties;

export const STATE_META: Record<BotState, { label: string; color: string }> = {
  idle: { label: "Idle", color: "#8b8b9a" },
  thinking: { label: "Thinking", color: "#d97706" },
  working: { label: "Working", color: "#3b82f6" },
  waiting: { label: "Waiting on you", color: "#8b5cf6" },
  blocked: { label: "Blocked", color: "#e11d48" },
  done: { label: "Done", color: "#059669" },
};

export const WORK_STATUS_META: Record<WorkStatus, { label: string; color: string }> = {
  idea: { label: "Idea", color: "#94a3b8" },
  queued: { label: "Queued", color: "#0ea5e9" },
  working: { label: "Working", color: "#3b82f6" },
  waiting: { label: "Waiting on you", color: "#d97706" },
  blocked: { label: "Blocked", color: "#e11d48" },
  done: { label: "Done", color: "#059669" },
};

export const ACTION_LABEL: Record<CardAction, string> = {
  message: "Message",
  spend: "Spending",
  deploy: "Deploy",
  delete: "Delete",
  push: "Protected branch",
  create_agent: "New agent",
  crossing: "Crossing",
  change: "Change",
};

export const PRIORITY_LABEL: Record<Priority, string> = { high: "High", normal: "Normal", low: "Low" };

export const PALETTE = [
  "#7c83f5",
  "#a78bfa",
  "#f472b6",
  "#fb7185",
  "#fb923c",
  "#facc15",
  "#4ade80",
  "#2dd4bf",
  "#38bdf8",
  "#c084fc",
];

export const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "gpt-5.2", "grok-4.1"];

/** In the order they're listed in model pickers. Anything unmatched, such as a local model, goes under "Other". */
export const MODEL_PROVIDERS: { label: string; matches: (model: string) => boolean }[] = [
  { label: "Anthropic", matches: (m) => m.startsWith("claude") },
  { label: "OpenAI", matches: (m) => /^(gpt|o\d|codex)/.test(m) },
  { label: "Google", matches: (m) => m.startsWith("gemini") },
  { label: "xAI", matches: (m) => m.startsWith("grok") },
];

export const providerOf = (model: string): string => MODEL_PROVIDERS.find((p) => p.matches(model))?.label ?? "Other";

/** Models grouped by provider, providers in MODEL_PROVIDERS order, models in their given order. */
export function modelsByProvider(models: string[]): { provider: string; models: string[] }[] {
  const order = [...MODEL_PROVIDERS.map((p) => p.label), "Other"];
  return order
    .map((provider) => ({ provider, models: models.filter((m) => providerOf(m) === provider) }))
    .filter((group) => group.models.length > 0);
}
