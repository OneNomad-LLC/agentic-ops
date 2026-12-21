import { useEffect, useState, type ReactNode } from "react";
import { ArrowUp, ChevronRight, Maximize2, Plus, RotateCcw, Trash2, X } from "lucide-react";
import {
  DEFAULT_PING_MESSAGE,
  effortLevels,
  type Bot,
  type DirectorScope,
  type DirectorSettings as Settings,
  type EffortLevel,
  type LimitGuard,
  type Snapshot,
} from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { useModels } from "../../hooks/useModels";
import { noteMenu } from "../../lib/menus";
import { fmtRel } from "../../lib/time";
import { backend } from "../../state/backend";
import { BotTile } from "../common/BotTile";
import { RightClick } from "../common/Menu";
import { Modal } from "../common/Modal";
import { Chip, Toggle } from "../common/ui";
import { Select } from "../common/Select";
import { ModelPicker } from "../common/ModelPicker";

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

const ON_HINT = "Wakes on its timer and keeps work moving. It does anything that isn't an approval card and reports what it did.";

const OFF_HINT = "Never wakes on its own. You can still ping it or run a scan.";

const EFFORT_LABEL: Record<EffortLevel, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra High" };

const SCOPE_OPTIONS: { value: DirectorScope; label: string; hint: string }[] = [
  { value: "all", label: "Everything", hint: "Every project, chat and agent with open work." },
  { value: "pinned", label: "Pinned", hint: "Only pinned projects and chats." },
  { value: "custom", label: "Custom", hint: "Only the projects you pick." },
];

const GUARD_OPTIONS: { value: LimitGuard; label: string; hint: string }[] = [
  { value: "off", label: "Off", hint: "Off. Pings keep running until a plan limit stops them." },
  { value: "auto", label: "Auto", hint: "Pauses pings when the weekly plan is on pace to run out early." },
  { value: "80", label: "80%", hint: "Pauses pings once 80% of the weekly plan is used." },
  { value: "90", label: "90%", hint: "Pauses pings once 90% of the weekly plan is used." },
];

const update = (patch: Partial<Settings>) => backend.updateDirectorSettings(patch);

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

function TidyNotes({ snap }: { snap: Snapshot }) {
  const { tidyNotes } = snap.workspace;
  return (
    <section>
      <Label right={<Toggle on={tidyNotes} onToggle={() => backend.updateWorkspace({ tidyNotes: !tidyNotes })} label="Tidy notes every day" />}>Tidy notes every day</Label>
      <p className="text-[12px] leading-relaxed text-ink-soft">
        {tidyNotes
          ? "Once a day, what was said in projects, with agents and here is gone over and the notes are brought up to date. Notes you wrote yourself are left alone. This uses a little of your plan."
          : "Off. Notes hold only what bots save as they work."}
      </p>
    </section>
  );
}

function Memory({ snap, director }: { snap: Snapshot; director: Bot }) {
  const notes = snap.notes
    .filter((n) => n.botId === director.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <section>
      <Label>Memory</Label>
      <p className="text-[12px] leading-relaxed text-ink-soft">Corrections you give {director.name} are saved here.</p>
      <ul className="mt-2 divide-y divide-line">
        {notes.map((note) => (
          <RightClick key={note.id} menu={() => noteMenu(note)}>
            <li className="flex items-start gap-3 py-2.5 data-[state=open]:bg-hover">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium leading-snug">{note.title}</span>
                {note.body && <span className="mt-0.5 block whitespace-pre-wrap text-[12.5px] leading-snug text-ink-soft">{note.body}</span>}
                <span className="mt-0.5 block text-[11.5px] text-ink-faint">{fmtRel(note.updatedAt)}</span>
              </span>
              <button
                title="Forget this"
                onClick={() => backend.removeNote(note.id)}
                className="shrink-0 rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          </RightClick>
        ))}
        {notes.length === 0 && <li className="py-6 text-center text-[12.5px] text-ink-faint">Nothing saved yet.</li>}
      </ul>
    </section>
  );
}

function ModelList({ settings }: { settings: Settings }) {
  const { models } = settings;
  const unused = useModels().filter((m) => !models.some((entry) => entry.model === m));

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
          <li key={entry.model} className="flex items-center gap-2 py-1.5 text-[13px]">
            <span className="w-4 shrink-0 text-right text-[12px] tabular-nums text-ink-faint">{index + 1}</span>
            <ModelPicker
              ariaLabel={`Model ${index + 1}`}
              size="compact"
              value={entry.model}
              onChange={(model) => setAt(index, { model })}
              className="min-w-0 flex-1"
              models={[entry.model, ...unused]}
            />
            <Select
              ariaLabel={`Effort for model ${index + 1}`}
              size="compact"
              value={entry.effort}
              onChange={(effort) => setAt(index, { effort: effort as EffortLevel })}
              className="w-[106px] shrink-0"
              options={effortLevels.map((level) => ({ value: level, label: EFFORT_LABEL[level] }))}
            />
            {/* The first has no way up, but keeps the room, so that every row is laid out the same. */}
            {models.length > 1 && (
              <span className="flex shrink-0 items-center">
                <button
                  title="Move up"
                  onClick={() => moveUp(index)}
                  className={cn("rounded-md p-1 text-ink-faint hover:bg-hover hover:text-ink", index === 0 && "invisible")}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  title="Remove"
                  onClick={() => update({ models: models.filter((_, i) => i !== index) })}
                  className="rounded-md p-1 text-ink-faint hover:bg-hover hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            )}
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
      <Hint>{"The Director starts at the top. Any bot moves down this list when its own model hits a limit. Paid models are used only while there is budget left."}</Hint>
    </div>
  );
}

export function DirectorSettings({ snap, director }: { snap: Snapshot; director: Bot }) {
  const { settings, status } = snap.director;
  const [confirmReset, setConfirmReset] = useState(false);

  const wakeIsPreset = WAKE_OPTIONS.some((o) => o.min === settings.wakeEveryMin);
  const [customWake, setCustomWake] = useState(!wakeIsPreset);
  const compactIsPreset = COMPACT_OPTIONS.includes(settings.autoCompactPct);
  const scope = SCOPE_OPTIONS.find((o) => o.value === settings.scope);
  const guard = GUARD_OPTIONS.find((o) => o.value === settings.limitGuard);

  const toggleProject = (id: string) =>
    update({
      scopeProjectIds: settings.scopeProjectIds.includes(id)
        ? settings.scopeProjectIds.filter((p) => p !== id)
        : [...settings.scopeProjectIds, id],
    });

  return (
    <div className="flex min-h-0 flex-1">
      {/* rail */}
      <div className="flex w-[264px] shrink-0 flex-col overflow-y-auto border-r border-line bg-panel p-5">
        <div className="flex items-center gap-3">
          <BotTile bot={director} size={40} />
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold">{director.name}</div>
            <div className="truncate text-[12px] text-ink-soft">
              <NextPing nextPingAt={status.nextPingAt} />
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between rounded-lg border border-line px-3 py-2 text-[12.5px] font-medium">
          {settings.enabled ? "On" : "Off"}
          <Toggle on={settings.enabled} onToggle={() => update({ enabled: !settings.enabled })} label={`${director.name} on`} />
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-ink-soft">{settings.enabled ? ON_HINT : OFF_HINT}</p>

        <div className="mt-2 flex items-center justify-between px-3 py-2.5 text-[12.5px] text-ink-soft">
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
              <div className="text-[13px] font-medium">Where {director.name} can work</div>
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
                  {snap.projects
                    .filter((p) => p.status !== "archived" || settings.scopeProjectIds.includes(p.id))
                    .map((project) => {
                    const on = settings.scopeProjectIds.includes(project.id);
                    return (
                      <button
                        key={project.id}
                        onClick={() => toggleProject(project.id)}
                        aria-pressed={on}
                        className={cn(
                          "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium",
                          on ? "border-accent bg-accent-soft text-accent-ink" : "border-line text-ink-soft hover:text-ink",
                        )}
                      >
                        <span className="h-2 w-2 rounded-full" style={{ background: project.color }} />
                        {project.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          <div className="flex min-w-0 flex-col gap-8">
            <section>
              <Label>Instructions</Label>
              <PromptField
                label="Instructions"
                value={director.instructions}
                rows={7}
                onCommit={(instructions) => backend.updateBot(director.id, { instructions })}
              />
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
                {settings.autoCompact
                  ? `Sums up the earlier part of ${director.name}'s chat once the model's memory is ${settings.autoCompactPct}% full. It never waits past the model's own limit.`
                  : `Off. ${director.name}'s chat is summed up only when the model's memory is full.`}
              </Hint>
            </section>

            <section>
              <Label
                right={
                  <Toggle
                    on={snap.workspace.checkWork}
                    onToggle={() => backend.updateWorkspace({ checkWork: !snap.workspace.checkWork })}
                    label="Check finished work"
                  />
                }
              >
                Check finished work
              </Label>
              <Hint>
                {snap.workspace.checkWork
                  ? `When a sub-chat, or a chat ${director.name} started, says it is done, a second look goes over the evidence and sends it back if something is missing. Each check uses a little of your plan.`
                  : "Off. Work counts as done when the bot says so."}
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

            <TidyNotes snap={snap} />
            <Memory snap={snap} director={director} />
          </div>
        </div>
      </div>

    </div>
  );
}
