import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import type { Upload } from "@agentic-ops/shared";
import { upload } from "../lib/upload";

/** Files that are not sent yet, by conversation, so they are still there after a look at another page. */
const drafts = new Map<string, File[]>();
/** What is on the server already, so a second try sends only the rest. */
const sent = new WeakMap<File, Upload>();

/** Copied from a document or a table, there is a picture of it next to the text, and the text is what was meant. */
const pastedFiles = ({ clipboardData: { files, types } }: ClipboardEvent) => (types.includes("text/html") && types.includes("text/plain") ? [] : [...files]);

/** The files to go with the next message: picked, pasted, or dropped anywhere on the page. */
export function useAttachments(name: string) {
  const [files, show] = useState(() => drafts.get(name) ?? []);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const now = useRef(files);

  const set = (next: File[]) => {
    now.current = next;
    drafts.set(name, next);
    show(next);
  };
  const add = (more: File[]) => {
    setProblem(null);
    set([...now.current, ...more]);
  };

  useEffect(() => {
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(true);
    };
    const leave = (event: DragEvent) => event.relatedTarget === null && setDropping(false);
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(false);
      const items = [...(event.dataTransfer?.items ?? [])].filter(({ kind }) => kind === "file");
      const isFolder = (item: DataTransferItem) => item.webkitGetAsEntry()?.isDirectory === true;
      const folders = items.filter(isFolder).length;
      add(items.filter((item) => !isFolder(item)).flatMap((item) => item.getAsFile() ?? []));
      if (folders) setProblem("A folder cannot be attached. Zip it first.");
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [name]);

  return {
    files,
    add,
    remove: (file: File) => set(now.current.filter((entry) => entry !== file)),
    clear: () => set([]),
    problem,
    setProblem,
    dropping,
    /** From 0 to 1 while files are on their way, and null otherwise. */
    progress,
    onPaste(event: ClipboardEvent) {
      const pasted = pastedFiles(event);
      if (pasted.length === 0) return;
      event.preventDefault();
      add(pasted);
    },
    /** Resolves with what the server has now, or null when one did not get there. */
    async upload(): Promise<Upload[] | null> {
      setProblem(null);
      const total = files.reduce((sum, { size }) => sum + size, 0) || 1;
      const done: number[] = files.map((file) => (sent.has(file) ? 1 : 0));
      const tell = () => setProgress(files.reduce((sum, { size }, i) => sum + size * (done[i] ?? 0), 0) / total);
      if (files.length) tell();
      try {
        return await Promise.all(
          files.map(async (file, i) => {
            const there = sent.get(file) ?? (await upload(file, (part) => ((done[i] = part), tell())));
            sent.set(file, there);
            return there;
          }),
        );
      } catch (error) {
        setProblem((error as Error).message);
        return null;
      } finally {
        setProgress(null);
      }
    },
  };
}
export type Attachments = ReturnType<typeof useAttachments>;
