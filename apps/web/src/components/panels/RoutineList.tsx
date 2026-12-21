import { Pause, Play, Plus, Trash2 } from "lucide-react";
import type { Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { botName, projectName } from "../../lib/bots";
import { routineMenu } from "../../lib/menus";
import { fmtUntil } from "../../lib/time";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { RightClick } from "../common/Menu";
import { Empty, Panel, SectionTitle } from "../common/ui";
import { iconBtnCls, linkCls, rowCls, Wrap } from "./shared";

interface Props {
  snap: Snapshot;
  projectId?: string;
  agentId?: string;
  readOnly?: boolean;
}

/** Scoped, it is a whole tab. Unscoped, it is a bare list for the Routines screen. */
export function RoutineList({ snap, projectId, agentId, readOnly }: Props) {
  const setNewRoutineOpen = useUi((s) => s.setNewRoutineOpen);
  const scoped = Boolean(projectId || agentId);
  const routines = snap.routines.filter(
    (r) => (!projectId || r.projectId === projectId) && (!agentId || r.agentId === agentId),
  );
  const list = (
    <Panel>
      {routines.map((routine) => (
        <RightClick key={routine.id} menu={() => routineMenu(routine, { here: scoped, readOnly })}>
          <div className={cn(rowCls, "flex items-center gap-3 py-3")}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{routine.name}</span>
              <span className="block truncate text-[11.5px] text-ink-faint">
                {routine.schedule}
                {!scoped &&
                  (routine.projectId
                    ? ` · Project: ${projectName(snap, routine.projectId) ?? "removed"}`
                    : ` · Agent: ${botName(snap, routine.agentId) || "removed"}`)}
                {routine.paused ? " · paused" : routine.nextRunAt ? ` · next ${fmtUntil(routine.nextRunAt)}` : ""}
              </span>
            </span>
            {!readOnly && (
              <>
                <button
                  title={routine.paused ? "Resume" : "Pause"}
                  onClick={() => backend.setRoutinePaused(routine.id, !routine.paused)}
                  className={iconBtnCls}
                >
                  {routine.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                </button>
                <button title="Remove" onClick={() => backend.removeRoutine(routine.id)} className={iconBtnCls}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </RightClick>
      ))}
      {routines.length === 0 && <Empty>No routines yet.</Empty>}
    </Panel>
  );
  if (!scoped) return list;
  return (
    <Wrap>
      <SectionTitle
        right={
          !readOnly && (
            <button onClick={() => setNewRoutineOpen(true, projectId ? { projectId } : { agentId })} className={linkCls}>
              <Plus className="h-3 w-3" /> Add a routine
            </button>
          )
        }
      >
        Routines
      </SectionTitle>
      {list}
    </Wrap>
  );
}
