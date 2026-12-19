import { useState } from "react";
import { Fingerprint } from "lucide-react";
import { btnCls, btnPrimaryCls } from "../components/common/ui";
import { cn } from "../lib/cn";
import { authClient, enabledProviders, PROVIDER_LABEL, type Setup, type SocialProvider } from "./client";
import { AuthCard } from "./AuthCard";
import { CodeStep } from "./CodeStep";
import { ErrorText, Field, Form } from "./fields";
import { useAction } from "./useAction";

/** A failed Google or Apple round trip comes back as ?error=code. */
function redirectError(): string | null {
  const code = new URLSearchParams(window.location.search).get("error");
  return code && `Sign-in failed: ${code.replace(/_/g, " ").toLowerCase()}.`;
}

export function SignIn({ setup }: { setup: Setup }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [returnedError] = useState(redirectError);
  const { busy, error, run } = useAction();

  if (needsCode) return <CodeStep onBack={() => setNeedsCode(false)} />;

  const signInWithPassword = () =>
    run(
      () => authClient.signIn.email({ email, password }),
      ({ data }) => {
        if (data && "twoFactorRedirect" in data) setNeedsCode(true);
      },
    );

  const signInWith = (provider: SocialProvider) =>
    run(() => authClient.signIn.social({ provider, callbackURL: "/", errorCallbackURL: "/" }));

  return (
    <AuthCard title="Sign in">
      <Form onSubmit={signInWithPassword}>
        <Field label="Email" type="email" autoComplete="username webauthn" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <ErrorText>{error ?? returnedError}</ErrorText>
        <button type="submit" disabled={busy} className={cn(btnPrimaryCls, "w-full py-2")}>
          Sign in
        </button>
      </Form>
      <div className="mt-4 space-y-2 border-t border-line pt-4">
        {enabledProviders(setup).map((provider) => (
          <button key={provider} disabled={busy} onClick={() => signInWith(provider)} className={cn(btnCls, "w-full py-2")}>
            Continue with {PROVIDER_LABEL[provider]}
          </button>
        ))}
        <button
          disabled={busy}
          onClick={() => run(() => authClient.signIn.passkey())}
          className={cn(btnCls, "flex w-full items-center justify-center gap-1.5 py-2")}
        >
          <Fingerprint className="h-3.5 w-3.5" /> Sign in with a passkey
        </button>
      </div>
    </AuthCard>
  );
}
