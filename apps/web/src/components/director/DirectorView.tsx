import { useEffect, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { Radar } from "lucide-react";
import type { DirectorLogEntry } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { fmtClock } from "../../lib/time";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { AgentAvatar } from "../avatar/AgentAvatar";
import { StateBadge } from "../common/StateBadge";
import { ChatThread } from "../chat/ChatThread";
import { Composer } from "../chat/Composer";

const ACTION_META: Record<DirectorLogEntry["action"], { color: string; soft: string }> = {
  checked: { color: "#64748b", soft: "#f1f5f9" },
  unblocked: { color: "#059669", soft: "#e5f5ef" },
  retried: { color: "#0ea5e9", soft: "#e6f6fd" },
  nudged: { color: "#d97706", soft: "#fdf3e3" },
  escalated: { color: "#7c3aed", soft: "#f1eafc" },
  skipped: { color: "#9d9dae", soft: "#f0f0f4" },
};

function ActionBadge({ action }: { action: DirectorLogEntry["action"] }) {
  const meta = ACTION_META[action];
  return (
    <span
      className="inline-block w-[74px] shrink-0 rounded-full px-2 py-0.5 text-center text-[11px] font-medium"
      style={{ background: meta.soft, color: meta.color }}
    >
      {action}
    </span>
  );
}

function Switch({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button onClick={onToggle} className="flex items-center gap-2 text-[12px] text-ink-soft" title={label}>
      <span
        className={cn(
          "relative h-4.5 w-8 rounded-full transition-colors",
          on ? "bg-accent" : "bg-black/15",
        )}
        style={{ height: 18, width: 32 }}
      >
        <span
          className="absolute top-[2px] h-3.5 w-3.5 rounded-full bg-white shadow transition-all"
          style={{ left: on ? 15 : 2 }}
        />
      </span>
      Auto-scan
    </button>
  );
}

export function DirectorView() {
  const snap = useSnapshot();
  const [tab, setTab] = useState("agent");
  const [autoScan, setAutoScan] = useState(true);

  useEffect(() => {
    if (!autoScan) return;
    const id = setInterval(() => backend.runDirectorScan(), 90_000);
    return () => clearInterval(id);
  }, [autoScan]);

  const director = snap?.agents.find((a) => a.kind === "director");
  const messages = snap?.threads.filter((m) => m.threadId === director?.id) ?? [];

  if (!snap || !director) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        <AgentAvatar agent={director} size={32} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-accent">Director</span>
            <span className="truncate text-[14px] font-semibold">{director.name}</span>
            <StateBadge state={director.state} />
          </div>
          <div className="truncate text-[12px] text-ink-soft">
            {director.title} · keeps the roster moving and stops bots going idle
          </div>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <Switch on={autoScan} onToggle={() => setAutoScan((v) => !v)} label="Scan every 90 seconds" />
          <button
            onClick={() => backend.runDirectorScan()}
            className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent-ink"
          >
            <Radar className="h-3.5 w-3.5" /> Run scan
          </button>
        </div>
      </header>

      <Tabs.Root value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <Tabs.List className="flex gap-1 border-b border-line bg-panel px-5">
          {(["agent", "logs"] as const).map((value) => (
            <Tabs.Trigger
              key={value}
              value={value}
              className={cn(
                "border-b-2 border-transparent px-3 pb-2 pt-2.5 text-[13px] font-medium text-ink-soft outline-none hover:text-ink data-[state=active]:border-accent data-[state=active]:text-accent-ink",
              )}
            >
              {value === "agent" ? "Agent" : "Logs"}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="agent" className="flex min-h-0 flex-1 flex-col outline-none">
          <ChatThread agent={director} messages={messages} cards={snap.cards} agents={snap.agents} />
          <Composer agent={director} />
        </Tabs.Content>

        <Tabs.Content value="logs" className="min-h-0 flex-1 overflow-y-auto p-6 outline-none">
          <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-line bg-panel">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-[13px] font-semibold">Director log</span>
              <span className="text-[11.5px] text-ink-faint">
                Every thread checked, unblocked, retried or left for you, and why
              </span>
            </div>
            <ul className="divide-y divide-line">
              {snap.directorLog.map((entry) => (
                <li key={entry.id} className="flex items-baseline gap-3 px-4 py-2.5 text-[13px]">
                  <span className="w-14 shrink-0 font-mono text-[11px] text-ink-faint">{fmtClock(entry.at)}</span>
                  <ActionBadge action={entry.action} />
                  <span className="shrink-0 font-medium">{entry.threadLabel}</span>
                  <span className="min-w-0 text-ink-soft">{entry.reason}</span>
                </li>
              ))}
              {snap.directorLog.length === 0 && (
                <li className="px-4 py-8 text-center text-[12.5px] text-ink-faint">
                  No scans yet. Run one and the log fills up here.
                </li>
              )}
            </ul>
          </div>
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}