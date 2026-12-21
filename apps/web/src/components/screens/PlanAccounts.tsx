import type { ReactNode } from "react";
import type { AiAccount, AiLogin, Snapshot } from "@agentic-ops/shared";
import { ErrorText, linkCls } from "../../auth/fields";
import { cn } from "../../lib/cn";
import { backend } from "../../state/backend";
import { btnCls, btnPrimaryCls, Panel, Toggle } from "../common/ui";

const time = (at: string) => new Date(at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

function describe({ plan, usage }: AiAccount): string {
  const parts = plan ? [`${plan.charAt(0).toUpperCase()}${plan.slice(1)}`] : [];
  if (usage && usage.sessionPct >= 100 && usage.sessionResetsAt) parts.push(`session limit reached, resets ${time(usage.sessionResetsAt)}`);
  else if (usage) parts.push(`${Math.round(usage.weekPct)}% of the week used, resets ${time(usage.weekResetsAt)}`);
  return parts.join(" · ") || "Signed in";
}

interface Props {
  snap: Snapshot;
  kind: AiLogin;
  name: string;
  /** Shown while no account is signed in. */
  about: string;
  /** Null while signing in is not possible. */
  signIn: ((account?: string) => void) | null;
  signOut: (account: string) => void;
  busy: boolean;
  error: string | null;
  /** The sign-in under way. */
  children: ReactNode;
}

/** The owner's subscriptions of one kind, in the order work uses them. */
export function PlanAccounts({ snap, kind, name, about, signIn, signOut, busy, error, children }: Props) {
  const accounts = snap.aiAccounts.filter((account) => account.kind === kind);
  const { switchAccounts } = snap.workspace;
  const switching = switchAccounts.includes(kind);
  const several = accounts.length > 1;
  const toggle = () => backend.updateWorkspace({ switchAccounts: switching ? switchAccounts.filter((entry) => entry !== kind) : [...switchAccounts, kind] });

  return (
    <Panel>
      {accounts.length === 0 && (
        <div className="flex items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium">{name}</span>
            <span className="block text-[11.5px] text-ink-faint">{about}</span>
          </span>
          {signIn && (
            <button disabled={busy} onClick={() => signIn()} className={kind === "claude" ? btnPrimaryCls : btnCls}>
              Sign in with {name}
            </button>
          )}
        </div>
      )}
      {accounts.map((account, i) => (
        <div key={account.id} className={cn("flex items-center gap-3 px-4 py-3", i > 0 && "border-t border-line")}>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">
              {account.email ?? (several ? `${name} account ${i + 1}` : name)}
              {several && i === 0 && <span className="ml-2 rounded-full bg-chip px-2 py-0.5 text-[11px] font-normal text-ink-soft">Used first</span>}
            </span>
            <span className={cn("block truncate text-[11.5px]", account.signedIn ? "text-ink-faint" : "text-warn-ink")}>
              {account.signedIn ? `${name} ${describe(account)}` : "Signed out"}
            </span>
          </span>
          {several && i > 0 && (
            <button onClick={() => backend.useAccountFirst(account.id)} className={linkCls}>
              Use first
            </button>
          )}
          {!account.signedIn && signIn && (
            <button disabled={busy} onClick={() => signIn(account.id)} className={btnPrimaryCls}>
              Sign in again
            </button>
          )}
          <button disabled={busy} onClick={() => signOut(account.id)} className={btnCls}>
            {account.signedIn ? "Sign out" : "Remove"}
          </button>
        </div>
      ))}
      {several && (
        <div className="flex items-center gap-3 border-t border-line px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium">Switch accounts at a limit</span>
            <span className="block text-[11.5px] text-ink-faint">
              {switching ? "When an account reaches its limit, work carries on with the next one, and goes back once the limit resets." : "Off. Only the first account is used, and work waits when it reaches its limit."}
            </span>
          </span>
          <Toggle on={switching} onToggle={toggle} label={`Switch ${name} accounts at a limit`} />
        </div>
      )}
      {accounts.length > 0 && signIn && (
        <div className="border-t border-line px-4 py-2.5">
          <button disabled={busy} onClick={() => signIn()} className={linkCls}>
            Add another {name} account
          </button>
        </div>
      )}
      {children}
      {error && (
        <div className="px-4 pb-3">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </Panel>
  );
}
