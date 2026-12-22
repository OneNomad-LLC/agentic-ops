import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CircleArrowUp } from "lucide-react";
import type { UpdateStatus } from "@agentic-ops/shared";
import { useUpdates } from "../../hooks/useUpdates";
import { useUi } from "../../state/ui";
import { Progress } from "./Progress";
import { btnCls } from "./ui";

/** An update takes a minute or two. After this long the owner may go on without it. */
const TOO_LONG_S = 15 * 60;

function useSecondsSince(start: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, []);
  return Math.max(0, Math.floor((now - start) / 1000));
}

function stepOf({ state, progress }: UpdateStatus, away: boolean): string {
  if (away || state === "ready") return "Starting the new version";
  if (!progress) return "Getting the new version";
  return progress.total <= 10 ? `Step ${progress.done + 1} of ${progress.total}: ${progress.label}` : progress.label;
}

function Going({ status, away, onLeave }: { status: UpdateStatus; away: boolean; onLeave: () => void }) {
  const [opened] = useState(Date.now);
  const seconds = useSecondsSince(status.startedAt ? Date.parse(status.startedAt) : opened);
  const progress = status.state === "ready" ? { label: "", done: 100, total: 100 } : (status.progress ?? { label: "", done: 0, total: 5 });
  return (
    <>
      <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent-ink">
        <CircleArrowUp className="h-5 w-5" />
      </span>
      <Dialog.Title className="mt-4 text-[17px] font-semibold">Updating to version {status.newer?.version ?? status.current}</Dialog.Title>
      <Dialog.Description className="mb-5 mt-1 text-[13px] text-ink-soft">Agentic Ops opens again by itself when this is done.</Dialog.Description>
      <Progress progress={progress} />
      <div className="mt-2.5 flex justify-between gap-3 text-[12px] text-ink-faint">
        <span aria-live="polite">{stepOf(status, away)}</span>
        <span className="shrink-0 tabular-nums">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </span>
      </div>
      {seconds > TOO_LONG_S && (
        <div className="mt-6 border-t border-line pt-4 text-[12.5px] text-ink-soft">
          <p className="mb-3">
            This takes longer than it should.
            {status.startedAt && (
              <>
                {" "}
                On the server, <code>journalctl -u agentic-ops-update</code> says what it is doing.
              </>
            )}
          </p>
          <button onClick={onLeave} className={btnCls}>
            Use the app anyway
          </button>
        </div>
      )}
    </>
  );
}

/** Covers the app while a new version is installed, then loads the new pages. */
export function UpdateLock() {
  const { server, app, away, outdated } = useUpdates();
  const appUpdating = useUi((s) => s.appUpdating);
  const setAppUpdating = useUi((s) => s.setAppUpdating);
  const setTab = useUi((s) => s.setSettingsTab);
  const [left, setLeft] = useState(false);
  const locked = useRef(false);

  const onServer = server?.state === "installing";
  const inApp = appUpdating && (app?.state === "installing" || app?.state === "ready");
  const status = onServer ? server : inApp ? app : undefined;
  const going = status !== undefined;
  const failed = server?.state === "failed" || app?.state === "failed";

  useEffect(() => {
    if (going) {
      locked.current = true;
      return;
    }
    if (outdated) return window.location.reload();
    if (!locked.current) return;
    locked.current = false;
    setLeft(false);
    setAppUpdating(false);
    if (failed) setTab("updates");
  }, [going, outdated, failed]);

  const stay = (event: Event) => event.preventDefault();
  return (
    <Dialog.Root open={going && !left}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-canvas/80 backdrop-blur-md" />
        <Dialog.Content
          onEscapeKeyDown={stay}
          onPointerDownOutside={stay}
          onInteractOutside={stay}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          className="fixed left-1/2 top-1/2 z-[100] w-[min(440px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-line bg-panel p-7 shadow-2xl outline-none"
        >
          {status && <Going status={status} away={onServer && away} onLeave={() => setLeft(true)} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
