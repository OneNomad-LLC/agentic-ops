import { useState } from "react";
import { workStatuses, type WorkItem, type WorkStatus } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { WORK_STATUS_META } from "../../lib/states";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { MiniAvatar } from "../avatar/AgentAvatar";

function WorkCard({ item }: { item: WorkItem }) {
  const snap = useSnapshot();
  const business = snap?.businesses.find((b) => b.id === item.businessId);
  const assignee = snap?.agents.find((a) => a.id === item.assigneeAgentId);

  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", item.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      className="cursor-grab rounded-lg border border-line bg-panel p-3 shadow-sm transition-shadow hover:shadow-md active:cursor-grabbing"
    >
      <div className="flex items-start gap-2">
        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: business?.color ?? "#94a3b8" }} />
        <span className="min-w-0 flex-1 text-[13px] font-medium leading-snug">{item.title}</span>
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        {assignee && <MiniAvatar color={assignee.color} shape={assignee.shape} size={18} />}
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-soft">
          {assignee ? assignee.name : "Unassigned"}
        </span>
        {item.teamId && (
          <span className="shrink-0 text-[10.5px] text-ink-faint">
            {snap?.teams.find((t) => t.id === item.teamId)?.name ?? ""}
          </span>
        )}
      </div>
    </div>
  );
}

export function WorkBoard() {
  const snap = useSnapshot();
  const [dragOver, setDragOver] = useState<WorkStatus | null>(null);

  if (!snap) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;

  const drop = (status: WorkStatus) => (e: React.DragEvent) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain");
    if (id) backend.moveWorkItem(id, status);
    setDragOver(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        <span className="text-[14px] font-semibold">Work board</span>
        <span className="text-[12px] text-ink-faint">Drag cards between columns. Moving one wakes its assignee.</span>
      </header>

      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
        {workStatuses.map((status) => {
          const meta = WORK_STATUS_META[status];
          const items = snap.workItems.filter((w) => w.status === status);
          return (
            <div
              key={status}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(status);
              }}
              onDragLeave={() => setDragOver((prev) => (prev === status ? null : prev))}
              onDrop={drop(status)}
              className={cn(
                "flex w-[240px] shrink-0 flex-col rounded-xl border bg-panel/60 transition-colors",
                dragOver === status ? "border-accent bg-accent-soft/40" : "border-line",
              )}
            >
              <div className="flex items-center gap-2 px-3 pb-2 pt-3">
                <span className="h-2 w-2 rounded-full" style={{ background: meta.color }} />
                <span className="text-[12px] font-semibold">{meta.label}</span>
                <span className="ml-auto rounded-full bg-canvas px-1.5 py-0.5 text-[10.5px] font-medium text-ink-faint">
                  {items.length}
                </span>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2.5 pb-3">
                {items.map((item) => (
                  <WorkCard key={item.id} item={item} />
                ))}
                {items.length === 0 && (
                  <div className="rounded-lg border border-dashed border-line/80 px-3 py-6 text-center text-[11.5px] text-ink-faint/70">
                    Drop here
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}