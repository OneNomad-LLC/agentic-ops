import { useEffect } from "react";
import type { UpdateStatus } from "@agentic-ops/shared";
import { ErrorText, linkCls } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { useUpdates } from "../../hooks/useUpdates";
import { cn } from "../../lib/cn";
import { desktop } from "../../lib/desktop";
import { send } from "../../lib/server";
import { fmtRel } from "../../lib/time";
import { backend, BACKEND_MODE } from "../../state/backend";
import { useUi } from "../../state/ui";
import { Progress } from "../common/Progress";
import { btnCls, btnPrimaryCls, Panel, SectionTitle, Toggle } from "../common/ui";

const minutes = (since: string) => Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000));

function line({ newer, state, checkedAt, problem, current }: UpdateStatus): string {
  if (state === "installing") return `Installing ${newer?.version ?? current}`;
  if (state === "ready") return `${newer?.version} is downloaded. Restart to use it.`;
  if (newer) return `${newer.version} is available`;
  if (problem) return "Could not check";
  return checkedAt ? `Up to date · checked ${fmtRel(checkedAt)}` : "Not checked yet";
}

function Going({ status: { progress, startedAt } }: { status: UpdateStatus }) {
  const step = progress && progress.total <= 10 ? `Step ${progress.done + 1} of ${progress.total}: ${progress.label}` : (progress?.label ?? "Starting");
  return (
    <div className="space-y-2 border-b border-line px-4 py-3" aria-live="polite">
      <div className="flex justify-between gap-3 text-[12px]">
        <span>{step}</span>
        {startedAt && <span className="shrink-0 text-ink-faint">{minutes(startedAt) < 1 ? "Just started" : `${minutes(startedAt)} min so far`}</span>}
      </div>
      {progress && <Progress progress={progress} />}
    </div>
  );
}

interface PartProps {
  title: string;
  status: UpdateStatus;
  autoDetail: string;
  /** What to do for a copy that cannot replace itself. */
  byHand?: string;
  busy: boolean;
  onCheck(): void;
  onInstall(): void;
  onAuto(): void;
}

function Part({ title, status, autoDetail, byHand, busy, onCheck, onInstall, onAuto }: PartProps) {
  const { current, newer, state, problem, auto, canInstall } = status;
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <Panel>
        <div className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium">Version {current}</span>
            <span className="block text-[11.5px] text-ink-faint">{line(status)}</span>
          </span>
          {newer && (
            <a href={newer.link} target="_blank" rel="noreferrer" className={cn(linkCls, "shrink-0 text-[12.5px]")}>
              What's new
            </a>
          )}
          {newer && canInstall ? (
            <button disabled={busy || state === "installing"} onClick={onInstall} className={cn(btnPrimaryCls, "shrink-0")}>
              {state === "installing" ? "Installing" : state === "ready" ? "Restart now" : "Update"}
            </button>
          ) : (
            <button disabled={busy} onClick={onCheck} className={cn(btnCls, "shrink-0")}>
              {busy ? "Checking" : "Check now"}
            </button>
          )}
        </div>
        {state === "installing" && <Going status={status} />}
        {problem && <p className="border-b border-line px-4 py-3 text-[12px] text-bad-ink last:border-b-0">{problem}</p>}
        {canInstall ? (
          <div className="flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium">Update automatically</span>
              <span className="block text-[11.5px] text-ink-faint">{autoDetail}</span>
            </span>
            <Toggle on={auto} onToggle={onAuto} label={`Update automatically: ${title}`} />
          </div>
        ) : (
          byHand && <p className="px-4 py-3 text-[12px] text-ink-faint">{byHand}</p>
        )}
      </Panel>
    </>
  );
}

export function UpdatesView() {
  const { server, app, refresh } = useUpdates();
  const setAppUpdating = useUi((s) => s.setAppUpdating);
  const { busy, error, run } = useAction();
  const onServer = (path: string) => void run(() => send(`/api/updates/${path}`), refresh);
  const inApp = (ask: "check" | "install" | "auto-on" | "auto-off") => void run(async () => (await desktop!.updates!(ask), {}), refresh);
  // Whoever opens this page wants to know now, not what was true hours ago.
  const known = server !== undefined;
  useEffect(() => {
    if (known && server.state !== "installing") onServer("check");
    if (known && desktop?.updates) inApp("check");
  }, [known]);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-2xl">
        {server ? (
          <Part
            title="Server"
            status={server}
            autoDetail="Once no bot is working, or within a day"
            byHand="Update this copy with git."
            busy={busy}
            onCheck={() => onServer("check")}
            onInstall={() => onServer("install")}
            onAuto={() => backend.updateWorkspace({ autoUpdate: !server.auto })}
          />
        ) : (
          BACKEND_MODE === "mock" && <p className="text-[12.5px] text-ink-faint">Not available in sample data.</p>
        )}
        {app && (
          <Part
            title="App"
            status={app}
            autoDetail="On the next start"
            busy={busy}
            onCheck={() => inApp("check")}
            onInstall={() => {
              setAppUpdating(true);
              inApp("install");
            }}
            onAuto={() => inApp(app.auto ? "auto-off" : "auto-on")}
          />
        )}
        <ErrorText>{error}</ErrorText>
      </div>
    </div>
  );
}
