import type { Fields } from "../vault";

/** The bridge has new data about once a day. It allows 24 questions a day and switches off whoever asks many more. */
const KEEP_MS = 3 * 60 * 60_000;
const DAY = 86_400_000;
const PER_DAY = 20;
/** The longest range the bridge recommends asking for at once. */
export const MAX_DAYS = 45;

interface AccountSet {
  errlist?: { msg: string }[];
  errors?: string[];
  connections?: { conn_id: string; name: string }[];
  accounts: {
    id: string;
    name: string;
    conn_id?: string;
    org?: { name?: string; domain?: string };
    currency: string;
    balance: string;
    "available-balance"?: string;
    "balance-date": number;
    transactions?: { posted: number; transacted_at?: number; amount: string; description: string; payee?: string; memo?: string; pending?: boolean }[];
  }[];
}

const kept = new Map<string, { at: number; set: AccountSet }>();
const asked = new Map<string, number[]>();
const plain = (text: string) => text.replace(/[\p{Cc}<>]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 300);
const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

/** Trades the token the owner pasted for the address that gives the data. That works once per token. */
export async function claimBank(token: string): Promise<Fields> {
  const claim = Buffer.from(token.replace(/\s/g, ""), "base64").toString("utf8");
  if (!URL.canParse(claim) || new URL(claim).protocol !== "https:") throw new Error("That is not a SimpleFIN token. Copy the whole token from SimpleFIN Bridge.");
  const response = await fetch(claim, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (response.status === 403) throw new Error("That token was already used. If it was not by you, disable it in SimpleFIN Bridge. Then create a new one.");
  if (!response.ok) throw new Error(`SimpleFIN answered with an error (${response.status}).`);
  const url = (await response.text()).trim();
  if (!URL.canParse(url) || new URL(url).protocol !== "https:") throw new Error("SimpleFIN did not answer with an address for the data.");
  return { url };
}

async function read(fields: Fields, query: Record<string, string>): Promise<AccountSet> {
  const url = new URL(`${fields.url?.replace(/\/$/, "")}/accounts`);
  const login = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
  const key = `${login}@${url.host}${url.pathname}?${new URLSearchParams(query)}`;
  const before = kept.get(key);
  if (before && Date.now() - before.at < KEEP_MS) return before.set;
  const today = (asked.get(login) ?? []).filter((at) => Date.now() - at < DAY);
  if (today.length >= PER_DAY) throw new Error("The bank data was asked for too often today. Use what you already have, or ask again tomorrow.");
  asked.set(login, [...today, Date.now()]);
  url.username = url.password = "";
  url.search = new URLSearchParams({ version: "2", ...query }).toString();
  const response = await fetch(url, { headers: { Authorization: `Basic ${Buffer.from(login).toString("base64")}` }, redirect: "error", signal: AbortSignal.timeout(60_000) });
  if (response.status === 403) throw new Error("SimpleFIN no longer accepts this connection. The owner has to connect it again in Settings.");
  if (response.status === 402) throw new Error("The SimpleFIN Bridge subscription has to be renewed.");
  if (!response.ok) throw new Error(`SimpleFIN answered with an error (${response.status}).`);
  const set = (await response.json()) as AccountSet;
  for (const [old, { at }] of kept) if (Date.now() - at >= KEEP_MS) kept.delete(old);
  kept.set(key, { at: Date.now(), set });
  return set;
}

const bankOf = (set: AccountSet, account: AccountSet["accounts"][number]) =>
  plain(set.connections?.find((entry) => entry.conn_id === account.conn_id)?.name ?? account.org?.name ?? account.org?.domain ?? "Bank");

const warnings = (set: AccountSet) => {
  const all = [...new Set([...(set.errlist ?? []).map((entry) => entry.msg), ...(set.errors ?? [])].map(plain))];
  return all.length ? `\n\nSimpleFIN says: ${all.join(" ")}` : "";
};

export async function checkBank(fields: Fields): Promise<string> {
  const set = await read(fields, { "balances-only": "1" });
  const banks = [...new Set(set.accounts.map((account) => bankOf(set, account)))];
  return `${banks.slice(0, 3).join(", ") || "No accounts yet"}${banks.length > 3 ? ` and ${banks.length - 3} more` : ""}`;
}

export async function balances(fields: Fields): Promise<string> {
  const set = await read(fields, { "balances-only": "1" });
  const lines = set.accounts.map((account) => {
    const available = account["available-balance"];
    return `- ${bankOf(set, account)}, ${plain(account.name)}: ${account.balance} ${plain(account.currency)}${available && available !== account.balance ? ` (${available} available)` : ""}, as of ${day(account["balance-date"])}`;
  });
  return `${lines.join("\n") || "There are no accounts."}${warnings(set)}`;
}

export interface TransactionQuery {
  from: string;
  days: number;
  /** Part of an account's or bank's name. */
  account?: string;
  text?: string;
}

/** Newest first, as tab-separated lines a bot can save to a file and add up there. */
export async function transactions(fields: Fields, { from, days, account, text }: TransactionQuery): Promise<string> {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = start + days * DAY;
  // Recent days all come from one answer, so that questions about them do not each count.
  const tomorrow = (Math.floor(Date.now() / DAY) + 1) * DAY;
  const [first, last] = start >= tomorrow - MAX_DAYS * DAY ? [tomorrow - MAX_DAYS * DAY, tomorrow] : [start, end];
  const set = await read(fields, { "start-date": String(first / 1000), "end-date": String(last / 1000), pending: "1" });
  const has = (value: string, part?: string) => !part || value.toLowerCase().includes(part.toLowerCase());
  const rows = set.accounts
    .map((entry) => ({ entry, name: `${bankOf(set, entry)}, ${plain(entry.name)}` }))
    .filter(({ name }) => has(name, account))
    .flatMap(({ entry, name }) =>
      (entry.transactions ?? []).map((item) => ({
        at: item.posted || item.transacted_at || 0,
        what: plain([item.payee, item.description, item.memo].filter(Boolean).join(" / ")),
        amount: item.amount,
        currency: plain(entry.currency),
        pending: item.pending || !item.posted,
        name,
      })),
    )
    .filter(({ at, what }) => (at === 0 || (at * 1000 >= start && at * 1000 < end)) && has(what, text))
    .sort((a, b) => b.at - a.at);
  const lines = rows.map((row) => [row.at ? day(row.at) : "pending", row.amount, row.currency, row.what, row.name, row.pending ? "pending" : ""].join("\t").trimEnd());
  return `${lines.length ? `date\tamount\tcurrency\tdescription\taccount\n${lines.join("\n")}` : "No transactions match."}${warnings(set)}`;
}
