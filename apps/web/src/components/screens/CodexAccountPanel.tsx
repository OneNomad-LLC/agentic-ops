import { useCallback, useEffect, useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import type { CodexAccount } from "@agentic-ops/shared";
import { ErrorText } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { send } from "../../lib/server";
import { btnCls, btnPrimaryCls, Panel } from "../common/ui";

const POLL_MS = 3000;

const load = () => send<CodexAccount>("/api/codex/account", undefined, "GET");

/** The owner's ChatGPT plan, which bots can use through Codex. OpenAI shows a page where a code from here is typed. */
export function CodexAccountPanel() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [pending, setPending] = useState<{ link: string; code: string } | null>(null);
  const { busy, error, run } = useAction();

  const settle = useCallback((account: CodexAccount | undefined) => {
    if (!account) return;
    setSignedIn(account.signedIn);
    if (account.signedIn) setPending(null);
  }, []);

  useEffect(() => void run(load, (reply) => settle(reply.data)), []);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => load().then((reply) => settle(reply.data), () => {}), POLL_MS);
    return () => clearInterval(timer);
  }, [pending, settle]);

  return (
    <div className="mt-3">
      <Panel>
        <div className="flex items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">ChatGPT</span>
            <span className="block truncate text-[11.5px] text-ink-faint">
              {signedIn === null ? "Checking" : signedIn ? "Signed in. Its models are on every model list." : "Optional. Bots can also run on your ChatGPT plan, through Codex."}
            </span>
          </span>
          {signedIn && (
            <button disabled={busy} onClick={() => void run(() => send<CodexAccount>("/api/codex/sign-out", {}), (reply) => settle(reply.data))} className={btnCls}>
              Sign out
            </button>
          )}
          {signedIn === false && !pending && (
            <button
              disabled={busy}
              onClick={() => void run(() => send<{ link: string; code: string }>("/api/codex/sign-in", {}), ({ data }) => data && setPending(data))}
              className={btnCls}
            >
              {busy ? "Getting a code" : "Sign in with ChatGPT"}
            </button>
          )}
        </div>
        {pending && (
          <div className="space-y-3 border-t border-line px-4 py-3">
            <p className="text-[12.5px] text-ink-soft">Enter this code on OpenAI's page. It works for 15 minutes.</p>
            <div className="flex items-center gap-2">
              <span className="rounded-lg bg-chip px-3 py-1.5 font-mono text-[15px] tracking-wider">{pending.code}</span>
              <button title="Copy the code" onClick={() => void navigator.clipboard.writeText(pending.code)} className="rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink">
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex gap-2">
              <a href={pending.link} target="_blank" rel="noreferrer" className={`${btnPrimaryCls} inline-flex items-center gap-1.5`}>
                Open OpenAI's page <ExternalLink className="h-3 w-3" />
              </a>
              <button
                onClick={() => {
                  setPending(null);
                  void run(() => send("/api/codex/cancel", {}));
                }}
                className={btnCls}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {error && (
          <div className="px-4 pb-3">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
      </Panel>
    </div>
  );
}
