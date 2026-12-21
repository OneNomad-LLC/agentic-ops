import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { btnCls } from "../components/common/ui";
import { authClient, loadSetup, resetToken, type Setup } from "./client";
import { AuthCard } from "./AuthCard";
import { CreateOwner } from "./CreateOwner";
import { DesktopApproval, takeChallenge } from "./DesktopApproval";
import { NewPassword } from "./ResetPassword";
import { SignIn } from "./SignIn";

function useSetup() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    loadSetup().then(setSetup, () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  const ownerCreated = () => setSetup((current) => current && { ...current, needsOwner: false });
  return { setup, failed, load, ownerCreated };
}

export function AuthGate({ children }: { children: ReactNode }) {
  const { setup, failed, load, ownerCreated } = useSetup();
  const session = authClient.useSession();
  // The session goes pending again during sign-in, which must not unmount the form.
  const [sessionLoaded, setSessionLoaded] = useState(false);
  if (!sessionLoaded && !session.isPending) setSessionLoaded(true);

  const [challenge, setChallenge] = useState(takeChallenge);
  const signedIn = Boolean(session.data);
  useEffect(() => {
    if (signedIn) ownerCreated();
  }, [signedIn]);

  if (resetToken) return <NewPassword token={resetToken} />;
  if (signedIn) return challenge ? <DesktopApproval challenge={challenge} onDone={() => setChallenge(null)} /> : children;

  if (failed || (sessionLoaded && session.error && session.error.status !== 401)) {
    return (
      <AuthCard title="Can't reach the server">
        <button
          onClick={() => {
            load();
            session.refetch();
          }}
          className={btnCls}
        >
          Try again
        </button>
      </AuthCard>
    );
  }

  if (!setup || !sessionLoaded) {
    return (
      <div className="grid h-full place-items-center bg-canvas">
        <Loader2 aria-label="Loading" className="h-5 w-5 animate-spin text-ink-faint" />
      </div>
    );
  }

  if (setup.locked) {
    return (
      <AuthCard title="Open your setup link">
        <p className="text-[12.5px] leading-relaxed text-ink-soft">
          This server has no owner yet. To make sure that it is you, open the link the installer printed. To see it again, run{" "}
          <code className="font-mono text-[12px]">agentic-ops setup-link</code> on the server.
        </p>
      </AuthCard>
    );
  }

  return setup.needsOwner ? <CreateOwner setup={setup} /> : <SignIn setup={setup} />;
}
