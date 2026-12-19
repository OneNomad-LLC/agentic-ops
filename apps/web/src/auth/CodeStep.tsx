import { useState } from "react";
import { btnPrimaryCls } from "../components/common/ui";
import { cn } from "../lib/cn";
import { authClient } from "./client";
import { AuthCard } from "./AuthCard";
import { CodeField, ErrorText, Field, Form } from "./fields";
import { useAction } from "./useAction";

const linkCls = "text-[12px] text-accent-ink hover:underline";

export function CodeStep({ onBack }: { onBack: () => void }) {
  const [useBackup, setUseBackup] = useState(false);
  const [code, setCode] = useState("");
  const [trustDevice, setTrustDevice] = useState(false);
  const { busy, error, run } = useAction();

  const verify = () =>
    run(() => {
      const body = { code: code.trim(), trustDevice };
      return useBackup ? authClient.twoFactor.verifyBackupCode(body) : authClient.twoFactor.verifyTotp(body);
    });

  const switchMethod = () => {
    setUseBackup(!useBackup);
    setCode("");
  };

  return (
    <AuthCard title="Two-factor code">
      <Form onSubmit={verify}>
        {useBackup ? (
          <Field label="Backup code" autoComplete="off" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
        ) : (
          <CodeField value={code} onChange={setCode} />
        )}
        <label className="flex items-center gap-2 text-[12.5px] text-ink-soft">
          <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} className="accent-accent" />
          Trust this device for 30 days
        </label>
        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={busy} className={cn(btnPrimaryCls, "w-full py-2")}>
          Verify
        </button>
      </Form>
      <div className="mt-4 flex justify-between">
        <button onClick={switchMethod} className={linkCls}>
          {useBackup ? "Use your authenticator app" : "Use a backup code"}
        </button>
        <button onClick={onBack} className={linkCls}>
          Back
        </button>
      </div>
    </AuthCard>
  );
}
