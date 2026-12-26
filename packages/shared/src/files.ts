/** How the app shows a file. none: it can only be downloaded. */
export const fileViews = ["markdown", "image", "pdf", "video", "audio", "page", "table", "text", "none"] as const;
export type FileView = (typeof fileViews)[number];

const TYPES: Record<string, [FileView, string]> = {
  md: ["markdown", "text/plain; charset=utf-8"],
  markdown: ["markdown", "text/plain; charset=utf-8"],
  mdx: ["markdown", "text/plain; charset=utf-8"],
  png: ["image", "image/png"],
  jpg: ["image", "image/jpeg"],
  jpeg: ["image", "image/jpeg"],
  gif: ["image", "image/gif"],
  webp: ["image", "image/webp"],
  avif: ["image", "image/avif"],
  bmp: ["image", "image/bmp"],
  ico: ["image", "image/x-icon"],
  svg: ["image", "image/svg+xml"],
  pdf: ["pdf", "application/pdf"],
  mp4: ["video", "video/mp4"],
  m4v: ["video", "video/mp4"],
  mov: ["video", "video/mp4"],
  webm: ["video", "video/webm"],
  mp3: ["audio", "audio/mpeg"],
  m4a: ["audio", "audio/mp4"],
  wav: ["audio", "audio/wav"],
  ogg: ["audio", "audio/ogg"],
  flac: ["audio", "audio/flac"],
  html: ["page", "text/html; charset=utf-8"],
  htm: ["page", "text/html; charset=utf-8"],
  csv: ["table", "text/plain; charset=utf-8"],
  tsv: ["table", "text/plain; charset=utf-8"],
};

const BINARY = new Set(
  "7z aac ai apk app avi bin blend bz2 class db dmg doc docx dylib eot exe fbx fig glb gz heic iso jar key mkv mpg numbers o obj odp ods odt otf pages parquet pkg ppt pptx psd pyc rar rpm so sqlite tar tgz tif tiff ttf wasm wma woff woff2 xls xlsx xz zip zst".split(" "),
);

export const MAX_UPLOAD_MB = 200;

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const extensionOf = (path: string) => /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";

export const fileViewOf = (path: string): FileView => TYPES[extensionOf(path)]?.[0] ?? (BINARY.has(extensionOf(path)) ? "none" : "text");

/** What the browser is told a file is when it shows it. */
export const contentTypeOf = (path: string): string => TYPES[extensionOf(path)]?.[1] ?? "text/plain; charset=utf-8";
