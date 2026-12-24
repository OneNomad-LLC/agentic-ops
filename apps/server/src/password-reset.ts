import type { Accounts } from "./connections/accounts";
import { sendMail } from "./connections/mail";
import { config } from "./config";
import { db } from "./db";
import type { Ops } from "./ops";

export const RESET_LIFETIME_S = 3600;
/** Prints a link on the server, where the installer puts a command for it. */
export const RESET_COMMAND = process.env.NODE_ENV === "production" ? "agentic-ops reset-link" : "pnpm --filter @agentic-ops/server reset-link";
/** So that nobody can fill the owner's mailbox by asking again and again. */
const BETWEEN_EMAILS_MS = 60_000;

/** After the #, which browsers send to no server, so the code ends up in no log. */
export const resetLink = (token: string) => `${config.publicUrl}/#reset=${token}`;

interface ResetMail {
  /** Whether a mailbox is connected that a link can be sent from. */
  ready(): boolean;
  send(to: string, token: string): void;
  changed(): void;
}

function createResetMail(ops: Ops, accounts: Accounts): ResetMail {
  let lastSent = 0;
  /** The mailbox the owner picked for notices, or else any that is on. */
  function sender() {
    const { connections, workspace } = ops.snap();
    const mailboxes = connections.filter((entry) => entry.enabled && entry.status === "connected" && (entry.kind === "gmail" || entry.kind === "imap"));
    return mailboxes.find((entry) => entry.id === workspace.notify.accountId) ?? mailboxes[0];
  }
  return {
    ready: () => sender() !== undefined,
    send(to, token) {
      const mailbox = sender();
      if (!mailbox || Date.now() - lastSent < BETWEEN_EMAILS_MS) return;
      lastSent = Date.now();
      const text = `Choose a new password here. The link works once, for an hour:\n\n${resetLink(token)}\n\nIf you did not ask for this, you can ignore it. Your password stays as it is.`;
      const sent = accounts.detailsOf(mailbox).then((fields) => sendMail(fields, { to, subject: "Reset your Agentic Ops password", text, forOwnerOnly: true }));
      sent.catch((error) => {
        lastSent = 0;
        console.error("Could not email the password link:", error);
      });
    },
    changed: () => ops.record("safety", "You", null, null, "Set a new password with a reset link, which signed out every device"),
  };
}

let mail: ResetMail | null = null;
export const startResetMail = (ops: Ops, accounts: Accounts) => void (mail = createResetMail(ops, accounts));

export const canEmailReset = () => mail?.ready() ?? false;
/** Returns at once, so the time it takes does not tell a stranger whether the address was right. */
export const emailReset = (to: string, token: string) => mail?.send(to, token);

export function passwordWasReset() {
  // Any other link that was asked for is void now too.
  db.prepare("DELETE FROM verification WHERE identifier LIKE 'reset-password:%'").run();
  mail?.changed();
}
