import { useState, type FormEvent } from "react";
import { KeyRound, Trash2 } from "lucide-react";
import type { Project } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { fmtRel } from "../../lib/time";
import { ErrorText } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { send } from "../../lib/server";
import { backend, BACKEND_MODE } from "../../state/backend";
import { btnPrimaryCls, Empty, inputCls, Panel, SectionTitle } from "../common/ui";
import { iconBtnCls, rowCls } from "./shared";

/** No scroll area of its own: pass it as a child of AccessPanel. */
export function SecretsPanel({ project, readOnly }: { project: Project; readOnly?: boolean }) {
  const [service, setService] = useState("");
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const { busy, error, run } = useAction();
  const live = BACKEND_MODE === "remote";
  const ready = Boolean(service.trim() && label.trim() && (value || !live) && !busy);
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const clear = () => {
      setService("");
      setLabel("");
      setValue("");
    };
    if (live) return void run(() => send("/api/connections/secrets", { projectId: project.id, service, label, value }), clear);
    backend.addProjectSecret(project.id, service.trim(), label.trim());
    clear();
  };
  return (
    <section>
      <SectionTitle>Project secrets</SectionTitle>
      <p className="mb-3 text-[12.5px] text-ink-soft">
        Add one only when the work needs its own, such as a client's key. The server puts it into requests to the site you name and
        nowhere else. Bots never see it.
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
          <input value={service} onChange={(e) => setService(e.target.value)} placeholder="Site, such as api.example.com" className={cn(inputCls, "w-56")} />
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label" className={cn(inputCls, "w-48")} />
          <input
            type="password"
            autoComplete="new-password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={live ? "Value" : "Value (not stored in this preview)"}
            className={cn(inputCls, "min-w-40 flex-1")}
          />
          <button type="submit" disabled={!ready} className={btnPrimaryCls}>
            Add secret
          </button>
        </form>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}
