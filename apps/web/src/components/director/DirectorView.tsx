import * as Tabs from "@radix-ui/react-tabs";
import { Pencil, Radar } from "lucide-react";
import { DIRECTOR_LOG, type DirectorLogEntry } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { directorOf } from "../../lib/bots";
import { fmtClock } from "../../lib/time";
import { useEarlier } from "../../hooks/useEarlier";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { useUi, type DirectorTab } from "../../state/ui";
import { BotTile } from "../common/BotTile";
import { btnCls } from "../common/ui";
import { StateBadge } from "../common/StateBadge";
import { ChatThread } from "../chat/ChatThread";
import { Composer } from "../chat/Composer";
import { DirectorSettings, NextPing } from "./DirectorSettings";
import { tint } from "../../lib/states";

const ACTION_META: Record<DirectorLogEntry["action"], { color: string }> = {
  checked: { color: "#64748b" },
  unblocked: { color: "#059669" },
  retried: { color: "#0ea5e9" },
  nudged: { color: "#d97706" },
  escalated: { color: "#7c3aed" },
  skipped: { color: "#9d9dae" },
};

const TAB_LABEL: Record<DirectorTab, string> = { chat: "Chat", logs: "Logs", settings: "Settings" };

function ActionBadge({ action }: { action: DirectorLogEntry["action"] }) {
  const meta = ACTION_META[action];
  return (
    <span
      className="tint inline-block w-[74px] shrink-0 rounded-full px-2 py-0.5 text-center text-[11px] font-medium"
      style={tint(meta.color)}
    >
      {action}
    </span>
  );
}

export function DirectorView({ tab = "chat" }: { tab?: DirectorTab }) {
  const snap = useSnapshot();
  const setView = useUi((s) => s.setView);
  const setTab = (next: string) => setView({ kind: "director", tab: next as DirectorTab });
  const setEditBotId = useUi((s) => s.setEditBotId);

  const director = snap && directorOf(snap);
  const earlier = useEarlier<DirectorLogEntry>(DIRECTOR_LOG);
  const messages = snap?.threads.filter((m) => m.threadId === director?.id) ?? [];

  if (!snap || !director) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        <BotTile bot={director} size={32} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold">{director.name}</span>
            <StateBadge state={director.state} />
          </div>
          <div className="truncate text-[12px] text-ink-soft">
            Your command line across every project and agent. It talks to chats and agents, never to sub-chats.
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-3 whitespace-nowrap">
          <button
            onClick={() => setTab("settings")}
            title={`${director.name} settings`}
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] text-ink-soft hover:bg-hover hover:text-ink"
          >
            <span className="rounded-full bg-chip px-2 py-0.5 text-[11px] font-medium text-ink">
              {snap.director.settings.enabled ? "On" : "Off"}
            </span>
            <NextPing nextPingAt={snap.director.status.nextPingAt} />
          </button>
          <button
            onClick={() => setEditBotId(director.id)}
            className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover hover:text-ink"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
          <button
            onClick={() => backend.runDirectorScan()}
            className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent-hover"
          >
            <Radar className="h-3.5 w-3.5" /> Run scan
          </button>
        </div>
      </header>

      <Tabs.Root value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <Tabs.List className="flex gap-1 border-b border-line bg-panel px-5">
          {(["chat", "logs", "settings"] as const).map((value) => (
            <Tabs.Trigger
              key={value}
              value={value}
              className={cn(
                "border-b-2 border-transparent px-3 pb-2 pt-2.5 text-[13px] font-medium text-ink-soft outline-none hover:text-ink data-[state=active]:border-accent data-[state=active]:text-accent-ink",
              )}
            >
              {TAB_LABEL[value]}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="chat" className="flex min-h-0 flex-1 flex-col outline-none">
          <ChatThread bot={director} messages={messages} cards={snap.cards} bots={snap.bots} />
          <Composer bot={director} />
        </Tabs.Content>

        <Tabs.Content value="logs" className="min-h-0 flex-1 overflow-y-auto p-6 outline-none">
          <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-line bg-panel">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-[13px] font-semibold">{director.name} log</span>
              <span className="text-[11.5px] text-ink-faint">
                Everything checked, unblocked, retried or left for you, and why
              </span>
            </div>
            <ul className="divide-y divide-line">
              {[...snap.directorLog, ...earlier.entries.toReversed()].map((entry) => (
                <li key={entry.id} className="flex items-baseline gap-3 px-4 py-2.5 text-[13px]">
                  <span className="w-14 shrink-0 font-mono text-[11px] text-ink-faint">{fmtClock(entry.at)}</span>
                  <ActionBadge action={entry.action} />
                  <span className="shrink-0 font-medium">{entry.subject}</span>
                  <span className="min-w-0 text-ink-soft">{entry.reason}</span>
                </li>
              ))}
              {snap.directorLog.length === 0 && (
                <li className="px-4 py-8 text-center text-[12.5px] text-ink-faint">
                  No scans yet. Run one and the log fills up here.
                </li>
              )}
            </ul>
            {earlier.left > 0 && (
              <div className="flex justify-center border-t border-line p-3">
                <button disabled={earlier.loading} onClick={earlier.more} className={btnCls}>
                  Show earlier ({earlier.left})
                </button>
              </div>
            )}
          </div>
        </Tabs.Content>

        <Tabs.Content value="settings" className="flex min-h-0 flex-1 outline-none">
          <DirectorSettings snap={snap} director={director} />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}