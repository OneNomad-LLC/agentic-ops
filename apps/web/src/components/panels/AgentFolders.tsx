import { useEffect, useState } from "react";
import { FolderSymlink, Trash2 } from "lucide-react";
import type { Bot, Snapshot } from "@agentic-ops/shared";
import { ErrorText } from "../../auth/fields";
import { cn } from "../../lib/cn";
import { desktop } from "../../lib/desktop";
import { backend } from "../../state/backend";
import { btnCls, Empty, Panel, SectionTitle } from "../common/ui";
import { iconBtnCls, rowCls } from "./shared";

/** Folders on the owner's own computer. No scroll area of its own: pass it as a child of AccessPanel. */
export function AgentFolders({ snap, agent, readOnly }: { snap: Snapshot; agent: Bot; readOnly?: boolean }) {
  const [step, setStep] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => desktop?.onStep(setStep), []);
  const folders = snap.agentFolders.filter((folder) => folder.agentId === agent.id);
  const share = desktop?.shareFolder;

  async function add() {
    if (!share) return;
    setBusy(true);
    setError(null);
    const result = await share(agent.id).catch(() => ({ error: "That did not work. Try again." }));
    setError(result.error ?? null);
    setBusy(false);
  }

  return (
    <section>
      <SectionTitle>Folders on your computer</SectionTitle>
      <p className="mb-3 text-[12.5px] text-ink-soft">
        {agent.name} can use these while your computer is on and the desktop app is open, and sees nothing else there. Its own files stay on the server.
      </p>
      <Panel>
        {folders.map((folder) => (
          <div key={folder.id} className={cn(rowCls, "flex items-center gap-3 py-2.5")}>
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
              <FolderSymlink className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{folder.name}</span>
              <span title={folder.path} className="block truncate text-[11.5px] text-ink-faint">
                {folder.machine.name}
                {folder.offline && <span className="text-warn-ink"> (offline)</span>} · {folder.path}
              </span>
            </span>
            <span className="shrink-0 text-[12px] text-ink-soft">{folder.readOnly ? "Read only" : "Read and change"}</span>
            {!readOnly && (
              <button title="Remove access. The folder is left as it is." onClick={() => backend.unlinkFolder(folder.id)} className={iconBtnCls}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
        {folders.length === 0 && <Empty>No folders linked.</Empty>}
      </Panel>
      {!readOnly && (
        <div className="mt-3 flex items-center gap-3">
          {share ? (
            <button disabled={busy} onClick={() => void add()} className={btnCls}>
              {busy ? "Linking" : "Link a folder"}
            </button>
          ) : (
            <p className="text-[12px] text-ink-faint">To link a folder, open this page in the desktop app.</p>
          )}
          {busy && step && <span className="text-[12px] text-ink-faint">{step}…</span>}
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}
