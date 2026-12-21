import { useEffect, useState } from "react";
import { toDataURL } from "qrcode";
import { btnCls, btnPrimaryCls, Panel, SectionTitle } from "../components/common/ui";
import { authClient } from "./client";
import { CodeField, ErrorText, Form, PasswordField } from "./fields";
import { useAction } from "./useAction";

type Pending = "enable" | "disable" | "codes";

const ACTION_LABEL: Record<Pending, string> = { enable: "Turn on", disable: "Turn off", codes: "New backup codes" };

interface Enrolment {
  totpURI: string;
  backupCodes: string[];
}

function BackupCodes({ codes }: { codes: string[] }) {
  return (
    <div>
      <p className="mb-2 text-[12.5px] text-ink-soft">Save these backup codes now. They are shown only once and each works one time.</p>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg bg-chip p-3 font-mono text-[12.5px]">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
    </div>
  );
}

function PasswordForm({ submitLabel, busy, error, onSubmit, onCancel }: {
  submitLabel: string;
  busy: boolean;
  error: string | null;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  return (
    <Form onSubmit={() => onSubmit(password)}>
      <PasswordField label="Your password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={btnPrimaryCls}>
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel} className={btnCls}>
          Cancel
        </button>
      </div>
    </Form>
  );
}

function ConfirmEnrolment({ totpURI, backupCodes, onDone, onCancel }: Enrolment & { onDone: () => void; onCancel: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const { busy, error, run } = useAction();
  const secret = new URL(totpURI).searchParams.get("secret");

  useEffect(() => {
    toDataURL(totpURI, { margin: 2, width: 176 }).then(setQr, () => setQr(null));
  }, [totpURI]);

  return (
    <div className="space-y-3">
      <p className="text-[12.5px] text-ink-soft">Scan this with your authenticator app, or type the secret in by hand.</p>
      <div className="h-44 w-44">{qr && <img src={qr} alt="QR code for your authenticator app" className="rounded-lg" />}</div>
      <code className="block break-all font-mono text-[12px]">{secret}</code>
      <BackupCodes codes={backupCodes} />
      <Form onSubmit={() => run(() => authClient.twoFactor.verifyTotp({ code }), onDone)}>
        <CodeField value={code} onChange={setCode} />
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-2">
          <button type="submit" disabled={busy} className={btnPrimaryCls}>
            Confirm
          </button>
          <button type="button" onClick={onCancel} className={btnCls}>
            Cancel
          </button>
        </div>
      </Form>
    </div>
  );
}

export function TwoFactor({ enabled }: { enabled: boolean }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const { busy, error, run } = useAction();

  const reset = () => {
    setPending(null);
    setEnrolment(null);
    setNewCodes(null);
  };

  const submit = (password: string) => {
    if (pending === "enable") {
      return run(
        () => authClient.twoFactor.enable({ password }),
        ({ data }) => {
          if (data && "totpURI" in data) setEnrolment(data);
        },
      );
    }
    if (pending === "disable") return run(() => authClient.twoFactor.disable({ password }), reset);
    return run(
      () => authClient.twoFactor.generateBackupCodes({ password }),
      ({ data }) => {
        setPending(null);
        setNewCodes(data?.backupCodes ?? null);
      },
    );
  };

  const start = (action: Pending) => {
    reset();
    setPending(action);
  };

  const body = () => {
    if (enrolment) return <ConfirmEnrolment {...enrolment} onDone={reset} onCancel={reset} />;
    if (pending) {
      return <PasswordForm key={pending} submitLabel={ACTION_LABEL[pending]} busy={busy} error={error} onSubmit={submit} onCancel={reset} />;
    }
    if (newCodes) {
      return (
        <div className="space-y-3">
          <BackupCodes codes={newCodes} />
          <button onClick={reset} className={btnCls}>
            Done
          </button>
        </div>
      );
    }
    return null;
  };

  const content = body();

  return (
    <>
      <SectionTitle>Two-factor</SectionTitle>
      <Panel>
        <div className="flex items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1 text-[13px]">
            {enabled ? "On. Signing in with your password also asks for a code." : "Off. Add a code from an authenticator app."}
          </span>
          {!content && enabled && (
            <>
              <button onClick={() => start("codes")} className={btnCls}>
                New backup codes
              </button>
              <button onClick={() => start("disable")} className={btnCls}>
                Turn off
              </button>
            </>
          )}
          {!content && !enabled && (
            <button onClick={() => start("enable")} className={btnPrimaryCls}>
              Turn on
            </button>
          )}
        </div>
        {content && <div className="border-t border-line px-4 py-3">{content}</div>}
      </Panel>
    </>
  );
}
