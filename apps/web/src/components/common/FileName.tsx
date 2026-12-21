import type { FileEntry } from "@agentic-ops/shared";
import { remote } from "../../state/backend";

const cls = "min-w-0 flex-1 truncate font-mono text-[12px]";

/** The path, which downloads the file when there is a server to get it from. */
export function FileName({ file }: { file: FileEntry }) {
  if (!remote) return <span className={cls}>{file.path}</span>;
  return (
    <a href={`/api/files/${file.id}`} download title="Download" className={`${cls} hover:underline`}>
      {file.path}
    </a>
  );
}
