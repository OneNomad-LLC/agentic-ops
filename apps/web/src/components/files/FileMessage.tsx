import { Download } from "lucide-react";
import { fmtBytes, type Bot, type Message } from "@agentic-ops/shared";
import { nameOf, shownFile, viewUrl, type OpenFile } from "../../lib/files";
import { useUi } from "../../state/ui";
import { btnCls } from "../common/ui";
import { cn } from "../../lib/cn";
import { TextBody } from "./FileBody";
import { FileIcon } from "./FileIcon";

/** A look at the file in the conversation, or nothing for one that has to be opened. */
function Glance({ file }: { file: OpenFile }) {
  const { view, preview, url } = file;
  const name = nameOf(file.path);
  if (preview) return <TextBody file={file} text={preview} compact />;
  if (!url) return null;
  const src = viewUrl(url);
  if (view === "image") return <img src={src} alt={name} loading="lazy" className="h-72 w-full object-contain p-2" />;
  if (view === "page") return <iframe title={name} src={src} sandbox="allow-scripts" loading="lazy" tabIndex={-1} className="pointer-events-none h-72 w-full bg-white" />;
  return null;
}

/** A file that a bot showed or sent. */
export function FileMessage({ message, bot }: { message: Extract<Message, { kind: "file" }>; bot: Bot | undefined }) {
  const read = useUi((s) => s.read);
  const file = shownFile(message, bot);
  const { view, url, preview } = file;
  const open = view === "none" ? null : () => read(file);
  const plays = url && (view === "video" || view === "audio");
  const glance = preview || (url && (view === "image" || view === "page"));
  return (
    <div className="py-1 pl-[58px] pr-5">
      <div className="max-w-[680px] overflow-hidden rounded-xl border border-line bg-panel">
        <div className="flex items-center gap-3 px-3 py-2.5">
          <FileIcon view={view} />
          <button disabled={!open} onClick={() => open?.()} className="min-w-0 flex-1 text-left enabled:hover:underline">
            <span className="block truncate text-[13px] font-medium">{nameOf(file.path)}</span>
            <span className="block text-[11px] text-ink-faint">{fmtBytes(file.sizeBytes)}</span>
          </button>
          {open && (
            <button onClick={open} className={btnCls}>
              Open
            </button>
          )}
          {url && (
            <a href={url} download title="Download" aria-label={`Download ${nameOf(file.path)}`} className={cn(btnCls, "px-2")}>
              <Download className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
        {plays && (
          <div className="border-t border-line p-3">
            {view === "video" ? <video src={viewUrl(url)} controls preload="metadata" className="h-72 w-full rounded-lg bg-black" /> : <audio src={viewUrl(url)} controls preload="metadata" className="w-full" />}
          </div>
        )}
        {glance && (
          <div onClick={(event) => !(event.target as HTMLElement).closest("a, button") && !window.getSelection()?.toString() && open?.()} className="relative max-h-80 cursor-pointer overflow-hidden border-t border-line">
            <Glance file={file} />
            <div className="pointer-events-none absolute inset-x-0 top-64 h-16 bg-gradient-to-b from-transparent to-panel" hidden={!preview} />
          </div>
        )}
      </div>
    </div>
  );
}
