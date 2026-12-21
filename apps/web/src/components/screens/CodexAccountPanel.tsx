import { useCallback, useEffect, useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import type { SignInState, Snapshot } from "@agentic-ops/shared";
import { linkCls } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { awaitReturn, openLater, returnsByItself } from "../../lib/approval";
import { cn } from "../../lib/cn";
import { send } from "../../lib/server";
import { btnCls, btnPrimaryCls } from "../common/ui";
import { PlanAccounts } from "./PlanAccounts";

const POLL_MS = 3000;

interface Approval {
  link: string;
  /** To type on OpenAI's page, when it cannot send the owner back by itself. */
  code?: string;
  /** The account that is signed in to again. None for a new one. */
  account?: string;
}

const load = () => send<SignInState>("/api/codex/account", undefined, "GET");

/** The owner's ChatGPT plans, which bots can use through Codex. */
export function CodexAccountPanel({ snap }: { snap: Snapshot }) {
  const [pending, setPending] = useState<Approval | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  const settle = useCallback((state: SignInState | undefined) => {
    if (!state) return;
    setProblem(state.problem ?? null);
    if (!state.waiting) setPending(null);
  }, []);

  useEffect(() => void run(load, (reply) => settle(reply.data)), []);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => load().then((reply) => settle(reply.data), () => {}), POLL_MS);
    return () => clearInterval(timer);
  }, [pending, settle]);

  const ask = (byCode: boolean, account?: string) => send<Approval>("/api/codex/sign-in", { byCode, account });
  const getCode = (account?: string) => void run(() => ask(true, account), ({ data }) => data && setPending({ ...data, account }));
  function signIn(account?: string) {
    if (!returnsByItself) return getCode(account);
    const page = openLater();
    void run(
      async () => {
        const reply = await ask(false, account).catch((failure) => {
          page.close();
          throw failure;
        });
        if (reply.error) page.close();
        return reply;
      },
      async ({ data }) => {
        if (!data) return;
        if (await awaitReturn("codex", data.link)) {
          page.go(data.link);
          return setPending({ ...data, account });
        }
        page.close();
        const { data: withCode } = await ask(true, account);
        if (withCode) setPending({ ...withCode, account });
      },
    );
  }

  return (
    <div className="mt-3">
      <PlanAccounts
        snap={snap}
        kind="codex"
        name="ChatGPT"
        about="Optional. Bots can also run on your ChatGPT plan, through Codex."
        signIn={pending ? null : signIn}
        signOut={(account) => void run(() => send<SignInState>("/api/codex/sign-out", { account }), (reply) => settle(reply.data))}
        busy={busy}
        error={error ?? problem}
      >
        {pending && (
          <div className="space-y-3 border-t border-line px-4 py-3">
            {pending.code ? (
              <>
                <p className="text-[12.5px] text-ink-soft">Enter this code on OpenAI's page. It works for 15 minutes.</p>
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-chip px-3 py-1.5 font-mono text-[15px] tracking-wider">{pending.code}</span>
                  <button title="Copy the code" onClick={() => void navigator.clipboard.writeText(pending.code ?? "")} className="rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink">
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              </>
            ) : (
              <p className="text-[12.5px] text-ink-soft">Approve access on OpenAI's page. The rest happens by itself.</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <a href={pending.link} target="_blank" rel="noreferrer" className={cn(pending.code ? btnPrimaryCls : btnCls, "inline-flex items-center gap-1.5")}>
                {pending.code ? "Open OpenAI's page" : "Open the page again"} <ExternalLink className="h-3 w-3" />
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
              {!pending.code && (
                <button disabled={busy} onClick={() => getCode(pending.account)} className={cn(linkCls, "ml-auto")}>
                  Did not come back? Use a code
                </button>
              )}
            </div>
          </div>
        )}
      </PlanAccounts>
    </div>
  );
}
