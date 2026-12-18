import type { Agent } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";

export function FakeScreen({ agent, big = false }: { agent: Agent; big?: boolean }) {
  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden rounded-xl border border-line"
      style={{ background: `linear-gradient(160deg, ${agent.color}26, ${agent.color}0f 45%, var(--color-canvas))` }}
    >
      <div
        className="pointer-events-none absolute -left-10 -top-16 h-48 w-48 rounded-full blur-3xl"
        style={{ background: `${agent.color}38` }}
      />
      <div
        className="pointer-events-none absolute -bottom-20 -right-10 h-56 w-56 rounded-full blur-3xl"
        style={{ background: `${agent.color}2b` }}
      />

      <div
        className={cn(
          "relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line/60 bg-panel/85 shadow-lg backdrop-blur",
          big ? "m-6" : "m-3",
        )}
      >
        <div className="flex items-center gap-1.5 border-b border-line/70 bg-panel/70 px-3 py-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
          <span className="ml-2 min-w-0 flex-1 truncate rounded-md bg-canvas px-2 py-0.5 font-mono text-[10px] text-ink-faint">
            {agent.name.toLowerCase()}.workstation
          </span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-4">
          <div className="shimmer h-3 w-2/5 rounded" />
          <div className="shimmer h-2.5 w-3/4 rounded" />
          <div className="shimmer h-2.5 w-1/2 rounded" />
          <div className="mt-1 grid min-h-0 flex-1 grid-cols-3 gap-2">
            <div className="shimmer rounded-lg" />
            <div className="shimmer rounded-lg" />
            <div className="shimmer rounded-lg" />
          </div>
        </div>
      </div>

      <span
        className="screen-cursor pointer-events-none absolute h-3 w-3 rounded-full border-2 border-white shadow"
        style={{ background: agent.color }}
      />
    </div>
  );
}