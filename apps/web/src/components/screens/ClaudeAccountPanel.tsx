import { useCallback, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { ClaudeSignInState, Snapshot } from "@agentic-ops/shared";
import { Field, Form, linkCls } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { awaitReturn, openLater } from "../../lib/approval";
import { BACKEND_MODE } from "../../state/backend";
import { cn } from "../../lib/cn";
import { send } from "../../lib/server";
import { btnCls, btnPrimaryCls, SectionTitle } from "../common/ui";
import { PlanAccounts } from "./PlanAccounts";

const POLL_MS = 3000;

interface Approval {
  link: string | null;
  codeLink: string;
  /** The owner carries a code over, because Claude cannot send them back by itself. */
  byCode: boolean;
}

const load = () => send<ClaudeSignInState>("/api/claude/account", undefined, "GET");

function LiveClaudeAccount({ snap }: { snap: Snapshot }) {
  const [state, setState] = useState<ClaudeSignInState | null>(null);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [code, setCode] = useState("");
  const { busy, error, run } = useAction();

  const settle = useCallback((next: ClaudeSignInState | undefined) => {
    if (!next) return;
    setState(next);
    if (!next.waiting) {
      setApproval(null);
      setCode("");
    }
  }, []);

  useEffect(() => void run(load, (reply) => settle(reply.data)), []);
  // Coming back from Claude ends the sign-in on the server, not on this page.
  useEffect(() => {
    if (!approval) return;
    const timer = setInterval(() => load().then((reply) => settle(reply.data), () => {}), POLL_MS);
    return () => clearInterval(timer);
  }, [approval, settle]);

  function signIn(account?: string) {
    const page = openLater();
    void run(
      async () => {
        const reply = await send<Omit<Approval, "byCode">>("/api/claude/sign-in", { account }).catch((failure) => {
          page.close();
          throw failure;
        });
        if (reply.error) page.close();
        return reply;
      },
      async ({ data }) => {
        if (!data) return;
        const byCode = !data.link || !(await awaitReturn("claude", data.link));
        page.go(byCode || !data.link ? data.codeLink : data.link);
        setApproval({ ...data, byCode });
      },
    );
  }

  function useCode() {
    if (!approval) return;
    window.open(approval.codeLink, "_blank", "noopener");
    setApproval({ ...approval, byCode: true });
  }

  function finish() {
    void run(
      async () => {
        const reply = await send<ClaudeSignInState>("/api/claude/code", { code: code.trim() });
        // Claude ends the sign-in after a wrong code, so the next try starts from the button.
        if (reply.error) setApproval(null);
        setCode("");
        return reply;
      },
      ({ data }) => settle(data),
    );
  }

  function cancel() {
    setApproval(null);
    setCode("");
    void run(() => send("/api/claude/cancel", {}));
  }

  return (
    <PlanAccounts
      snap={snap}
      kind="claude"
      name="Claude"
      about={!state ? "Checking" : state.installed ? "Your bots run on your own Claude plan, through Claude Code." : "Claude Code is not installed on the server."}
      signIn={state?.installed && !approval ? signIn : null}
      signOut={(account) => void run(() => send<ClaudeSignInState>("/api/claude/sign-out", { account }), (reply) => settle(reply.data))}
      busy={busy}
      error={error ?? (approval ? null : (state?.problem ?? null))}
    >
      {approval && !approval.byCode && (
        <div className="space-y-3 border-t border-line px-4 py-3">
          <p className="text-[12.5px] text-ink-soft">Approve access on the Claude page. The rest happens by itself.</p>
          <div className="flex flex-wrap items-center gap-2">
            <a href={approval.link ?? approval.codeLink} target="_blank" rel="noreferrer" className={cn(btnCls, "inline-flex items-center gap-1.5")}>
              Open the page again <ExternalLink className="h-3 w-3" />
            </a>
            <button onClick={cancel} className={btnCls}>
              Cancel
            </button>
            <button onClick={useCode} className={cn(linkCls, "ml-auto")}>
              Did not come back? Use a code
            </button>
          </div>
        </div>
      )}
      {approval?.byCode && (
        <Form onSubmit={finish} className="space-y-3 border-t border-line px-4 py-3">
          <p className="text-[12.5px] text-ink-soft">
            Approve access on the Claude page, then paste the code it shows you.{" "}
            <a href={approval.codeLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-ink hover:underline">
              Open the Claude page <ExternalLink className="h-3 w-3" />
            </a>
          </p>
          <Field label="Code from Claude" autoComplete="off" spellCheck={false} autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
          <div className="flex gap-2">
            <button disabled={busy || !code.trim()} className={btnPrimaryCls}>
              Finish signing in
            </button>
            <button type="button" onClick={cancel} className={btnCls}>
              Cancel
            </button>
          </div>
        </Form>
      )}
    </PlanAccounts>
  );
}

/** The plans the bots run on. The sample-data build has no server to sign in from. */
export function ClaudeAccountPanel({ snap }: { snap: Snapshot }) {
  if (BACKEND_MODE === "mock") return null;
  return (
    <>
      <SectionTitle>AI plans</SectionTitle>
      <LiveClaudeAccount snap={snap} />
    </>
  );
}
