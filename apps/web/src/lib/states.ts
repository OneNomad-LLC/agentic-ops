import type { CSSProperties } from "react";
import type { AiProvider, BotState, CardAction, Priority, WorkStatus } from "@agentic-ops/shared";
import { placeOf } from "./machines";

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
  access: "Account access",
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

const PLAN = "Claude plan";

const titleOf = (provider?: AiProvider) => provider?.machine && placeOf(provider);

/** Anything not on the plan is written "provider/model". */
const providerOf = (model: string): string => (model.includes("/") ? model.slice(0, model.indexOf("/")) : PLAN);

/** Models grouped by who they run on, the plan first, each in its given order. The title says on which computer, if it is one of the owner's. */
export function modelsByProvider(models: string[], providers: AiProvider[] = []): { provider: string; title: string; models: string[] }[] {
  const order = [...new Set([PLAN, ...models.map(providerOf)])];
  return order
    .map((provider) => ({ provider, title: titleOf(providers.find(({ id }) => id === provider)) ?? provider, models: models.filter((m) => providerOf(m) === provider) }))
    .filter((group) => group.models.length > 0);
}
