import type { FileEntry } from "@agentic-ops/shared";
import { listedFile } from "../../lib/files";
import { useUi } from "../../state/ui";

const cls = "min-w-0 flex-1 truncate text-left font-mono text-[12px]";

/** The path, which opens the file, or downloads one that cannot be shown. */
export function FileName({ file }: { file: FileEntry }) {
  const read = useUi((s) => s.read);
  const target = listedFile(file);
  if (!target.url) return <span className={cls}>{file.path}</span>;
  if (target.view === "none")
    return (
      <a href={target.url} download title="Download" className={`${cls} hover:underline`}>
        {file.path}
      </a>
    );
  return (
    <button onClick={() => read(target)} title="Open" className={`${cls} hover:underline`}>
      {file.path}
    </button>
  );
}
