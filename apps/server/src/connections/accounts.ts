import { CONNECT_FORMS, CONNECTION_KINDS, type Bot, type Connection, type ConnectionKind } from "@agentic-ops/shared";
import { ToolError } from "../bots/tools/tool";
import { nid, type Ops } from "../ops";
import type { Fields, Vault } from "../vault";
import { checkApi, SERVICES } from "./api";
import { checkBank, claimBank } from "./bank";
import { checkCalendar } from "./calendar";
import { googleAccount } from "./google";
import { needsNewApp } from "./clients";
import { createLogins, LOGINS, type Begun, type Logins } from "./logins";
import { checkMail } from "./mail";
import { callTool, checkMcp } from "./mcp";

export interface Account {
  connection: Connection;
  fields: Fields;
}

export interface Accounts {
  /** Tries the details, and saves them only if they work. Throws with a reason fit to show. */
  connect(kind: ConnectionKind, given: Fields, replaceId?: string): Promise<Connection>;
  /** Has the owner sign in to it, in place of giving details. `again` has them set up this copy with the service anew. */
  signIn(kind: ConnectionKind, given: Fields, replaceId?: string, again?: boolean): Promise<Begun>;
  logins: Logins;
  /** What it takes to use this account now. A sign-in that is about to run out is renewed first. */
  ready(account: Account): Promise<Fields>;
  /** The same for one the server itself uses, such as the mailbox that writes to the owner. */
  detailsOf(connection: Connection): Promise<Fields>;
  /** Asks for a new sign-in where one was made when bots needed less. */
  checkRights(): Promise<void>;
  remove(id: string): void;
  /** Resolves once every service was told, or did not answer. */
  removeAll(): Promise<void>;
  /** What this bot may use now. */
  usableBy(bot: Bot): Connection[];
  /** What the owner has connected but not given to this bot's project or agent. */
  askableBy(bot: Bot): Connection[];
  /** One of those by name, with what it takes to use it. */
  open(bot: Bot, name: string, which?: ConnectionKind[] | ((connection: Connection) => boolean)): Account;
  /** The same by id, for something the owner has just approved. It must still be granted. */
  reopen(bot: Bot, id: string): Account;
}

/** Whether bots use this through the tools its server offers, and not through a web API. */
export const hasTools = ({ kind, login }: Pick<Connection, "kind" | "login">) => kind === "mcp" || kind === "basecamp" || ((kind === "porkbun" || kind === "vercel") && login === true);

/** Accounts the owner has connected. Their details are read only here, at the moment they are used. */
export function createAccounts(ops: Ops, vault: Vault): Accounts {
  const { snap, emit } = ops;

  const logins = createLogins(vault, (id) => {
    const connection = snap().connections.find((entry) => entry.id === id);
    if (connection) emit({ type: "connection_upsert", connection: { ...connection, status: "needs_sign_in" } });
  });

  /** Who a Cloudflare login is for. */
  async function cloudflareName(fields: Fields): Promise<string> {
    const [part] = await callTool({ ...fields, url: LOGINS.cloudflare!.server! }, "whoami", {});
    const who = JSON.parse(part?.type === "text" ? part.text : "{}") as { email?: string; name?: string };
    return who.email ?? who.name ?? "signed in";
  }

  function check(kind: ConnectionKind, fields: Fields): Promise<string> {
    if (kind === "cloudflare" && fields.login) return cloudflareName(fields);
    if (hasTools({ kind, login: Boolean(fields.login) })) return checkMcp(fields);
    const service = SERVICES[kind];
    if (service) return checkApi(service, fields);
    if (kind === "gmail" || kind === "imap") return checkMail(fields);
    if (kind === "calendar") return checkCalendar(fields);
    if (kind === "bank") return checkBank(fields);
    throw new Error("That cannot be connected yet.");
  }

  const holderOf = (bot: Bot) => bot.projectId ?? (bot.kind === "agent" ? bot.id : null);

  /** Granted to the bot's project or agent and switched on. Chats in no project may use everything that is on. */
  const allows = (connection: Connection, bot: Bot) => {
    if (bot.kind === "director" || !connection.enabled || connection.kind === "browser") return false;
    const holder = holderOf(bot);
    return holder === null || connection.grantedTo.includes(holder);
  };

  function read(connection: Connection): Account {
    const fields = vault.get(connection.id);
    if (!fields) throw new ToolError(`${connection.label} is not signed in. The owner has to connect it again in Settings.`);
    return { connection, fields };
  }

  const usableBy = (bot: Bot) => snap().connections.filter((connection) => allows(connection, bot));

  /** Google, GitHub and Slack end every login of an account at once, so there it waits until the last one goes. */
  async function endLogin({ kind, account }: Connection, fields: Fields | null) {
    const app = (login: string | undefined) => (login ? (JSON.parse(login) as { client: { client_id: string } }).client.client_id : null);
    if (!fields?.login) return;
    const shared = LOGINS[kind]?.client && snap().connections.some((other) => other.login && other.account === account && app(vault.get(other.id)?.login) === app(fields.login));
    if (shared) return;
    await logins.revoke(kind, fields);
  }

  /** Resolves once the service was told. */
  async function remove(id: string) {
    const connection = snap().connections.find((entry) => entry.id === id);
    const fields = vault.get(id);
    vault.remove(id);
    if (!connection) return;
    emit({ type: "connection_removed", id });
    ops.record("safety", "You", null, null, `Removed ${connection.label} (${connection.account})`);
    await endLogin(connection, fields);
  }

  /** Saves an account that works, new or in place of one that is there. */
  async function save(kind: ConnectionKind, fields: Fields, replaceId?: string): Promise<Connection> {
    const account = await check(kind, fields);
    // Signing in to an account that is there already renews it, in place of having it twice.
    const same = (entry: Connection) => (replaceId ? entry.id === replaceId : Boolean(fields.login && LOGINS[kind]?.client && entry.login && entry.account === account));
    const before = snap().connections.find((entry) => entry.kind === kind && same(entry));
    const twins = snap().connections.filter((entry) => entry.id !== before?.id && entry.kind === kind && LOGINS[kind]?.client && fields.login && entry.login && entry.account === account);
    const connection: Connection = {
      id: before?.id ?? nid("cn"),
      kind,
      label: fields.name ?? (kind === "imap" ? "Mailbox" : CONNECTION_KINDS[kind].label),
      account,
      status: "connected",
      ...(fields.login && { login: true }),
      ...(fields.page && { page: fields.page }),
      enabled: before?.enabled ?? true,
      grantedTo: [...new Set([before, ...twins].flatMap((entry) => entry?.grantedTo ?? []))],
    };
    const old = before ? vault.get(before.id) : null;
    vault.put(connection.id, fields);
    emit({ type: "connection_upsert", connection });
    if (before) void endLogin(before, old);
    for (const twin of twins) {
      const fields = vault.get(twin.id);
      vault.remove(twin.id);
      emit({ type: "connection_removed", id: twin.id });
      void endLogin(twin, fields);
    }
    ops.record("safety", "You", null, null, `${before ? "Signed in again to" : "Connected"} ${connection.label} (${account})`);
    return connection;
  }

  return {
    logins,
    ready: ({ connection, fields }) => logins.fresh(connection.id, fields),
    detailsOf: async (connection) => logins.fresh(connection.id, read(connection).fields),
    async signIn(kind, given, replaceId, again) {
      const kept = replaceId ? (vault.get(replaceId) ?? {}) : {};
      const name = given.name?.trim() || kept.name;
      const url = given.url?.trim() || kept.url;
      if (kind === "mcp") {
        if (!name) throw new Error("Name is missing.");
        if (!url || !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) || !URL.canParse(url)) throw new Error("The address has to start with https://.");
      }
      const place = kind === "mcp" ? { server: url! } : LOGINS[kind];
      if (!place) throw new Error("There is no login for that. Give it a token instead.");
      const fields: Fields = kind === "mcp" ? { name: name!, url: url! } : place.server ? { url: place.server } : {};
      // Mail servers want the address beside the login.
      const finish = async (all: Fields) => save(kind, kind === "gmail" ? { ...all, address: await googleAccount(all) } : all, replaceId);
      return logins.begin(place, fields, finish, given, again);
    },
    async connect(kind, given, replaceId) {
      const form = CONNECT_FORMS[kind];
      if (!form) throw new Error("That cannot be connected yet.");
      const fields: Fields = {};
      for (const { name, label, optional } of form.fields) {
        const value = given[name]?.trim();
        if (value) fields[name] = value;
        else if (!optional) throw new Error(`${label} is missing.`);
      }
      // Google shows app passwords in groups of four with spaces.
      if (kind === "gmail" && fields.password) fields.password = fields.password.replaceAll(" ", "");
      if (kind === "bank") {
        Object.assign(fields, await claimBank(fields.token ?? ""));
        delete fields.token;
      }
      // The owner gives the address they know it by. Its tools are at a path of their own.
      if (kind === "basecamp" && URL.canParse(fields.url ?? "")) fields.url = `${new URL(fields.url!).origin}/mcp`;
      return save(kind, fields, replaceId);
    },
    async checkRights() {
      for (const { id, kind, page, status } of snap().connections) {
        if (kind !== "github" || !page || status !== "connected" || !(await needsNewApp({ page }))) continue;
        const now = snap().connections.find((entry) => entry.id === id);
        if (now?.page === page) emit({ type: "connection_upsert", connection: { ...now, status: "needs_sign_in" } });
      }
    },
    remove: (id) => void remove(id),
    async removeAll() {
      await Promise.allSettled(snap().connections.map(({ id }) => remove(id)));
    },
    usableBy,
    askableBy: (bot) => (bot.kind === "director" || bot.kind === "subchat" || holderOf(bot) === null ? [] : snap().connections.filter((entry) => entry.enabled && entry.status === "connected" && entry.kind !== "browser" && !allows(entry, bot))),
    open(bot, name, which) {
      const mine = usableBy(bot).filter((connection) => !which || (typeof which === "function" ? which(connection) : which.includes(connection.kind)));
      const wanted = name.trim().toLowerCase();
      const found = mine.find((c) => c.id === name) ?? mine.find((c) => c.label.toLowerCase() === wanted || c.account.toLowerCase() === wanted || c.kind === wanted);
      if (!found) throw new ToolError(`You cannot use an account called "${name}". You can use: ${mine.map((c) => `${c.label} (${c.account})`).join(", ") || "none"}.`);
      return read(found);
    },
    reopen(bot, id) {
      const found = usableBy(bot).find((connection) => connection.id === id);
      if (!found) throw new Error("That account is no longer available here.");
      return read(found);
    },
  };
}
