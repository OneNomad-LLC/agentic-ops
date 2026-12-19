import { useEffect, useState, type ReactNode } from "react";
import { AuthGate } from "./auth/AuthGate";
import { remote } from "./state/backend";
import { btnCls } from "./components/common/ui";

/** Signs in and waits for the server's first snapshot before the app renders. Mock mode skips both. */
export function Boot({ children }: { children: ReactNode }) {
  if (!remote) return <>{children}</>;
  return (
    <AuthGate>
      <Connected>{children}</Connected>
    </AuthGate>
  );
}

function Connected({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"connecting" | "ready" | "failed">("connecting");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState("connecting");
    remote!.connect().then(
      () => live && setState("ready"),
      () => live && setState("failed"),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  if (state === "ready") return <>{children}</>;
  return (
    <div className="grid h-screen place-items-center bg-canvas text-ink">
      {state === "failed" ? (
        <div className="text-center">
          <p className="mb-3 text-[13px] text-ink-soft">Can't reach the server.</p>
          <button className={btnCls} onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : (
        <p className="text-[13px] text-ink-faint">Connecting</p>
      )}
    </div>
  );
}
