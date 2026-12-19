import { Panel, btnCls, SectionTitle } from "../components/common/ui";
import { authClient } from "./client";
import { ErrorText } from "./fields";
import { LinkedAccounts } from "./LinkedAccounts";
import { Passkeys } from "./Passkeys";
import { TwoFactor } from "./TwoFactor";
import { useAction } from "./useAction";

function Account({ name, email }: { name: string; email: string }) {
  const { busy, error, run } = useAction();
  return (
    <>
      <SectionTitle>Account</SectionTitle>
      <Panel>
        <div className="flex items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{name}</span>
            <span className="block truncate text-[11.5px] text-ink-faint">{email}</span>
          </span>
          <button disabled={busy} onClick={() => run(() => authClient.signOut())} className={btnCls}>
            Sign out
          </button>
        </div>
        <ErrorText>{error}</ErrorText>
      </Panel>
    </>
  );
}

export function SecuritySettings() {
  const { data, isPending } = authClient.useSession();
  const user = data?.user;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/40 p-6">
      <div className="mx-auto max-w-3xl">
        {user ? (
          <>
            <Account name={user.name} email={user.email} />
            <TwoFactor enabled={Boolean(user.twoFactorEnabled)} />
            <Passkeys />
            <LinkedAccounts />
          </>
        ) : (
          <p className="text-[12.5px] text-ink-soft">{isPending ? "Loading…" : "Sign in to manage security."}</p>
        )}
      </div>
    </div>
  );
}
