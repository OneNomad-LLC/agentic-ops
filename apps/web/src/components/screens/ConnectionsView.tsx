import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import {
  AI_PROVIDER_FORMS,
  aiProviderKinds,
  CONNECT_FORMS,
  CONNECTION_KINDS,
  connectionKinds,
  type AiProvider,
  type ConnectForm,
  type Connection,
  type ConnectionKind,
  type Snapshot,
} from "@agentic-ops/shared";
import { ErrorText, Form, linkCls } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { useSnapshot } from "../../hooks/useSnapshot";
import { activeAgents } from "../../lib/bots";
import { cn } from "../../lib/cn";
import { CONNECTION_ICONS } from "../../lib/icons";
import { desktop } from "../../lib/desktop";
import { connectionMenu } from "../../lib/menus";
import { send } from "../../lib/server";
import { backend, BACKEND_MODE } from "../../state/backend";
import { Modal } from "../common/Modal";
import { RightClick } from "../common/Menu";
import { btnCls, btnPrimaryCls, inputCls, Panel, SectionTitle, Toggle } from "../common/ui";
import { ClaudeAccountPanel } from "./ClaudeAccountPanel";
import { CodexAccountPanel } from "./CodexAccountPanel";
import { LocalModels } from "./LocalModels";

/** Several mailboxes or tool servers are normal. One of anything else is enough. */
const MANY: ConnectionKind[] = ["gmail", "imap", "calendar", "github", "digitalocean", "cloudflare", "resend", "mcp"];

function usedBy(snap: Snapshot, grantedTo: string[]): string {
  const projects = snap.projects.filter((p) => grantedTo.includes(p.id) && p.status !== "archived").length;
  const agents = activeAgents(snap).filter((a) => grantedTo.includes(a.id)).length;
  const parts = [
    projects ? `${projects} ${projects === 1 ? "project" : "projects"}` : "",
    agents ? `${agents} ${agents === 1 ? "agent" : "agents"}` : "",
  ].filter(Boolean);
  return parts.length ? `Used by ${parts.join(" and ")}` : "Not used by any project or agent";
}

interface Target {
  title: string;
  form: ConnectForm;
  path: string;
  body: Record<string, unknown>;
}

/** replace signs in again to that one, keeping who may use it. */
const accountTarget = (kind: ConnectionKind, replace?: Connection): Target | null => {
  const form = CONNECT_FORMS[kind];
  return form ? { title: CONNECTION_KINDS[kind].label, form, path: "/api/connections", body: { kind, replaceId: replace?.id } } : null;
};

/** Has the owner sign in on the service's own page, and waits for them to come back. */
function SignIn({ target: { title, form, body }, onDone, onToken }: { target: Target; onDone: () => void; onToken: () => void }) {
  const server = body.kind === "mcp" && !body.replaceId;
  const [values, setValues] = useState<Record<string, string>>({});
  const [begun, setBegun] = useState<{ id: string; link: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (!begun) return;
    const timer = setInterval(async () => {
      const reply = await fetch(`/api/connections/login/${begun.id}`).catch(() => null);
      const state = reply?.ok ? ((await reply.json()) as { waiting: boolean; problem?: string | null }) : null;
      if (!state || state.waiting) return;
      clearInterval(timer);
      setBegun(null);
      if (state.problem) setProblem(state.problem);
      else onDone();
    }, 1200);
    return () => clearInterval(timer);
  }, [begun, onDone]);
  const stop = () => {
    if (begun) void send(`/api/connections/login/${begun.id}`, undefined, "DELETE");
    onDone();
  };
  const begin = () => {
    setProblem(null);
    void run(
      () => send<{ id: string; link: string }>("/api/connections/login", { ...body, fields: values }),
      ({ data }) => setBegun(data ?? null),
    );
  };
  return (
    <Form onSubmit={begin} className="space-y-3 p-5">
      <p className="text-[12.5px] leading-relaxed text-ink-soft">
        {begun ? "Carry on in your browser. This closes by itself once you are signed in." : <>You sign in on {server ? "the server's" : `${title}'s`} own page, so your password never comes here. {form.login} Whatever a bot wants to change still asks you first.</>}
      </p>
      {server &&
        !begun &&
        form.fields.filter(({ secret }) => !secret).map((field) => (
          <label key={field.name} className="block text-[12px] text-ink-soft">
            <span className="mb-1 block">{field.label}</span>
            <input className={inputCls} required autoComplete="off" placeholder={field.placeholder} value={values[field.name] ?? ""} onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))} />
          </label>
        ))}
      <ErrorText>{error ?? problem}</ErrorText>
      <div className="flex items-center justify-end gap-2">
        {!begun && (
          <button type="button" onClick={onToken} className={cn(linkCls, "mr-auto")}>
            Use a token instead
          </button>
        )}
        <button type="button" onClick={stop} className={btnCls}>
          Cancel
        </button>
        {begun ? (
          <a href={begun.link} target="_blank" rel="noreferrer" className={cn(btnPrimaryCls, "inline-flex items-center gap-1.5")}>
            Open the sign-in page <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ) : (
          <button type="submit" disabled={busy} className={btnPrimaryCls}>
            {busy ? "One moment" : "Sign in"}
          </button>
        )}
      </div>
    </Form>
  );
}

function DetailsForm({ target, onDone }: { target: Target; onDone: () => void }) {
  const { form, path, body } = target;
  const [byToken, setByToken] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  // In the desktop app, localhost is the computer it runs on. The server gets there through the app.
  const here = desktop && body.kind === "server" && path === "/api/models" ? desktop : null;
  async function connect() {
    const url = here && URL.canParse(values.url ?? "") ? new URL(values.url ?? "") : null;
    if (!here || !url || !["localhost", "127.0.0.1"].includes(url.hostname)) return send(path, { ...body, fields: values });
    const { machine, error } = await here.shareModel(Number(url.port) || 80);
    if (!machine) return { error: { message: error ?? "Your computer was not shared, so nothing was connected." } };
    return send(path, { ...body, fields: { ...values, machine } });
  }
  const submit = () => void run(connect, onDone);
  if (form.login && !byToken) return <SignIn target={target} onDone={onDone} onToken={() => setByToken(true)} />;
  return (
    <Form onSubmit={submit} className="space-y-3 p-5">
      <p className="text-[12.5px] leading-relaxed text-ink-soft">
        {form.help}{" "}
        {here && "For one on this computer, use its localhost address, such as http://localhost:11434. "}
        {form.link && (
          <a href={form.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-ink hover:underline">
            Open that page <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </p>
      {form.fields.map((field) => (
        <label key={field.name} className="block text-[12px] text-ink-soft">
          <span className="mb-1 block">{field.label}</span>
          <input
            className={inputCls}
            required={!field.optional}
            type={field.secret ? "password" : "text"}
            autoComplete={field.secret ? "new-password" : "off"}
            placeholder={field.placeholder}
            value={values[field.name] ?? ""}
            onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
          />
        </label>
      ))}
      <ErrorText>{error}</ErrorText>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={btnPrimaryCls}>
          {busy ? "Checking" : "Connect"}
        </button>
      </div>
    </Form>
  );
}

function ModelProviders({ providers, onAdd }: { providers: AiProvider[]; onAdd: (target: Target) => void }) {
  const { busy, error, run } = useAction();
  return (
    <>
      <SectionTitle>Other models</SectionTitle>
      <p className="mb-4 text-[12.5px] text-ink-soft">
        Optional. Bots can run on these, or move to them when the plan runs out. The order is under Director, Settings.
      </p>
      <Panel>
        {providers.filter((provider) => provider.kind !== "codex").map((provider) => (
          <div key={provider.id} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">
                {provider.label} <span className="font-normal text-ink-faint">· {provider.paid ? "paid by use" : "free to use"}</span>
                {provider.machine && (
                  <span className={cn("font-normal", provider.machine.away ? "text-warn-ink" : "text-ink-faint")}>
                    {" "}
                    · on {provider.machine.name}
                    {provider.machine.away && ", which is away"}
                  </span>
                )}
              </span>
              <span className="block truncate font-mono text-[11.5px] text-ink-faint">{provider.models.join(", ")}</span>
            </span>
            <button disabled={busy} onClick={() => void run(() => send(`/api/models/${provider.id}`, undefined, "DELETE"))} className={btnCls}>
              Remove
            </button>
          </div>
        ))}
        {aiProviderKinds
          .filter((kind) => kind === "server" || !providers.some((provider) => provider.kind === kind))
          .map((kind) => {
            const form = AI_PROVIDER_FORMS[kind];
            return (
              <div key={kind} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink-soft">{form.label}</span>
                  <span className="block truncate text-[11.5px] text-ink-faint">{form.description}</span>
                </span>
                <button
                  onClick={() => onAdd({ title: form.label, form, path: "/api/models", body: { kind } })}
                  className={cn(btnCls, "inline-flex shrink-0 items-center gap-1.5")}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>
            );
          })}
      </Panel>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

function ConnectionRow({ snap, connection, onSignIn }: { snap: Snapshot; connection: Connection; onSignIn: () => void }) {
  const [removing, setRemoving] = useState(false);
  const { busy, error, run } = useAction();
  const Icon = CONNECTION_ICONS[connection.kind];
  const live = BACKEND_MODE === "remote";
  return (
    <RightClick menu={() => connectionMenu(connection, { signIn: onSignIn, remove: live && !busy && (() => setRemoving(true)) })}>
      <div className="border-b border-line px-4 py-3 last:border-b-0 data-[state=open]:bg-hover">
        <div className="flex items-center gap-3">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
            <Icon className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">
              {connection.label} <span className="font-normal text-ink-faint">· {connection.account}</span>
            </span>
            <span className="block truncate text-[11.5px] text-ink-faint">
              {connection.enabled ? usedBy(snap, connection.grantedTo) : "Off. Nothing can use it."}
            </span>
          </span>
          {removing ? (
            <>
              <button onClick={() => setRemoving(false)} className={btnCls}>
                Keep
              </button>
              <button
                disabled={busy}
                onClick={() => void run(() => send(`/api/connections/${connection.id}`, undefined, "DELETE"))}
                className="rounded-lg bg-bad-bg px-3 py-1.5 text-[12.5px] font-medium text-bad-ink hover:brightness-95"
              >
                Remove
              </button>
            </>
          ) : (
            <>
              {connection.status === "connected" ? (
                <span className="shrink-0 rounded-full bg-good-bg px-2 py-0.5 text-[11px] font-medium text-good-ink">Connected</span>
              ) : (
                <button onClick={onSignIn} className={btnCls}>
                  Sign in again
                </button>
              )}
              {live && (
                <button title="Remove" onClick={() => setRemoving(true)} className="rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <Toggle
                on={connection.enabled}
                label={`${connection.label} enabled`}
                onToggle={() => backend.setConnectionEnabled(connection.id, !connection.enabled)}
              />
            </>
          )}
        </div>
        <ErrorText>{error}</ErrorText>
      </div>
    </RightClick>
  );
}

export function ConnectionsView() {
  const snap = useSnapshot();
  const [target, setTarget] = useState<Target | null>(null);
  const close = useCallback(() => setTarget(null), []);
  if (!snap) return null;
  const live = BACKEND_MODE === "remote";
  const available = connectionKinds.filter(
    (kind) => (!live || CONNECT_FORMS[kind]) && ((live && MANY.includes(kind)) || !snap.connections.some((c) => c.kind === kind)),
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-4xl">
        <ClaudeAccountPanel snap={snap} />
        {live && <CodexAccountPanel snap={snap} />}
        {live && <LocalModels providers={snap.aiProviders} machines={snap.machines} />}
        {live && <ModelProviders providers={snap.aiProviders} onAdd={setTarget} />}
        <SectionTitle>Accounts</SectionTitle>
        <p className="mb-4 text-[12.5px] text-ink-soft">
          Accounts are connected once here. Each project and agent switches on what it may use from its own Access tab. Chats with
          no project can use any account that is on.
        </p>
        {snap.connections.length > 0 && (
          <Panel>
            {snap.connections.map((connection) => (
              <ConnectionRow key={connection.id} snap={snap} connection={connection} onSignIn={() => setTarget(accountTarget(connection.kind, connection))} />
            ))}
          </Panel>
        )}
        {available.length > 0 && (
          <>
            <SectionTitle>{live ? "Add an account" : "Not connected"}</SectionTitle>
            <Panel>
              {available.map((kind) => {
                const Icon = CONNECTION_ICONS[kind];
                const { label, description } = CONNECTION_KINDS[kind];
                return (
                  <div key={kind} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-faint">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-ink-soft">{label}</span>
                      <span className="block truncate text-[11.5px] text-ink-faint">{description}</span>
                    </span>
                    <button
                      onClick={() => (live ? setTarget(accountTarget(kind)) : backend.addConnection(kind))}
                      className={cn(btnCls, "inline-flex shrink-0 items-center gap-1.5")}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                );
              })}
            </Panel>
          </>
        )}
      </div>
      <Modal
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title={target?.title ?? ""}
        className="z-[60]"
      >
        {target && <DetailsForm target={target} onDone={close} />}
      </Modal>
    </div>
  );
}
