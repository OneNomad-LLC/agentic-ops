import { Laptop, Trash2 } from "lucide-react";
import type { Machine, Snapshot } from "@agentic-ops/shared";
import { linkCls } from "../../auth/fields";
import { useSnapshot } from "../../hooks/useSnapshot";
import { machineMenu, renameMachine } from "../../lib/menus";
import { machineUse } from "../../lib/machines";
import { fmtRel } from "../../lib/time";
import { backend } from "../../state/backend";
import { RightClick } from "../common/Menu";
import { btnCls, Empty, Panel } from "../common/ui";
import { iconBtnCls } from "../panels/shared";

const DOWNLOADS = "https://github.com/OneNomad-LLC/agentic-ops/releases/latest";

function Row({ snap, machine }: { snap: Snapshot; machine: Machine }) {
  const { models, folders } = machineUse(snap, machine.id);
  const free = !machine.online && models.length + folders.length === 0;
  return (
    <RightClick menu={() => machineMenu(machine, free)}>
      <div className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-b-0 data-[state=open]:bg-hover">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
          <Laptop className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">
            {machine.name}
            {machine.system && <span className="font-normal text-ink-faint"> · {machine.system}</span>}
          </span>
          <span className="flex items-center gap-1.5 text-[11.5px] text-ink-faint">
            <span className={machine.online ? "h-1.5 w-1.5 rounded-full bg-good-ink" : "h-1.5 w-1.5 rounded-full bg-ink-faint"} />
            {machine.online ? "Connected" : machine.seenAt ? `Away. Last connected ${fmtRel(machine.seenAt)}` : "Away"}
          </span>
          {models.length > 0 && <span className="mt-1 block text-[11.5px] text-ink-soft">Runs {models.join(", ")}</span>}
          {folders.length > 0 && <span className="mt-1 block text-[11.5px] text-ink-soft">Folders for {folders.join(", ")}</span>}
        </span>
        <button onClick={() => renameMachine(machine)} className={btnCls}>
          Rename
        </button>
        {free && (
          <button title={`Remove ${machine.name}`} aria-label={`Remove ${machine.name}`} onClick={() => backend.removeMachine(machine.id)} className={iconBtnCls}>
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </RightClick>
  );
}

/** The owner's computers that run the desktop app. */
export function MachinesView() {
  const snap = useSnapshot();
  if (!snap) return null;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-2xl">
        <p className="mb-4 text-[12.5px] text-ink-soft">
          Computers with the desktop app that are signed in here. Bots can use their models and the folders you link. To add one,{" "}
          <a href={DOWNLOADS} target="_blank" rel="noreferrer" className={linkCls}>
            install the app
          </a>{" "}
          on it and sign in.
        </p>
        <Panel>
          {snap.machines.map((machine) => (
            <Row key={machine.id} snap={snap} machine={machine} />
          ))}
          {snap.machines.length === 0 && <Empty>No computer has connected yet.</Empty>}
        </Panel>
      </div>
    </div>
  );
}
