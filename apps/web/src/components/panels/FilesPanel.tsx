import type { Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { fmtRel } from "../../lib/time";
import { Empty, fmtBytes, Panel, SectionTitle } from "../common/ui";
import { authorName, rowCls, Wrap } from "./shared";

export function FilesPanel({ snap, projectId, botId }: { snap: Snapshot; projectId?: string; botId?: string; readOnly?: boolean }) {
  const files = snap.files
    .filter((f) => (projectId ? f.projectId === projectId : f.botId === botId))
    .sort((a, b) => a.path.localeCompare(b.path));
  const localFolder = snap.projects.find((p) => p.id === projectId)?.localFolder;
  return (
    <Wrap>
      <SectionTitle
        right={
          <span className="font-mono text-[11.5px] text-ink-faint">
            {localFolder ? `linked to ${localFolder}` : "server folder"}
          </span>
        }
      >
        Files
      </SectionTitle>
      <Panel>
        {files.map((file) => (
          <div key={file.id} className={cn(rowCls, "flex items-center gap-3 py-2 text-[12.5px]")}>
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{file.path}</span>
            <span className="w-16 shrink-0 text-right tabular-nums text-ink-faint">{fmtBytes(file.sizeBytes)}</span>
            <span className="w-28 shrink-0 truncate text-ink-soft">{authorName(snap, file.byId)}</span>
            <span className="w-16 shrink-0 text-right text-ink-faint">{fmtRel(file.updatedAt)}</span>
          </div>
        ))}
        {files.length === 0 && <Empty>No files yet.</Empty>}
      </Panel>
    </Wrap>
  );
}
