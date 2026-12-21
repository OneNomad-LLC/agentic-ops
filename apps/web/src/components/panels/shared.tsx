import type { ReactNode } from "react";
import type { Snapshot } from "@agentic-ops/shared";
import { botName } from "../../lib/bots";

export const Wrap = ({ children }: { children: ReactNode }) => (
  <div className="@container min-h-0 flex-1 overflow-y-auto p-6">
    <div className="mx-auto max-w-3xl">{children}</div>
  </div>
);

export const authorName = (snap: Snapshot, botId: string | null) => (botId ? botName(snap, botId) || "Unknown" : "You");

export const rowCls = "border-b border-line px-4 last:border-b-0 data-[state=open]:bg-hover";

export const iconBtnCls = "rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink";

export const linkCls = "flex items-center gap-1 text-[12px] font-medium text-accent-ink hover:underline";
