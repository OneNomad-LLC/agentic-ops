import { useState } from "react";
import { ExternalLink, Fingerprint } from "lucide-react";
import { btnCls, btnPrimaryCls } from "../components/common/ui";
import { cn } from "../lib/cn";
import { desktop } from "../lib/desktop";
import { authClient, redirectError, type Setup } from "./client";
import { SocialButtons } from "./SocialButtons";
import { AuthCard } from "./AuthCard";
import { CodeStep } from "./CodeStep";
import { ErrorText, Field, Form, linkCls, PasswordField } from "./fields";
import { ForgotPassword } from "./ResetPassword";
import { useAction } from "./useAction";

export function SignIn({ setup }: { setup: Setup }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [forgot, setForgot] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const [returnedError] = useState(redirectError);
  const { busy, error, run } = useAction();

  if (forgot) return <ForgotPassword setup={setup} email={email} onBack={() => setForgot(false)} />;
  if (needsCode) return <CodeStep onBack={() => setNeedsCode(false)} />;

  const signInWithPassword = () =>
    run(
      () => authClient.signIn.email({ email, password }),
      ({ data }) => {
        if (data && "twoFactorRedirect" in data) setNeedsCode(true);
      },
    );

  return (
    <AuthCard title="Sign in">
      {desktop ? (
        <button disabled={busy} onClick={() => void desktop?.signIn()} className={cn(btnCls, "mb-4 flex w-full items-center justify-center gap-1.5 py-2")}>
          <ExternalLink className="h-3.5 w-3.5" /> Sign in with your browser
        </button>
      ) : (
        <SocialButtons setup={setup} busy={busy} run={run} />
      )}
      <Form onSubmit={signInWithPassword}>
        <Field label="Email" type="email" autoComplete="username webauthn" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        <PasswordField label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <ErrorText>{error ?? returnedError}</ErrorText>
        <button type="submit" disabled={busy} className={cn(btnPrimaryCls, "w-full py-2")}>
          Sign in
        </button>
        <button type="button" onClick={() => setForgot(true)} className={linkCls}>
          Forgot your password?
        </button>
      </Form>
      {!desktop && (
        <div className="mt-4 space-y-2 border-t border-line pt-4">
          <button
            disabled={busy}
            onClick={() => run(() => authClient.signIn.passkey())}
            className={cn(btnCls, "flex w-full items-center justify-center gap-1.5 py-2")}
          >
            <Fingerprint className="h-3.5 w-3.5" /> Sign in with a passkey
          </button>
        </div>
      )}
    </AuthCard>
  );
}
