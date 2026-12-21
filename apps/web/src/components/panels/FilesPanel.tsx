import type { Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { fileMenu } from "../../lib/menus";
import { fmtRel } from "../../lib/time";
import { Empty, fmtBytes, Panel, SectionTitle } from "../common/ui";
import { RightClick } from "../common/Menu";
import { FileName } from "../common/FileName";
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
          <RightClick key={file.id} menu={() => fileMenu(snap, file)}>
            <div className={cn(rowCls, "flex items-center gap-3 py-2 text-[12.5px]")}>
              <FileName file={file} />
              <span className="w-16 shrink-0 text-right tabular-nums text-ink-faint">{fmtBytes(file.sizeBytes)}</span>
              <span className="w-28 shrink-0 truncate text-ink-soft">{authorName(snap, file.byId)}</span>
              <span className="w-16 shrink-0 text-right text-ink-faint">{fmtRel(file.updatedAt)}</span>
            </div>
          </RightClick>
        ))}
        {files.length === 0 && <Empty>No files yet.</Empty>}
      </Panel>
    </Wrap>
  );
}
