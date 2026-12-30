import { useEffect, useState } from "react";
import { FolderSymlink } from "lucide-react";
import type { Project } from "@agentic-ops/shared";
import { desktop } from "../../lib/desktop";
import { backend } from "../../state/backend";
import { btnCls, Panel, SectionTitle } from "../common/ui";

/** Where the project's work happens: a folder on the server, or one on the owner's own computer. */
export function FolderSection({ project, readOnly }: { project: Project; readOnly: boolean }) {
  const [step, setStep] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => desktop?.onStep(setStep), []);

  async function link() {
    setBusy(true);
    setError(null);
    const result = await desktop!.linkFolder(project.id).catch(() => ({ error: "That did not work. Try again." }));
    if (result.error) setError(result.error);
    setBusy(false);
  }

  const { localFolder, localMachine, localOffline, localDirect } = project;
  const detail = localFolder ? `On ${localMachine?.name}${localOffline ? " (offline). Work is waiting for it." : localDirect ? ". Bots can also run commands on that computer itself." : ""}` : desktop ? null : "Link a folder from the desktop app.";

  return (
    <>
      <SectionTitle>Folder</SectionTitle>
      <Panel>
        <div className="flex items-center gap-3 px-4 py-3">
          <FolderSymlink className="h-4 w-4 shrink-0 text-ink-faint" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{localFolder ?? "On the server"}</span>
            {(detail || (step && busy)) && <span className="block text-[11.5px] text-ink-faint">{step && busy ? `${step}…` : detail}</span>}
          </span>
          {!readOnly && localFolder && (
            <button onClick={() => backend.unlinkFolder(project.id)} title="Go back to the server folder. Yours is kept." className={btnCls}>
              Unlink
            </button>
          )}
          {!readOnly && !localFolder && desktop && (
            <button disabled={busy} onClick={() => void link()} className={btnCls}>
              {busy ? "Linking" : "Link a folder"}
            </button>
          )}
        </div>
        {error && <p className="border-t border-line px-4 py-3 text-[12px] text-bad-ink">{error}</p>}
      </Panel>
    </>
  );
}
