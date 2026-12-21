import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BackupStatus } from "@agentic-ops/shared";
import { ErrorText, Field, Form } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { send } from "../../lib/server";
import { fmtRel } from "../../lib/time";
import { BACKEND_MODE } from "../../state/backend";
import { btnCls, btnPrimaryCls, Chip, fmtBytes, Panel, SectionTitle } from "../common/ui";

const KEY = ["backups"];
const PATH = "/api/backups";

function RecoveryKey({ value, onDone }: { value: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Panel className="space-y-3 p-4">
      <div className="text-[13px] font-medium">Save your recovery key</div>
      <p className="text-[12.5px] text-ink-soft">
        Only this key opens your backups. It is shown once and the server does not keep it. Put it in your password manager, not on this server.
      </p>
      <code className="block rounded-lg bg-canvas px-3 py-2 font-mono text-[12px] [overflow-wrap:anywhere]">{value}</code>
      <div className="flex justify-end gap-2">
        <button onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))} className={btnCls}>
          {copied ? "Copied" : "Copy"}
        </button>
        <button onClick={onDone} className={btnPrimaryCls}>
          I have saved it
        </button>
      </div>
    </Panel>
  );
}

function SetUp({ onKey }: { onKey: (key: string) => void }) {
  const [kind, setKind] = useState<"bucket" | "folder">("bucket");
  const [fields, setFields] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  const input = (name: string, label: string, props: object = {}) => (
    <Field label={label} value={fields[name] ?? ""} onChange={(e) => setFields((before) => ({ ...before, [name]: e.target.value }))} autoComplete="off" {...props} />
  );
  return (
    <Panel className="p-4">
      <div className="mb-4 flex gap-1.5">
        <Chip on={kind === "bucket"} onClick={() => (setKind("bucket"), setFields({}))}>
          S3 storage
        </Chip>
        <Chip on={kind === "folder"} onClick={() => (setKind("folder"), setFields({}))}>
          A folder on the server
        </Chip>
      </div>
      <Form onSubmit={() => void run(() => send<{ recoveryKey: string }>(PATH, fields), ({ data }) => data && onKey(data.recoveryKey))}>
        {kind === "bucket" ? (
          <>
            {input("endpoint", "Address, empty for Amazon", { placeholder: "https://nyc3.digitaloceanspaces.com", type: "url", required: false })}
            {input("region", "Region", { placeholder: "us-east-1", required: !fields.endpoint })}
            {input("bucket", "Bucket")}
            {input("accessKey", "Access key")}
            {input("secretKey", "Secret key", { type: "password", autoComplete: "new-password" })}
          </>
        ) : (
          input("folder", "Full path, best on another disk", { placeholder: "/var/backups/agentic-ops" })
        )}
        <ErrorText>{error}</ErrorText>
        <div className="flex justify-end">
          <button type="submit" disabled={busy} className={btnPrimaryCls}>
            {busy ? "Making the first backup" : "Turn on"}
          </button>
        </div>
      </Form>
    </Panel>
  );
}

export function BackupsView() {
  const client = useQueryClient();
  const [key, setKey] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const { data: status } = useQuery({
    queryKey: KEY,
    enabled: BACKEND_MODE === "remote",
    staleTime: 0,
    queryFn: async () => (await fetch(PATH).then((response) => (response.ok ? response.json() : Promise.reject(new Error("No answer"))))) as BackupStatus,
  });
  const refresh = () => client.invalidateQueries({ queryKey: KEY });

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-2xl">
        <p className="mb-4 text-[12.5px] text-ink-soft">
          Every night at 3:00, chats, notes, memory, settings and folders are packed, encrypted and sent to a place you choose. The last 14 are kept.
          Browser sign-ins, the Claude login and installed packages are left out.
        </p>
        {key ? (
          <RecoveryKey value={key} onDone={() => (setKey(null), void refresh())} />
        ) : status?.target ? (
          <Panel>
            <div className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{status.target}</span>
                <span className="block text-[11.5px] text-ink-faint">
                  {status.lastAt ? `Last one ${fmtRel(status.lastAt)}, ${fmtBytes(status.lastSize ?? 0)}` : "None yet"}
                </span>
              </span>
              <button disabled={busy} onClick={() => void run(() => send(`${PATH}/run`, {}), refresh)} className={btnCls}>
                {busy ? "Working" : "Back up now"}
              </button>
              <button disabled={busy} onClick={() => void run(() => send(PATH, undefined, "DELETE"), refresh)} className={btnCls}>
                Turn off
              </button>
            </div>
            {status.lastError && <p className="border-t border-line px-4 py-3 text-[12px] text-bad-ink">The last try failed: {status.lastError}</p>}
          </Panel>
        ) : status || BACKEND_MODE === "mock" ? (
          <SetUp onKey={setKey} />
        ) : null}
        <ErrorText>{error}</ErrorText>
        <SectionTitle>Getting one back</SectionTitle>
        <p className="text-[12.5px] text-ink-soft">
          On the server, run <code className="font-mono text-[12px]">agentic-ops restore</code> with the file's name. It asks for the recovery key, and
          sets what was there before aside.
        </p>
      </div>
    </div>
  );
}
