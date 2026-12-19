import { useState, type FormEvent } from "react";
import { KeyRound, Trash2 } from "lucide-react";
import type { Project } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { fmtRel } from "../../lib/time";
import { backend } from "../../state/backend";
import { btnPrimaryCls, Empty, inputCls, Panel, SectionTitle } from "../common/ui";
import { iconBtnCls, rowCls } from "./shared";

/** No scroll area of its own: pass it as a child of AccessPanel. */
export function SecretsPanel({ project, readOnly }: { project: Project; readOnly?: boolean }) {
  const [service, setService] = useState("");
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const ready = Boolean(service.trim() && label.trim());
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    backend.addProjectSecret(project.id, service.trim(), label.trim());
    setService("");
    setLabel("");
    setValue("");
  };
  return (
    <section>
      <SectionTitle>Project secrets</SectionTitle>
      <p className="mb-3 text-[12.5px] text-ink-soft">
        Add one only when the work needs its own, such as a client's key. Otherwise the granted accounts are used.
      </p>
      <Panel>
        {project.secrets.map((secret) => (
          <div key={secret.id} className={cn(rowCls, "flex items-center gap-3 py-2.5")}>
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
              <KeyRound className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{secret.service}</span>
              <span className="block truncate text-[11.5px] text-ink-faint">
                {secret.label} · added {fmtRel(secret.addedAt)}
              </span>
            </span>
            {!readOnly && (
              <button title="Remove" onClick={() => backend.removeProjectSecret(project.id, secret.id)} className={iconBtnCls}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
        {project.secrets.length === 0 && <Empty>No secrets. This project uses its granted accounts.</Empty>}
      </Panel>
      {!readOnly && (
        <form onSubmit={add} className="mt-3 flex flex-wrap gap-2">
          <input value={service} onChange={(e) => setService(e.target.value)} placeholder="Service" className={cn(inputCls, "w-40")} />
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label" className={cn(inputCls, "w-48")} />
          <input
            type="password"
            autoComplete="new-password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Value (not stored in this preview)"
            className={cn(inputCls, "min-w-40 flex-1")}
          />
          <button type="submit" disabled={!ready} className={btnPrimaryCls}>
            Add secret
          </button>
        </form>
      )}
    </section>
  );
}
