import { ImapFlow, type SearchObject } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import type { Fields } from "../vault";

const MAX_RESULTS = 25;
const MAX_BODY = 20_000;

export interface Outgoing {
  to: string;
  subject: string;
  text: string;
  /** Message id of the email this answers. */
  inReplyTo?: string;
  /** Marks it so that no bot is shown it, such as a link that signs in. */
  forOwnerOnly?: boolean;
}

const OWNER_ONLY = "X-Agentic-Ops-Owner-Only";

/** "host" or "host:port". */
function hostOf(value: string, port: number) {
  const [host = "", given] = value.trim().split(":");
  return { host, port: given ? Number(given) : port };
}

const isLocal = (host: string) => host === "localhost" || host === "127.0.0.1";

function imapOf(fields: Fields) {
  const { host, port } = hostOf(fields.imapHost || "imap.gmail.com", 993);
  return new ImapFlow({ host, port, secure: port === 993, auth: { user: fields.address ?? "", ...(fields.login ? { accessToken: fields.token ?? "" } : { pass: fields.password ?? "" }) }, logger: false, ...(isLocal(host) ? {} : port === 993 ? {} : { doSTARTTLS: true }) });
}

function smtpOf(fields: Fields) {
  const { host, port } = hostOf(fields.smtpHost || "smtp.gmail.com", 465);
  return nodemailer.createTransport({
    // Without this the message carries the server's own host name.
    name: fields.address?.split("@")[1] || "localhost",
    host, port, secure: port === 465, requireTLS: port !== 465 && !isLocal(host), auth: fields.login ? { type: "OAuth2", user: fields.address ?? "", accessToken: fields.token ?? "" } : { user: fields.address ?? "", pass: fields.password ?? "" } });
}

async function withMailbox<T>(fields: Fields, work: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = imapOf(fields);
  // Without a listener, a dropped connection would stop the server.
  client.on("error", () => {});
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.logout().catch(() => client.close());
  }
}

export async function checkMail(fields: Fields): Promise<string> {
  await withMailbox(fields, async () => {}).catch((error: Error & { authenticationFailed?: boolean }) => {
    throw new Error(error.authenticationFailed ? (fields.login ? "Google did not let this app read the mailbox. IMAP may be turned off for that account." : "The mail server did not accept that address and password.") : `Could not reach the incoming mail server: ${error.message}`);
  });
  await smtpOf(fields).verify().catch((error: Error) => {
    throw new Error(`Could not sign in to the outgoing mail server: ${error.message}`);
  });
  return fields.address ?? "";
}

export interface MailQuery {
  text?: string;
  from?: string;
  unread?: boolean;
  sinceDays?: number;
  folder?: string;
}

export function searchMail(fields: Fields, { text, from, unread, sinceDays, folder = "INBOX" }: MailQuery): Promise<string> {
  return withMailbox(fields, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const query: SearchObject = {
        ...(text ? { text } : {}),
        ...(from ? { from } : {}),
        ...(unread ? { seen: false } : {}),
        ...(sinceDays ? { since: new Date(Date.now() - sinceDays * 86_400_000) } : {}),
      };
      const found = (await client.search(Object.keys(query).length ? query : { all: true }, { uid: true })) || [];
      const latest = found.slice(-MAX_RESULTS).reverse();
      if (latest.length === 0) return "No email matches.";
      const lines = new Map<number, string>();
      for await (const message of client.fetch(latest, { envelope: true, flags: true, headers: [OWNER_ONLY] }, { uid: true })) {
        if (message.headers?.toString().toLowerCase().includes(OWNER_ONLY.toLowerCase())) continue;
        const sender = message.envelope?.from?.[0];
        const who = sender ? `${sender.name || ""} <${sender.address}>`.trim() : "unknown";
        lines.set(message.uid, `${message.uid} ${message.envelope?.date ? new Date(message.envelope.date).toISOString() : ""} ${message.flags?.has("\\Seen") ? "" : "(unread) "}from ${who}: ${message.envelope?.subject ?? "(no subject)"}`);
      }
      if (lines.size === 0) return "No email matches.";
      const more = found.length > latest.length ? `\n[${found.length - latest.length} older ones not shown]` : "";
      return latest.map((uid) => lines.get(uid)).filter(Boolean).join("\n") + more;
    } finally {
      lock.release();
    }
  });
}

export function readMail(fields: Fields, uid: number, folder = "INBOX"): Promise<string> {
  return withMailbox(fields, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const message = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!message || !message.source) return "There is no email with that number.";
      const mail = await simpleParser(message.source);
      if (mail.headers.has(OWNER_ONLY.toLowerCase())) return "There is no email with that number.";
      const to = [mail.to].flat().map((entry) => entry?.text).filter(Boolean).join(", ");
      const files = mail.attachments.map((file) => `${file.filename ?? "unnamed"} (${file.size} bytes)`).join(", ");
      const body = (mail.text ?? "").trim();
      return [
        `From: ${mail.from?.text ?? ""}`,
        `To: ${to}`,
        `Date: ${mail.date?.toISOString() ?? ""}`,
        `Subject: ${mail.subject ?? ""}`,
        `Message id: ${mail.messageId ?? ""}`,
        files && `Attachments: ${files}`,
        "",
        body.length > MAX_BODY ? `${body.slice(0, MAX_BODY)}\n[cut here]` : body,
      ].filter((line) => line !== "" || body).join("\n");
    } finally {
      lock.release();
    }
  });
}

export async function sendMail(fields: Fields, { to, subject, text, inReplyTo, forOwnerOnly }: Outgoing): Promise<string> {
  await smtpOf(fields).sendMail({ from: fields.address, to, subject, text, ...(inReplyTo ? { inReplyTo, references: inReplyTo } : {}), ...(forOwnerOnly ? { headers: { [OWNER_ONLY]: "yes" } } : {}) });
  return `Sent to ${to}.`;
}
