import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Paperclip, X } from "lucide-react";
import { fileViewOf, fmtBytes, type AttachedFile } from "@agentic-ops/shared";
import type { Attachments } from "../../hooks/useAttachments";
import { cn } from "../../lib/cn";
import { viewUrl, type Shelf } from "../../lib/files";
import { remote } from "../../state/backend";
import { useUi } from "../../state/ui";
import { FileIcon } from "../files/FileIcon";

const chipCls = "flex max-w-60 items-center gap-2 rounded-lg border border-line bg-panel p-1 text-left text-[12px] text-ink";

function Label({ name, sizeBytes }: { name: string; sizeBytes: number }) {
  return (
    <span className="min-w-0 pr-1">
      <span className="block truncate font-medium">{name}</span>
      <span className="block text-[11px] text-ink-faint">{fmtBytes(sizeBytes)}</span>
    </span>
  );
}

function Waiting({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const view = fileViewOf(file.name);
  useEffect(() => {
    if (view !== "image") return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file, view]);
  return (
    <span className={chipCls}>
      {src ? <img src={src} alt="" className="h-8 w-8 shrink-0 rounded-md object-cover" /> : <FileIcon view={view} />}
      <Label name={file.name} sizeBytes={file.size} />
      <button title="Remove" aria-label={`Remove ${file.name}`} onClick={onRemove} className="rounded p-1 text-ink-faint hover:bg-hover hover:text-ink">
        <X className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

/** What goes with the message, how far it is, and where to drop more. */
export function AttachmentTray({ attachments }: { attachments: Attachments }) {
  const { files, remove, progress, dropping } = attachments;
  return (
    <>
      {files.length > 0 && (
        <div className="mb-1.5 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
          {files.map((file, i) => (
            <Waiting key={`${file.name}-${i}`} file={file} onRemove={() => remove(file)} />
          ))}
        </div>
      )}
      {progress !== null && (
        <div role="progressbar" aria-label="Uploading" aria-valuenow={Math.round(progress * 100)} className="mb-1.5 h-1 overflow-hidden rounded-full bg-chip">
          <div className="h-full bg-accent transition-[width]" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      {dropping &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-canvas/70 backdrop-blur-sm">
            <span className="rounded-2xl border border-accent bg-panel px-6 py-4 text-[14px] font-medium">Drop to attach</span>
          </div>,
          document.body,
        )}
    </>
  );
}

export function AttachButton({ attachments }: { attachments: Attachments }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          attachments.add([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <button title="Attach files" aria-label="Attach files" onClick={() => input.current?.click()} className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink">
        <Paperclip className="h-4 w-4" />
      </button>
    </>
  );
}

/** The files that came with a message. */
export function MessageFiles({ files, threadId, shelf, end }: { files: AttachedFile[]; threadId: string; shelf: Shelf; end: boolean }) {
  const read = useUi((s) => s.read);
  return (
    <div className={cn("flex max-w-[70%] flex-wrap items-end gap-1.5", end && "justify-end")}>
      {files.map(({ id, name, path, sizeBytes, view }) => {
        const url = remote && `/api/shown/${threadId}/${id}`;
        const open = () => (view === "none" ? url && window.location.assign(url) : read({ path: path ?? name, url, view, sizeBytes, shelf }));
        if (view === "image" && url)
          return (
            <button key={id} title={name} onClick={open} className="overflow-hidden rounded-xl border border-line bg-panel">
              <img src={viewUrl(url)} alt={name} loading="lazy" className="h-40 max-w-72 object-contain" />
            </button>
          );
        return (
          <button key={id} title={`${view === "none" ? "Download" : "Open"} ${name}`} onClick={open} className={cn(chipCls, "hover:bg-hover")}>
            <FileIcon view={view} />
            <Label name={name} sizeBytes={sizeBytes} />
          </button>
        );
      })}
    </div>
  );
}
