import { useState } from "react";
import { workStatuses, type Snapshot, type WorkStatus } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { botName } from "../../lib/bots";
import { workMenu } from "../../lib/menus";
import { WORK_STATUS_META } from "../../lib/states";
import { fmtRel } from "../../lib/time";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { RightClick } from "../common/Menu";
import { WorkStatusBadge } from "../common/StateBadge";
import { btnPrimaryCls, Empty, inputCls, Panel, SectionTitle } from "../common/ui";
import { linkCls, rowCls, Wrap } from "./shared";
import { Dot, Select } from "../common/Select";

interface Props {
  snap: Snapshot;
  projectId?: string;
  agentId?: string;
  readOnly?: boolean;
}

export function WorkPanel({ snap, projectId, agentId, readOnly }: Props) {
  const setView = useUi((s) => s.setView);
  const [title, setTitle] = useState("");
  const items = snap.workItems.filter((w) =>
    projectId ? w.projectId === projectId : w.projectId === null && w.assigneeId === agentId,
  );
  const add = () => {
    if (!title.trim()) return;
    backend.addWorkItem({ projectId: projectId ?? null, assigneeId: projectId ? null : (agentId ?? null), title: title.trim() });
    setTitle("");
  };
  return (
    <Wrap>
      <SectionTitle
        right={
          <button onClick={() => setView({ kind: "board" })} className={linkCls}>
            Open the board
          </button>
        }
      >
        Work items
      </SectionTitle>
      {!readOnly && (
        <div className="mb-3 flex gap-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="Add an item"
            className={inputCls}
          />
          <button onClick={add} disabled={!title.trim()} className={btnPrimaryCls}>
            Add
          </button>
        </div>
      )}
      <Panel>
        {items.map((item) => (
          <RightClick key={item.id} menu={() => workMenu(snap, item, { here: true, readOnly })}>
            <div className={cn(rowCls, "flex items-center gap-3 py-2.5")}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px]">{item.title}</span>
                <span className="block truncate text-[11.5px] text-ink-faint">
                  {botName(snap, item.assigneeId) || "Unassigned"} · added by{" "}
                  {item.addedBy === "owner" ? "you" : `the ${item.addedBy}`} · {fmtRel(item.updatedAt)}
                </span>
              </span>
              <WorkStatusBadge status={item.status} />
              {!readOnly && (
                <Select
                  ariaLabel={`Status of ${item.title}`}
                  size="compact"
                  align="end"
                  value={item.status}
                  onChange={(status) => backend.moveWorkItem(item.id, status as WorkStatus)}
                  className="w-40 shrink-0"
                  options={workStatuses.map((status) => ({
                    value: status,
                    label: WORK_STATUS_META[status].label,
                    icon: <Dot color={WORK_STATUS_META[status].color} />,
                  }))}
                />
              )}
            </div>
          </RightClick>
        ))}
        {items.length === 0 && <Empty>No work items yet.</Empty>}
      </Panel>
    </Wrap>
  );
}
