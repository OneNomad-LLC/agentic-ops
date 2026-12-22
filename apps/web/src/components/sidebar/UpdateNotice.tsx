import { CircleArrowUp } from "lucide-react";
import { Progress } from "../common/Progress";
import { useUpdates } from "../../hooks/useUpdates";
import { useUi } from "../../state/ui";

const rowCls = "mb-1 flex w-full items-center gap-2 rounded-lg bg-accent-soft px-2.5 py-1.5 text-left text-[12px] font-medium text-accent-ink hover:brightness-110";

/** Says when there is a new version, unless it installs itself. */
export function UpdateNotice() {
  const { server, app, outdated } = useUpdates();
  const setTab = useUi((s) => s.setSettingsTab);
  if (outdated)
    return (
      <button onClick={() => window.location.reload()} className={rowCls}>
        <CircleArrowUp className="h-3.5 w-3.5 shrink-0" /> Updated. Reload to use it
      </button>
    );
  const going = [server, app].find((status) => status?.state === "installing");
  if (going)
    return (
      <button onClick={() => setTab("updates")} className={`${rowCls} flex-col !items-stretch`}>
        <span className="flex items-center gap-2">
          <CircleArrowUp className="h-3.5 w-3.5 shrink-0" /> Installing version {going.newer?.version ?? going.current}
        </span>
        {going.progress && <Progress progress={going.progress} />}
      </button>
    );
  const waiting = [server, app].find((status) => status?.newer && (!status.auto || status.state === "failed"));
  if (!waiting?.newer) return null;
  return (
    <button onClick={() => setTab("updates")} className={rowCls}>
      <CircleArrowUp className="h-3.5 w-3.5 shrink-0" /> Version {waiting.newer.version} is out
    </button>
  );
}
