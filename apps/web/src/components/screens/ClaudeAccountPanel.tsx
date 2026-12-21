import { useCallback, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { ClaudeAccount } from "@agentic-ops/shared";
import { ErrorText, Field, Form } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { BACKEND_MODE } from "../../state/backend";
import { btnCls, btnPrimaryCls, Panel, SectionTitle } from "../common/ui";

const POLL_MS = 3000;

type Reply<T> = { data?: T; error?: { message: string } };

async function request<T>(path: string, body?: unknown): Promise<Reply<T>> {
  const response = await fetch(`/api/claude/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const reply = await response.json();
  return response.ok ? { data: reply as T } : { error: { message: (reply as { error: string }).error } };
}

const planName = (plan: string | undefined) => (plan ? `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)}` : "Claude");

function describe(account: ClaudeAccount | null) {
  if (!account) return "Checking";
  if (!account.installed) return "Claude Code is not installed on the server.";
  if (account.signedIn) return account.email ?? "Signed in";
  return "Your bots run on your own Claude plan, through Claude Code.";
}

function LiveClaudeAccount() {
  const [account, setAccount] = useState<ClaudeAccount | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const { busy, error, run } = useAction();

  const settle = useCallback((next: ClaudeAccount | undefined) => {
    if (!next) return;
    setAccount(next);
    if (next.signedIn) {
      setLink(null);
      setCode("");
    }
  }, []);
  const load = useCallback(() => request<ClaudeAccount>("account"), []);

  useEffect(() => void run(load, (reply) => settle(reply.data)), []);
  // A browser on the same machine as the server can finish the sign-in without a code.
  useEffect(() => {
    if (!link) return;
    const timer = setInterval(() => load().then((reply) => settle(reply.data), () => {}), POLL_MS);
    return () => clearInterval(timer);
  }, [link, load, settle]);

  function signIn() {
    // Opened before the wait, because browsers block windows that open later.
    const page = window.open("", "_blank");
    if (page) page.opener = null;
    void run(
      async () => {
        const reply = await request<{ link: string }>("sign-in", {}).catch((failure) => {
          page?.close();
          throw failure;
        });
        if (reply.error) page?.close();
        return reply;
      },
      ({ data }) => {
        if (!data) return;
        if (page) page.location.href = data.link;
        setLink(data.link);
      },
    );
  }

  function finish() {
    void run(
      async () => {
        const reply = await request<ClaudeAccount>("code", { code: code.trim() });
        // Claude ends the sign-in after a wrong code, so the next try starts from the button.
        if (reply.error) setLink(null);
        setCode("");
        return reply;
      },
      ({ data }) => settle(data),
    );
  }

  function cancel() {
    setLink(null);
    setCode("");
    void run(() => request("cancel", {}));
  }

  return (
    <Panel>
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{account?.signedIn ? planName(account.plan) : "Claude"}</span>
          <span className="block truncate text-[11.5px] text-ink-faint">{describe(account)}</span>
        </span>
        {account?.signedIn && (
          <button disabled={busy} onClick={() => run(() => request<ClaudeAccount>("sign-out", {}), (r) => settle(r.data))} className={btnCls}>
            Sign out
          </button>
        )}
        {account?.installed && !account.signedIn && !link && (
          <button disabled={busy} onClick={signIn} className={btnPrimaryCls}>
            Sign in with Claude
          </button>
        )}
      </div>
      {link && (
        <Form onSubmit={finish} className="space-y-3 border-t border-line px-4 py-3">
          <p className="text-[12.5px] text-ink-soft">
            Approve access on the Claude page, then paste the code it shows you.{" "}
            <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-ink hover:underline">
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
      {error && (
        <div className="px-4 pb-3">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </Panel>
  );
}

/** The plan the bots run on. The sample-data build has no server to sign in from. */
export function ClaudeAccountPanel() {
  if (BACKEND_MODE === "mock") return null;
  return (
    <>
      <SectionTitle>AI plan</SectionTitle>
      <LiveClaudeAccount />
    </>
  );
}
