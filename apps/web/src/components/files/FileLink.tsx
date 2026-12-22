import type { ReactNode } from "react";
import { useSnapshot } from "../../hooks/useSnapshot";
import { linkedFile, listedFile, type Shelf } from "../../lib/files";
import { useUi } from "../../state/ui";

/** A link to a file in the bot's folder, which opens here. Without such a file it is only text. */
export function FileLink({ shelf, from = "", href, children }: { shelf: Shelf; from?: string; href: string; children: ReactNode }) {
  const file = linkedFile(useSnapshot(), shelf, from, href);
  const read = useUi((s) => s.read);
  if (!file) return <span title={href}>{children}</span>;
  return (
    <button type="button" onClick={() => read(listedFile(file))} className="cursor-pointer text-left text-accent-ink underline underline-offset-2">
      {children}
    </button>
  );
}
