import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { btnCls } from "../components/common/ui";
import { authClient, loadSetup, type Setup } from "./client";
import { AuthCard } from "./AuthCard";
import { CreateOwner } from "./CreateOwner";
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

  const signedIn = Boolean(session.data);
  useEffect(() => {
    if (signedIn) ownerCreated();
  }, [signedIn]);

  if (signedIn) return children;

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

  return setup.needsOwner ? <CreateOwner setup={setup} /> : <SignIn setup={setup} />;
}
