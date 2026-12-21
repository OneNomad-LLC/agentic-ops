import { useState } from "react";
import { btnPrimaryCls } from "../components/common/ui";
import { cn } from "../lib/cn";
import { authClient, type Setup } from "./client";
import { AuthCard } from "./AuthCard";
import { ErrorText, Field, Form, linkCls } from "./fields";
import { useAction } from "./useAction";

const hintCls = "text-[12.5px] leading-relaxed text-ink-soft";

export function ForgotPassword({ setup, email: typed, onBack }: { setup: Setup; email: string; onBack: () => void }) {
  const [email, setEmail] = useState(typed);
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  const onServer = (
    <>
      run <code className="font-mono text-[12px]">agentic-ops reset-link</code> on the server. It prints a link that lets you choose a new password.
    </>
  );

  return (
    <AuthCard title="Forgot your password?">
      {!setup.resetByEmail ? (
        <p className={hintCls}>No mailbox is connected that a link could be sent from. Instead, {onServer}</p>
      ) : sent ? (
        <p className={hintCls}>If {email} is the owner's address, a link is on its way there. It works for an hour. If nothing arrives, {onServer}</p>
      ) : (
        <Form onSubmit={() => run(() => authClient.requestPasswordReset({ email }), () => setSent(true))}>
          <Field label="Email" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          <ErrorText>{error}</ErrorText>
          <button type="submit" disabled={busy} className={cn(btnPrimaryCls, "w-full py-2")}>
            Email me a link
          </button>
        </Form>
      )}
      <button onClick={onBack} className={cn(linkCls, "mt-4")}>
        Back to sign in
      </button>
    </AuthCard>
  );
}

export function NewPassword({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();

  async function save() {
    const result = await authClient.resetPassword({ newPassword: password, token });
    return result.error?.code === "INVALID_TOKEN" ? { error: { message: "This link has expired or was used already. Ask for a new one." } } : result;
  }
  // Every session has ended, so the page starts afresh.
  const signIn = () => window.location.assign("/");

  return (
    <AuthCard title={done ? "Password changed" : "Choose a new password"}>
      {done ? (
        <>
          <p className={cn(hintCls, "mb-4")}>Every device has been signed out.</p>
          <button onClick={signIn} className={cn(btnPrimaryCls, "w-full py-2")}>
            Sign in
          </button>
        </>
      ) : (
        <>
          <Form onSubmit={() => run(save, () => setDone(true))}>
            <Field
              label="New password (at least 12 characters)"
              type="password"
              autoComplete="new-password"
              autoFocus
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <ErrorText>{error}</ErrorText>
            <button type="submit" disabled={busy} className={cn(btnPrimaryCls, "w-full py-2")}>
              Save password
            </button>
          </Form>
          <button onClick={signIn} className={cn(linkCls, "mt-4")}>
            Back to sign in
          </button>
        </>
      )}
    </AuthCard>
  );
}
