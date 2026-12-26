import { fmtBytes } from "@agentic-ops/shared";
import * as Dialog from "@radix-ui/react-dialog";
import { Download, X } from "lucide-react";
import { nameOf } from "../../lib/files";
import { useUi } from "../../state/ui";
import { btnCls } from "../common/ui";
import { cn } from "../../lib/cn";
import { FileBody } from "./FileBody";
import { FileIcon } from "./FileIcon";

/** One file over the whole app. */
export function FileReader() {
  const file = useUi((s) => s.reading);
  const read = useUi((s) => s.read);
  return (
    <Dialog.Root open={file !== null} onOpenChange={(open) => !open && read(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[2px]" />
        {file && (
          <Dialog.Content
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.currentTarget as HTMLElement).focus();
            }}
            className="fixed left-1/2 top-1/2 z-50 flex h-[calc(100vh-48px)] w-[min(1100px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl outline-none"
          >
            <header className="flex shrink-0 items-center gap-3 border-b border-line px-5 py-3">
              <FileIcon view={file.view} />
              <span className="min-w-0 flex-1">
                <Dialog.Title className="truncate text-[14px] font-semibold">{nameOf(file.path)}</Dialog.Title>
                <span className="block truncate font-mono text-[11px] text-ink-faint">
                  {file.path} · {fmtBytes(file.sizeBytes)}
                </span>
              </span>
              {file.url && (
                <a href={file.url} download className={cn(btnCls, "inline-flex items-center gap-1.5")}>
                  <Download className="h-3.5 w-3.5" /> Download
                </a>
              )}
              <Dialog.Close aria-label="Close" className="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </header>
            <div key={file.url ?? file.path} className="min-h-0 flex-1 overflow-y-auto">
              <FileBody file={file} />
            </div>
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}
