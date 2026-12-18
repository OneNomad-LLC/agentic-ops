import { useEffect, useState, type ReactNode } from "react";
import { ArrowUp, ChevronRight, Maximize2, Plus, RotateCcw, Trash2, X } from "lucide-react";
import {
  DEFAULT_PING_MESSAGE,
  directorModes,
  effortLevels,
  type Agent,
  type DirectorMode,
  type DirectorScope,
  type DirectorSettings as Settings,
  type EffortLevel,
  type LimitGuard,
  type Snapshot,
} from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { MODELS } from "../../lib/states";
import { fmtRel } from "../../lib/time";
import { backend } from "../../state/backend";
import { AgentAvatar } from "../avatar/AgentAvatar";
import { Modal } from "../common/Modal";

const WAKE_OPTIONS: { min: number; label: string }[] = [
  { min: 5, label: "5 min" },
  { min: 10, label: "10 min" },
  { min: 15, label: "15 min" },
  { min: 30, label: "30 min" },
  { min: 60, label: "1 hour" },
  { min: 120, label: "2 hours" },
  { min: 360, label: "6 hours" },
];

const COMPACT_OPTIONS = [30, 50, 70, 85];

const MODE_LABEL: Record<DirectorMode, string> = { off: "Off", learning: "Learning", autonomous: "Autonomous" };

const MODE_HINT: Record<DirectorMode, string> = {
  off: "Never wakes on its own. You can still ping it or run a scan.",
  learning: "Asks before it acts and remembers each answer you give it.",
  autonomous: "Acts on what it has learned. Approval cards still stop for you.",
};

const EFFORT_LABEL: Record<EffortLevel, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra High" };

const SCOPE_OPTIONS: { value: DirectorScope; label: string; hint: string }[] = [
  { value: "all", label: "All bots", hint: "Every bot in every business." },
  { value: "pinned", label: "Pinned bots", hint: "Pinned bots in every business." },
  { value: "custom", label: "Custom", hint: "Only bots in the businesses you pick." },
];

const GUARD_OPTIONS: { value: LimitGuard; label: string; hint: string }[] = [
  { value: "off", label: "Off", hint: "Off. The Director keeps running until a plan limit stops it." },
  { value: "auto", label: "Auto", hint: "Pauses pings when the weekly plan is on pace to run out early." },
  { value: "80", label: "80%", hint: "Pauses pings once 80% of the weekly plan is used." },
  { value: "90", label: "90%", hint: "Pauses pings once 90% of the weekly plan is used." },
];

const update = (patch: Partial<Settings>) => backend.updateDirectorSettings(patch);

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-colors",
        on ? "bg-chip-on text-chip-on-ink" : "bg-chip text-ink-soft hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function Toggle({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onToggle}
      className={cn("relative h-[20px] w-[36px] shrink-0 rounded-full transition-colors", on ? "bg-accent" : "bg-chip")}
    >
      <span
        className="absolute top-[3px] h-3.5 w-3.5 rounded-full bg-white shadow transition-all"
        style={{ left: on ? 19 : 3 }}
      />
    </button>
  );
}

function Label({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <span className="text-[13px] font-medium">{children}</span>
      {right}
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-[12px] leading-relaxed text-ink-soft">{children}</p>;
}

/** Edits locally and saves when focus leaves, so a server isn't hit per keystroke. */
function PromptField({ value, onCommit, rows, label }: { value: string; onCommit: (v: string) => void; rows: number; label: string }) {
  const [draft, setDraft] = useState(value);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setDraft(value), [value]);

  const commit = () => {
    if (draft !== value) onCommit(draft);
  };

  return (
    <div className="relative">
      <textarea
        aria-label={label}
        value={draft}
        rows={rows}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        className="block w-full resize-none rounded-xl bg-chip/60 px-3.5 py-3 pr-10 font-mono text-[12px] leading-relaxed text-ink outline-none focus:ring-1 focus:ring-accent"
      />
      <button
        title="Expand"
        onClick={() => setExpanded(true)}
        className="absolute right-2 top-2 rounded-md bg-panel/80 p-1.5 text-ink-soft hover:text-ink"
      >
        <Maximize2 className="h-3 w-3" />
      </button>
      <Modal
        open={expanded}
        onOpenChange={(open) => {
          if (!open) commit();
          setExpanded(open);
        }}
        title={label}
        className="max-w-2xl"
      >
        <div className="p-4">
          <textarea
            aria-label={label}
            value={draft}
            rows={18}
            onChange={(e) => setDraft(e.target.value)}
            className="block w-full resize-none rounded-xl bg-chip/60 px-3.5 py-3 font-mono text-[12.5px] leading-relaxed text-ink outline-none focus:ring-1 focus:ring-accent"
          />
        </div>
      </Modal>
    </div>
  );
}

/** Number input that saves on blur or Enter, so half-typed values aren't clamped. */
function NumberField(props: { value: number; min: number; max?: number; label: string; className: string; onCommit: (v: number) => void }) {
  const { value, min, max = Infinity, label, className, onCommit } = props;
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const parsed = Math.round(Number(draft));
    const next = Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : value;
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <input
      type="number"
      min={min}
      max={Number.isFinite(max) ? max : undefined}
      aria-label={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className={className}
    />
  );
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

export function NextPing({ nextPingAt }: { nextPingAt: string | null }) {
  const now = useNow(1000);
  if (!nextPingAt) return <>Timer is off</>;
  const ms = new Date(nextPingAt).getTime() - now;
  if (ms <= 0) return <>Pinging now</>;
  if (ms < 60_000) return <>Next ping in {Math.ceil(ms / 1000)}s</>;
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return <>Next ping in {mins}m</>;
  const hours = Math.floor(mins / 60);
  return (
    <>
      Next ping in {hours}h{mins % 60 ? ` ${mins % 60}m` : ""}
    </>
  );
}

function LearningsModal({ open, onOpenChange, snap }: { open: boolean; onOpenChange: (o: boolean) => void; snap: Snapshot }) {
  const learnings = snap.director.learnings;
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={`Learnings (${learnings.length})`} className="max-w-xl">
      <div className="max-h-[60vh] overflow-y-auto">
        <p className="px-5 pt-4 text-[12.5px] text-ink-soft">
          Each one is a correction or answer you gave the Director. It reads these before it acts.
        </p>
        <ul className="divide-y divide-line px-5 py-2">
          {learnings.map((learning) => (
            <li key={learning.id} className="flex items-start gap-3 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] leading-snug">{learning.text}</span>
                <span className="mt-0.5 block text-[11.5px] text-ink-faint">
                  {learning.source} · {fmtRel(learning.createdAt)}
                </span>
              </span>
              <button
                title="Forget this"
                onClick={() => backend.removeDirectorLearning(learning.id)}
                className="shrink-0 rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
          {learnings.length === 0 && (
            <li className="py-8 text-center text-[12.5px] text-ink-faint">Nothing learned yet.</li>
          )}
        </ul>
      </div>
    </Modal>
  );
}

function ModelList({ settings }: { settings: Settings }) {
  const { models } = settings;
  const unused = MODELS.filter((m) => !models.some((entry) => entry.model === m));
  const selectCls = "cursor-pointer appearance-none bg-transparent outline-none hover:text-ink";

  const setAt = (index: number, patch: Partial<Settings["models"][number]>) =>
    update({ models: models.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)) });

  const moveUp = (index: number) => {
    const prev = models[index - 1];
    const current = models[index];
    if (!prev || !current) return;
    const next = models.slice();
    next[index - 1] = current;
    next[index] = prev;
    update({ models: next });
  };

  return (
    <div>
      <ul>
        {models.map((entry, index) => (
          <li key={entry.model} className="group flex items-center gap-3 py-1.5 text-[13px]">
            <span className="w-4 shrink-0 text-right text-[12px] tabular-nums text-ink-faint">{index + 1}</span>
            <select
              aria-label={`Model ${index + 1}`}
              value={entry.model}
              onChange={(e) => setAt(index, { model: e.target.value })}
              className={cn(selectCls, "min-w-0 font-medium")}
            >
              {[entry.model, ...unused].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <span className="h-3.5 w-px shrink-0 bg-line" />
            <select
              aria-label={`Effort for model ${index + 1}`}
              value={entry.effort}
              onChange={(e) => setAt(index, { effort: e.target.value as EffortLevel })}
              className={cn(selectCls, "text-ink-soft")}
            >
              {effortLevels.map((level) => (
                <option key={level} value={level}>
                  {EFFORT_LABEL[level]}
                </option>
              ))}
            </select>
            <span className="ml-auto flex items-center gap-1">
              {index > 0 && (
                <button
                  title="Move up"
                  onClick={() => moveUp(index)}
                  className="rounded-md p-1 text-ink-faint hover:bg-hover hover:text-ink"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
              )}
              {models.length > 1 && (
                <button
                  title="Remove"
                  onClick={() => update({ models: models.filter((_, i) => i !== index) })}
                  className="rounded-md p-1 text-ink-faint hover:bg-hover hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {unused[0] && (
        <button
          onClick={() => update({ models: [...models, { model: unused[0] ?? "", effort: "high" }] })}
          className="ml-7 mt-1 flex items-center gap-1.5 py-1 text-[12.5px] font-medium text-ink-soft hover:text-ink"
        >
          <Plus className="h-3.5 w-3.5" /> Add fallback
        </button>
      )}
      <Hint>Moves down the list when a model or plan hits a limit.</Hint>
    </div>
  );
}

export function DirectorSettings({ snap, director }: { snap: Snapshot; director: Agent }) {
  const { settings, status, learnings } = snap.director;
  const [learningsOpen, setLearningsOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const wakeIsPreset = WAKE_OPTIONS.some((o) => o.min === settings.wakeEveryMin);
  const [customWake, setCustomWake] = useState(!wakeIsPreset);
  const compactIsPreset = COMPACT_OPTIONS.includes(settings.autoCompactPct);
  const scope = SCOPE_OPTIONS.find((o) => o.value === settings.scope);
  const guard = GUARD_OPTIONS.find((o) => o.value === settings.limitGuard);

  const toggleBusiness = (id: string) =>
    update({
      scopeBusinessIds: settings.scopeBusinessIds.includes(id)
        ? settings.scopeBusinessIds.filter((b) => b !== id)
        : [...settings.scopeBusinessIds, id],
    });

  return (
    <div className="flex min-h-0 flex-1">
      {/* rail */}
      <div className="flex w-[264px] shrink-0 flex-col overflow-y-auto border-r border-line bg-panel p-5">
        <div className="flex items-center gap-3">
          <AgentAvatar agent={director} size={40} />
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold">{director.name}</div>
            <div className="truncate text-[12px] text-ink-soft">
              <NextPing nextPingAt={status.nextPingAt} />
            </div>
          </div>
        </div>

        <div className="mt-5 flex rounded-full bg-chip p-1">
          {directorModes.map((mode) => (
            <button
              key={mode}
              onClick={() => update({ mode })}
              className={cn(
                "flex-1 rounded-full px-1 py-1.5 text-[12px] font-medium transition-colors",
                settings.mode === mode ? "bg-chip-on text-chip-on-ink" : "text-ink-soft hover:text-ink",
              )}
            >
              {MODE_LABEL[mode]}
            </button>
          ))}
        </div>

        <div className="mt-5 flex items-baseline gap-2">
          <span className="text-[24px] font-semibold leading-none tabular-nums">{learnings.length}</span>
          <span className="text-[13px] text-ink-soft">learnings</span>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-ink-soft">{MODE_HINT[settings.mode]}</p>

        <button
          onClick={() => setLearningsOpen(true)}
          className="mt-4 flex items-center justify-between rounded-lg bg-chip px-3 py-2 text-[12.5px] font-medium hover:brightness-95"
        >
          Manage learnings
          <span className="flex items-center gap-1.5 text-ink-soft">
            {learnings.length} <Maximize2 className="h-3 w-3" />
          </span>
        </button>
        <div className="flex items-center justify-between px-3 py-2.5 text-[12.5px] text-ink-soft">
          Token usage
          <span className="flex items-center gap-1">
            {status.tokenUsageWeekPct}%/wk <ChevronRight className="h-3 w-3" />
          </span>
        </div>

        <div className="mt-auto pt-6">
          <p className="text-[12px] leading-relaxed text-ink-soft">
            Last ping: {status.lastPingSummary ?? "none yet"}
            {status.lastPingAt && <span className="text-ink-faint"> · {fmtRel(status.lastPingAt)}</span>}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              onClick={() => backend.pingDirector()}
              className="rounded-lg bg-chip px-2 py-2 text-[12.5px] font-medium hover:brightness-95"
            >
              Ping now
            </button>
            <button
              onClick={() => backend.runDirectorScan()}
              className="rounded-lg bg-chip px-2 py-2 text-[12.5px] font-medium hover:brightness-95"
            >
              Scan threads
            </button>
          </div>
          {confirmReset ? (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                onClick={() => setConfirmReset(false)}
                className="rounded-lg bg-chip px-2 py-2 text-[12.5px] font-medium hover:brightness-95"
              >
                Keep chat
              </button>
              <button
                onClick={() => {
                  backend.resetDirectorChat();
                  setConfirmReset(false);
                }}
                className="rounded-lg bg-bad-bg px-2 py-2 text-[12.5px] font-medium text-bad-ink hover:brightness-95"
              >
                Clear it
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmReset(true)}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-chip px-2 py-2 text-[12.5px] font-medium hover:brightness-95"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset chat
            </button>
          )}
        </div>
      </div>

      {/* settings */}
      <div className="@container min-w-0 flex-1 overflow-y-auto">
        <div className="grid grid-cols-1 gap-x-12 gap-y-8 p-7 @3xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-8">
            <section>
              <Label>Wakes up every</Label>
              <div className="flex flex-wrap gap-1.5">
                {WAKE_OPTIONS.map((option) => (
                  <Chip
                    key={option.min}
                    on={!customWake && settings.wakeEveryMin === option.min}
                    onClick={() => {
                      setCustomWake(false);
                      update({ wakeEveryMin: option.min });
                    }}
                  >
                    {option.label}
                  </Chip>
                ))}
                <Chip on={customWake} onClick={() => setCustomWake(true)}>
                  Custom
                </Chip>
                {customWake && (
                  <label className="flex items-center gap-1.5 rounded-full bg-chip px-3 text-[12.5px] text-ink-soft">
                    <NumberField
                      min={1}
                      label="Custom interval in minutes"
                      value={settings.wakeEveryMin}
                      onCommit={(wakeEveryMin) => update({ wakeEveryMin })}
                      className="w-12 bg-transparent py-1.5 text-ink outline-none"
                    />
                    min
                  </label>
                )}
              </div>
            </section>

            <section>
              <Label>Models</Label>
              <ModelList settings={settings} />
            </section>

            <section className="rounded-xl bg-chip/50 p-4">
              <div className="text-[13px] font-medium">Where the Director can work</div>
              <p className="mt-0.5 text-[12px] text-ink-soft">{scope?.hint}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {SCOPE_OPTIONS.map((option) => (
                  <Chip key={option.value} on={settings.scope === option.value} onClick={() => update({ scope: option.value })}>
                    {option.label}
                  </Chip>
                ))}
              </div>
              {settings.scope === "custom" && (
                <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
                  {snap.businesses.map((business) => {
                    const on = settings.scopeBusinessIds.includes(business.id);
                    return (
                      <button
                        key={business.id}
                        onClick={() => toggleBusiness(business.id)}
                        aria-pressed={on}
                        className={cn(
                          "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium",
                          on ? "border-accent bg-accent-soft text-accent-ink" : "border-line text-ink-soft hover:text-ink",
                        )}
                      >
                        <span className="h-2 w-2 rounded-full" style={{ background: business.color }} />
                        {business.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="flex items-start justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium">Offer to handle the thread I have open</div>
                <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">
                  Shows a quiet delegate offer when a learning covers what a bot is asking.
                </p>
              </div>
              <Toggle
                on={settings.offerOpenThread}
                onToggle={() => update({ offerOpenThread: !settings.offerOpenThread })}
                label="Offer to handle the thread I have open"
              />
            </section>
          </div>

          <div className="flex min-w-0 flex-col gap-8">
            <section>
              <Label>Role</Label>
              <PromptField label="Role" value={settings.role} rows={7} onCommit={(role) => update({ role })} />
            </section>

            <section>
              <Label
                right={
                  settings.pingMessage !== DEFAULT_PING_MESSAGE && (
                    <button
                      onClick={() => update({ pingMessage: DEFAULT_PING_MESSAGE })}
                      className="text-[12.5px] font-medium text-ink-soft hover:text-ink"
                    >
                      Reset
                    </button>
                  )
                }
              >
                Ping message
              </Label>
              <PromptField
                label="Ping message"
                value={settings.pingMessage}
                rows={3}
                onCommit={(pingMessage) => update({ pingMessage })}
              />
            </section>

            <section>
              <Label
                right={
                  <Toggle
                    on={settings.autoCompact}
                    onToggle={() => update({ autoCompact: !settings.autoCompact })}
                    label="Auto-compact"
                  />
                }
              >
                Auto-compact
              </Label>
              <div className={cn("flex flex-wrap gap-1.5", !settings.autoCompact && "pointer-events-none opacity-40")}>
                {COMPACT_OPTIONS.map((pct) => (
                  <Chip key={pct} on={settings.autoCompactPct === pct} onClick={() => update({ autoCompactPct: pct })}>
                    {pct}%
                  </Chip>
                ))}
                <label
                  className={cn(
                    "flex items-center gap-1 rounded-full px-3 text-[12.5px]",
                    compactIsPreset ? "bg-chip text-ink-soft" : "bg-chip-on text-chip-on-ink",
                  )}
                >
                  <NumberField
                    min={30}
                    max={95}
                    label="Custom auto-compact threshold"
                    value={settings.autoCompactPct}
                    onCommit={(autoCompactPct) => update({ autoCompactPct })}
                    className="w-9 bg-transparent py-1.5 outline-none"
                  />
                  %
                </label>
              </div>
              <Hint>
                Compacts the Director's thread when context hits {settings.autoCompactPct}% (30% to 95%).
              </Hint>
            </section>

            <section>
              <Label>Limit guard</Label>
              <div className="flex flex-wrap gap-1.5">
                {GUARD_OPTIONS.map((option) => (
                  <Chip
                    key={option.value}
                    on={settings.limitGuard === option.value}
                    onClick={() => update({ limitGuard: option.value })}
                  >
                    {option.label}
                  </Chip>
                ))}
              </div>
              <Hint>{guard?.hint}</Hint>
            </section>
          </div>
        </div>
      </div>

      <LearningsModal open={learningsOpen} onOpenChange={setLearningsOpen} snap={snap} />
    </div>
  );
}
