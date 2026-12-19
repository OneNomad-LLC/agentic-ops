import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { btnCls, Empty, inputCls, Panel, SectionTitle } from "../components/common/ui";
import { cn } from "../lib/cn";
import { authClient } from "./client";
import { ErrorText, Form } from "./fields";
import { useAction } from "./useAction";

const iconBtnCls = "rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink disabled:opacity-40";

function PasskeyRow({ id, name, createdAt }: { id: string; name: string; createdAt: Date | string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  const rename = () =>
    run(
      () => authClient.passkey.updatePasskey({ id, name: draft!.trim() }),
      () => setDraft(null),
    );

  return (
    <div className="border-b border-line px-4 py-2.5 last:border-b-0">
      <div className="flex items-center gap-2">
        {draft === null ? (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{name}</span>
              <span className="block text-[11.5px] text-ink-faint">Added {new Date(createdAt).toLocaleDateString()}</span>
            </span>
            <button title="Rename" aria-label={`Rename ${name}`} onClick={() => setDraft(name)} className={iconBtnCls}>
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              title="Remove"
              aria-label={`Remove ${name}`}
              disabled={busy}
              onClick={() => window.confirm(`Remove the passkey "${name}"?`) && run(() => authClient.passkey.deletePasskey({ id }))}
              className={iconBtnCls}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </>
        ) : (
          <Form onSubmit={rename} className="flex flex-1 gap-2">
            <input autoFocus required aria-label="Passkey name" value={draft} onChange={(e) => setDraft(e.target.value)} className={inputCls} />
            <button type="submit" disabled={busy} className={btnCls}>
              Save
            </button>
            <button type="button" onClick={() => setDraft(null)} className={btnCls}>
              Cancel
            </button>
          </Form>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function Passkeys() {
  const list = authClient.useListPasskeys();
  const { busy, error, run } = useAction();
  const passkeys = list.data ?? [];

  return (
    <>
      <SectionTitle
        right={
          <button disabled={busy} onClick={() => run(() => authClient.passkey.addPasskey())} className={cn(btnCls, "inline-flex items-center gap-1.5")}>
            <Plus className="h-3.5 w-3.5" /> Add a passkey
          </button>
        }
      >
        Passkeys
      </SectionTitle>
      <p className="mb-2 text-[12px] text-ink-faint">Sign in without a password. Touch ID works here.</p>
      <ErrorText>{error ?? (list.error ? "Could not load your passkeys." : null)}</ErrorText>
      <Panel>
        {passkeys.map((passkey) => (
          <PasskeyRow key={passkey.id} id={passkey.id} name={passkey.name || "Passkey"} createdAt={passkey.createdAt} />
        ))}
        {passkeys.length === 0 && <Empty>{list.isPending ? "Loading…" : "No passkeys yet."}</Empty>}
      </Panel>
    </>
  );
}
