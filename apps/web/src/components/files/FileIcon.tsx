import { File, FileCode2, FileImage, FileText, FileVideo, Globe, Music, Table2, type LucideIcon } from "lucide-react";
import type { FileView } from "@agentic-ops/shared";

const ICONS: Record<FileView, LucideIcon> = { markdown: FileText, image: FileImage, pdf: FileText, video: FileVideo, audio: Music, page: Globe, table: Table2, text: FileCode2, none: File };

export function FileIcon({ view }: { view: FileView }) {
  const Icon = ICONS[view];
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
      <Icon className="h-4 w-4" />
    </span>
  );
}
