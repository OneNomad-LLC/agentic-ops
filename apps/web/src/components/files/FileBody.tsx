import { lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { nameOf, viewUrl, type OpenFile } from "../../lib/files";
import { parseTable } from "../../lib/table";
import { cn } from "../../lib/cn";

const Document = lazy(() => import("./Document"));
const Code = lazy(() => import("./Document").then((made) => ({ default: made.Code })));

const MAX_TEXT = 3 * 1024 * 1024;
const MAX_COLORED = 200 * 1024;
const MAX_ROWS = 1000;

const noteCls = "px-5 py-10 text-center text-[12.5px] text-ink-faint";

function Table({ text, path }: { text: string; path: string }) {
  const rows = parseTable(text, path.toLowerCase().endsWith(".tsv") ? "\t" : undefined);
  const [head = [], ...body] = rows;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr>
            {head.map((cell, i) => (
              <th key={i} className="sticky top-0 whitespace-nowrap border-b border-line bg-panel px-3 py-2 text-left font-semibold">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.slice(0, MAX_ROWS).map((row, i) => (
            <tr key={i} className="border-b border-line last:border-b-0 hover:bg-hover">
              {row.map((cell, j) => (
                <td key={j} className="max-w-md px-3 py-1.5 align-top tabular-nums [overflow-wrap:anywhere]">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {body.length > MAX_ROWS && <p className={noteCls}>{`First ${MAX_ROWS.toLocaleString()} of ${body.length.toLocaleString()} rows`}</p>}
    </div>
  );
}

/** Text in the way its kind asks for. */
export function TextBody({ file, text, compact = false }: { file: OpenFile; text: string; compact?: boolean }) {
  if (file.view === "markdown")
    return (
      <Suspense fallback={null}>
        <div className={compact ? "px-4 py-3" : "mx-auto max-w-[780px] px-8 py-8"}>
          <Document text={text} path={file.path} shelf={file.shelf} />
        </div>
      </Suspense>
    );
  if (file.view === "table") return <Table text={text} path={file.path} />;
  const colored = text.length <= MAX_COLORED && /\.[a-z\d+]+$/i.test(nameOf(file.path));
  return (
    <pre className={cn("whitespace-pre-wrap font-mono leading-relaxed [overflow-wrap:anywhere]", compact ? "px-4 py-3 text-[11.5px]" : "px-6 py-5 text-[12.5px]")}>
      {colored ? (
        <Suspense fallback={text}>
          <Code text={text} path={file.path} />
        </Suspense>
      ) : (
        text
      )}
    </pre>
  );
}

function FetchedText({ file, url }: { file: OpenFile; url: string }) {
  const { data, error } = useQuery({
    queryKey: ["file", url, file.sizeBytes],
    staleTime: 0,
    gcTime: 60_000,
    retry: false,
    queryFn: async () => {
      const reply = await fetch(viewUrl(url));
      if (!reply.ok) throw new Error(((await reply.json().catch(() => null)) as { error?: string } | null)?.error ?? "The file could not be opened.");
      return reply.text();
    },
  });
  const text = data ?? (file.preview && !error ? file.preview : undefined);
  if (error) return <p className={noteCls}>{error.message}</p>;
  if (text === undefined) return <p className={noteCls}>Loading…</p>;
  return text.includes("\0") ? <p className={noteCls}>No preview for this file</p> : <TextBody file={file} text={text} />;
}

/** The whole file, shown as what it is. */
export function FileBody({ file }: { file: OpenFile }) {
  const { url, view, preview, sizeBytes } = file;
  const name = nameOf(file.path);
  const text = view === "markdown" || view === "table" || view === "text";
  if (view === "none" || (text && sizeBytes > MAX_TEXT)) return <p className={noteCls}>{view === "none" ? "No preview for this file" : "Too big to show here"}</p>;
  if (!url) return preview ? <TextBody file={file} text={preview} /> : <p className={noteCls}>Not available in sample data</p>;
  if (text) return <FetchedText file={file} url={url} />;
  const src = viewUrl(url);
  if (view === "image")
    return (
      <div className="grid min-h-full place-items-center p-6">
        <img src={src} alt={name} className="max-w-full" />
      </div>
    );
  if (view === "video" || view === "audio")
    return (
      <div className="grid h-full place-items-center p-6">
        {view === "video" ? <video src={src} controls className="max-h-full max-w-full rounded-lg" /> : <audio src={src} controls className="w-full max-w-lg" />}
      </div>
    );
  // The server says the same about a page, so it has no way to this app wherever it is opened.
  return <iframe title={name} src={src} sandbox={view === "page" ? "allow-scripts" : undefined} className={cn("block h-full w-full", view === "page" && "bg-white")} />;
}
