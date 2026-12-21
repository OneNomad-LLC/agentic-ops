import { useState } from "react";
import { btnCls, btnPrimaryCls } from "../components/common/ui";
import { cn } from "../lib/cn";
import { AuthCard } from "./AuthCard";
import { authClient } from "./client";
import { ErrorText } from "./fields";
import { useAction } from "./useAction";

/** The desktop app opens the browser at /?desktop=... to be signed in. It stays put while the owner signs in here first. */
export const takeChallenge = () => new URLSearchParams(window.location.search).get("desktop");

export function DesktopApproval({ challenge, onDone }: { challenge: string; onDone: () => void }) {
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  const leave = () => {
    window.history.replaceState(null, "", "/");
    onDone();
  };
  const approve = () =>
    run(
      () => authClient.$fetch<{ code: string }>("/desktop/approve", { method: "POST", body: { challenge } }),
      ({ data }) => {
        if (!data) return;
        setSent(true);
        window.location.href = `agentic-ops://sign-in?code=${data.code}`;
      },
    );
  return (
    <AuthCard title={sent ? "Signed in" : "Sign in to the desktop app?"}>
      <p className="mb-4 text-[12.5px] leading-relaxed text-ink-soft">
        {sent ? "Carry on in the app. You can close this page." : "Only allow this if you just asked for it in the Agentic Ops app on this computer. It gets the same access as this browser."}
      </p>
      <ErrorText>{error}</ErrorText>
      <div className="mt-4 flex gap-2">
        <button onClick={leave} className={cn(btnCls, "flex-1 py-2")}>
          {sent ? "Stay in the browser" : "Not me"}
        </button>
        {!sent && (
          <button disabled={busy} onClick={() => void approve()} className={cn(btnPrimaryCls, "flex-1 py-2")}>
            Allow
          </button>
        )}
      </div>
    </AuthCard>
  );
}
