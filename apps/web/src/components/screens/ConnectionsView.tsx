import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Copy, ExternalLink, FolderGit2, Plus, Trash2 } from "lucide-react";
import {
  AI_PROVIDER_FORMS,
  aiProviderKinds,
  CONNECT_FORMS,
  CONNECTION_KINDS,
  connectionKinds,
  type AiProvider,
  type ClientSetup,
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
const MANY: ConnectionKind[] = ["gmail", "imap", "calendar", "github", "drive", "digitalocean", "cloudflare", "resend", "mcp"];

function usedBy(snap: Snapshot, grantedTo: string[]): string {
  const projects = snap.projects.filter((p) => grantedTo.includes(p.id) && p.status !== "archived").length;
  const agents = activeAgents(snap).filter((a) => grantedTo.includes(a.id)).length;
  const parts = [
    projects ? `${projects} ${projects === 1 ? "project" : "projects"}` : "",
    agents ? `${agents} ${agents === 1 ? "agent" : "agents"}` : "",
  ].filter(Boolean);
  return parts.length ? `Used by ${parts.join(" and ")}` : "Not used";
}

const holdersOf = (snap: Snapshot) => [
  ...snap.projects.filter((project) => project.status !== "archived").map(({ id, name }) => ({ id, name, what: "Project" })),
  ...activeAgents(snap).map(({ id, name, title }) => ({ id, name, what: title })),
];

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

type Begun = { id: string; link: string; creates?: true };

const PageLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-ink hover:underline">
    {children} <ExternalLink className="h-3 w-3" />
  </a>
);

/** What the owner does once at a service that only knows apps somebody made there. */
function SetupSteps({ setup, values, set }: { setup: ClientSetup; values: Record<string, string>; set: (name: string, value: string) => void }) {
  const [file, setFile] = useState<string | null>(null);
  if (setup.name === "slack")
    return (
      <>
        <ol className="list-decimal space-y-2 pl-4 text-[12.5px] leading-relaxed text-ink-soft">
          <li>
            <PageLink href={setup.create}>Create the app at Slack</PageLink>. It is filled in already.
          </li>
          <li>Copy these from its Basic Information page.</li>
        </ol>
        {([["clientId", "Client ID"], ["clientSecret", "Client secret"]] as const).map(([name, label]) => (
          <label key={name} className="block text-[12px] text-ink-soft">
            <span className="mb-1 block">{label}</span>
            <input className={inputCls} required type={name === "clientSecret" ? "password" : "text"} autoComplete={name === "clientSecret" ? "new-password" : "off"} value={values[name] ?? ""} onChange={(e) => set(name, e.target.value)} />
          </label>
        ))}
      </>
    );
  return (
    <ol className="list-decimal space-y-3 pl-4 text-[12.5px] leading-relaxed text-ink-soft">
      <li>
        <PageLink href={setup.create}>Create a client at Google</PageLink> of the type Web application, with this redirect address:
        <span className="mt-1.5 flex items-center gap-1 rounded-lg bg-chip py-1 pl-2.5 pr-1">
          <code className="min-w-0 flex-1 break-all text-[11.5px]">{setup.returnTo}</code>
          <button type="button" title="Copy address" onClick={() => void navigator.clipboard.writeText(setup.returnTo)} className="shrink-0 rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink">
            <Copy className="h-3.5 w-3.5" />
          </button>
        </span>
        <span className="mt-1 block text-ink-faint">Only the Google account that creates it can sign in.</span>
      </li>
      <li>
        Choose the JSON file you download there.
        <label className={cn(btnCls, "mt-1.5 block w-fit cursor-pointer focus-within:border-accent")}>
          {file ?? "Choose file"}
          <input
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={async (e) => {
              const picked = e.target.files?.[0];
              if (!picked) return;
              setFile(picked.name);
              set("clientFile", await picked.text());
            }}
          />
        </label>
      </li>
      {setup.enable && (
        <li>
          In the same project, <PageLink href={setup.enable}>turn on Drive, Docs, Sheets and Calendar</PageLink>.
        </li>
      )}
    </ol>
  );
}

/** Has the owner sign in on the service's own page, and waits for them to come back. */
function SignIn({ target: { title, form, body }, onClose, onDone, onToken }: { target: Target; onClose: () => void; onDone: (connectionId?: string) => void; onToken: () => void }) {
  const server = body.kind === "mcp" && !body.replaceId;
  const [values, setValues] = useState<Record<string, string>>({});
  const [begun, setBegun] = useState<Begun | null>(null);
  const [setup, setSetup] = useState<ClientSetup | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (!begun) return;
    const timer = setInterval(async () => {
      const reply = await fetch(`/api/connections/login/${begun.id}`).catch(() => null);
      const state = reply?.ok ? ((await reply.json()) as { waiting: boolean; problem?: string | null; connectionId?: string }) : null;
      if (!state || state.waiting) return;
      clearInterval(timer);
      setBegun(null);
      if (state.problem) setProblem(state.problem);
      else onDone(state.connectionId);
    }, 1200);
    return () => clearInterval(timer);
  }, [begun, onDone]);
  const stop = () => {
    if (begun) void send(`/api/connections/login/${begun.id}`, undefined, "DELETE");
    onClose();
  };
  const set = (name: string, value: string) => setValues((prev) => ({ ...prev, [name]: value }));
  const begin = (again = false) => {
    setProblem(null);
    void run(
      () => send<Begun | { setup: ClientSetup }>("/api/connections/login", { ...body, again, fields: again ? {} : values }),
      ({ data }) => {
        if (!data) return;
        if (again) setValues({});
        setSetup("setup" in data ? data.setup : null);
        setBegun("setup" in data ? null : data);
      },
    );
  };
  /** Only where the app is the owner's own can it be missing or for another account. */
  const startOver = () => {
    if (begun) void send(`/api/connections/login/${begun.id}`, undefined, "DELETE");
    setBegun(null);
    begin(true);
  };
  const ownApp = ["gmail", "calendar", "drive", "github", "slack"].includes(String(body.kind));
  return (
    <Form onSubmit={() => begin()} className="space-y-3 p-5">
      <p className="text-[12.5px] leading-relaxed text-ink-soft">
        {setup ? `Once, ${setup.name === "slack" ? "Slack" : "Google"} has to be told about your copy of Agentic Ops.` : begun?.creates ? "GitHub first has you create an app that is yours, then choose its repositories." : begun ? "Finish signing in in your browser." : <>Sign in on {server ? "the server's" : `${title}'s`} page. {form.login}</>}
      </p>
      {setup && <SetupSteps setup={setup} values={values} set={set} />}
      {server &&
        !begun &&
        form.fields.filter(({ secret }) => !secret).map((field) => (
          <label key={field.name} className="block text-[12px] text-ink-soft">
            <span className="mb-1 block">{field.label}</span>
            <input className={inputCls} required autoComplete="off" placeholder={field.placeholder} value={values[field.name] ?? ""} onChange={(e) => set(field.name, e.target.value)} />
          </label>
        ))}
      <ErrorText>{error ?? problem}</ErrorText>
      <div className="flex items-center justify-end gap-2">
        {!begun && (
          <button type="button" onClick={onToken} className={cn(linkCls, "mr-auto")}>
            {form.other ?? "Use a token instead"}
          </button>
        )}
        {begun && ownApp && !begun.creates && (
          <button type="button" disabled={busy} onClick={startOver} className={cn(linkCls, "mr-auto")}>
            Set up again
          </button>
        )}
        <button type="button" onClick={stop} className={btnCls}>
          Cancel
        </button>
        {begun ? (
          <a href={begun.link} target="_blank" rel="noreferrer" className={cn(btnPrimaryCls, "inline-flex items-center gap-1.5")}>
            Open sign-in page <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ) : (
          <button type="submit" disabled={busy || (setup?.name === "google" && !values.clientFile)} className={btnPrimaryCls}>
            {busy ? "One moment" : "Sign in"}
          </button>
        )}
      </div>
    </Form>
  );
}

/** Right after connecting, because an account that nobody was given is of no use yet. */
function WhoMayUse({ snap, connection, onDone }: { snap: Snapshot; connection: Connection; onDone: () => void }) {
  const holders = holdersOf(snap);
  return (
    <div className="space-y-3 p-5">
      <p className="text-[12.5px] text-ink-soft">
        Connected as {connection.account}. Who may use it?
      </p>
      <Panel className="max-h-72 overflow-y-auto">
        {holders.map(({ id, name, what }) => (
          <div key={id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
            <span className="min-w-0 flex-1 truncate text-[13px]">
              {name} <span className="text-ink-faint">· {what}</span>
            </span>
            <Toggle on={connection.grantedTo.includes(id)} label={`${connection.label} for ${name}`} onToggle={() => backend.setConnectionGranted(connection.id, id, !connection.grantedTo.includes(id))} />
          </div>
        ))}
      </Panel>
      <div className="flex justify-end">
        <button type="button" onClick={onDone} className={btnPrimaryCls}>
          Done
        </button>
      </div>
    </div>
  );
}

function DetailsForm({ target, onClose, onDone }: { target: Target; onClose: () => void; onDone: (connectionId?: string) => void }) {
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
    if (!machine) return { error: { message: error ?? "Not allowed, so nothing was connected." } };
    return send(path, { ...body, fields: { ...values, machine } });
  }
  const submit = () => void run(connect, ({ data }) => onDone((data as { id?: string } | undefined)?.id));
  if (form.login && !byToken) return <SignIn target={target} onClose={onClose} onDone={onDone} onToken={() => setByToken(true)} />;
  return (
    <Form onSubmit={submit} className="space-y-3 p-5">
      <p className="text-[12.5px] leading-relaxed text-ink-soft">
        {form.help}{" "}
        {here && "For a local one, use its localhost address."}
        {form.link && (
          <a href={form.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-ink hover:underline">
            Open page <ExternalLink className="h-3 w-3" />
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
        <button type="button" onClick={onClose} className={btnCls}>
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
      <Panel>
        {providers.filter((provider) => provider.kind !== "codex").map((provider) => (
          <div key={provider.id} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">
                {provider.label} <span className="font-normal text-ink-faint">· {provider.paid ? "pay-per-use" : "free"}</span>
                {provider.machine && (
                  <span className={cn("font-normal", provider.machine.away ? "text-warn-ink" : "text-ink-faint")}>
                    {" "}
                    · on {provider.machine.name}
                    {provider.machine.away && " (offline)"}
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
              {connection.enabled ? usedBy(snap, connection.grantedTo) : "Off"}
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
              {connection.page && (
                <a href={connection.page} target="_blank" rel="noreferrer" title="Choose repositories" className="rounded-lg p-1.5 text-ink-faint hover:bg-hover hover:text-ink">
                  <FolderGit2 className="h-3.5 w-3.5" />
                </a>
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
  const [added, setAdded] = useState<string | null>(null);
  const close = useCallback(() => (setTarget(null), setAdded(null)), []);
  // Signing in again keeps who may use it, and models are for everyone.
  const fresh = target?.path === "/api/connections" && !target.body.replaceId;
  const anyone = Boolean(snap && holdersOf(snap).length);
  const done = useCallback((id?: string) => (fresh && id && anyone ? setAdded(id) : close()), [fresh, anyone, close]);
  if (!snap) return null;
  const live = BACKEND_MODE === "remote";
  const newOne = snap.connections.find(({ id }) => id === added);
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
          Give access on a project's or agent's Access tab. Chats outside projects can use every account that is on.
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
        onOpenChange={(open) => !open && close()}
        title={target?.title ?? ""}
        className="z-[60]"
      >
        {target && !added && <DetailsForm target={target} onClose={close} onDone={done} />}
        {newOne && <WhoMayUse snap={snap} connection={newOne} onDone={close} />}
      </Modal>
    </div>
  );
}
