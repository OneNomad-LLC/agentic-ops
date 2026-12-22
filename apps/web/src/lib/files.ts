import { fileViewOf, type Bot, type FileEntry, type FileView, type Message, type Snapshot } from "@agentic-ops/shared";
import { remote } from "../state/backend";

type Shown = Extract<Message, { kind: "file" }>;

/** Whose folder a file is in: a project's, an agent's, or the shared personal one when both are null. */
export type Shelf = Pick<FileEntry, "projectId" | "botId">;

/** A file to read in the app. */
export interface OpenFile {
  path: string;
  /** Null in sample data, which has no server to get it from. */
  url: string | null;
  view: FileView;
  sizeBytes: number;
  shelf: Shelf;
  preview?: string;
}

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export const shelfOf = (bot: Bot): Shelf => ({ projectId: bot.projectId, botId: bot.kind === "agent" ? bot.id : null });

export const listedFile = ({ id, path, sizeBytes, projectId, botId }: FileEntry): OpenFile => ({
  path,
  url: remote && `/api/files/${id}`,
  view: fileViewOf(path),
  sizeBytes,
  shelf: { projectId, botId },
});

export const shownFile = ({ id, threadId, path, sizeBytes, view, preview }: Shown, bot: Bot | undefined): OpenFile => ({
  path,
  url: remote && `/api/shown/${threadId}/${id}`,
  view,
  sizeBytes,
  shelf: bot ? shelfOf(bot) : { projectId: null, botId: null },
  preview,
});

export const viewUrl = (url: string) => `${url}?view`;

/** What a link in a bot's text or document points to, if it is one of the files in the same folder. */
export function linkedFile(snap: Snapshot | undefined, shelf: Shelf, from: string, href: string): FileEntry | undefined {
  let path = href.replace(/[?#].*$/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // It has a % that is only a %.
  }
  const base = path.startsWith("/") ? [] : from.split("/").slice(0, -1);
  const parts = path.replace(/^\/workspace(?=\/)/, "").split("/");
  const at = parts.reduce<string[]>((done, part) => (part === ".." ? done.slice(0, -1) : part && part !== "." ? [...done, part] : done), base).join("/");
  return snap?.files.find((file) => file.path === at && file.projectId === shelf.projectId && file.botId === shelf.botId);
}

/** A link with no address of its own, so it means a file. */
export const isFileLink = (href: string) => !/^(#|\/\/|[a-z][a-z\d+.-]*:)/i.test(href);
