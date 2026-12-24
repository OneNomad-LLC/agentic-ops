import type { Card } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { config } from "./config";
import type { Accounts } from "./connections/accounts";
import { sendMail } from "./connections/mail";
import { DIRECTOR_ID } from "./initial";
import { nid, nowIso, short, type Ops } from "./ops";
import type { Store } from "./types";

const DAY_MS = 24 * 3_600_000;

export interface Notices {
  /** Writes the day's brief once its time has come. */
  briefWhenDue(now: Date): void;
  close(): void;
}

/** What reaches the owner without opening the app. It goes only to them, so it needs no approval. */
export function createNotices(store: Store, ops: Ops, db: Database, accounts: Accounts): Notices {
  db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const read = db.prepare("SELECT value FROM settings WHERE key = 'brief_day'");
  const save = db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('brief_day', ?)");
  const { snap } = ops;
  let complained = false;

  function mail(subject: string, text: string) {
    const { accountId, to } = snap().workspace.notify;
    const account = snap().connections.find((connection) => connection.id === accountId && connection.enabled);
    if (!account) return;
    const send = async () => {
      const fields = await accounts.detailsOf(account);
      await sendMail(fields, { to: to || fields.address!, subject, text });
    };
    send().then(
      () => (complained = false),
      (error: Error) => {
        console.error("Could not email the owner:", error);
        if (complained) return;
        complained = true;
        ops.eventMessage(DIRECTOR_ID, `An email to you could not be sent from ${account.account}: ${short(error.message, 200)}`, "warn");
      },
    );
  }

  function aboutCard(card: Card): string | null {
    if (card.kind === "info") return null;
    const from = ops.projectById(card.projectId)?.name ?? ops.botById(card.botId)?.name;
    const what = card.kind === "draft_email" ? `To: ${card.to}\nSubject: ${card.subject}\n\n${card.body}` : card.payload;
    return [`${from ? `${from}: ` : ""}${card.summary}`, short(what, 4000), `Approve, change or reject it: ${config.publicUrl}`].join("\n\n");
  }

  const seen = new Set(snap().cards.map((card) => card.id));
  const unsubscribe = store.subscribe((events) => {
    for (const event of events) {
      if (event.type !== "card_upsert" || event.card.status !== "pending" || seen.has(event.card.id)) continue;
      seen.add(event.card.id);
      const text = snap().workspace.notify.cards && aboutCard(event.card);
      if (text) mail(`Needs you: ${event.card.title}`, text);
    }
  });

  /** Written by plain code from what is on record, so it costs nothing and cannot get a fact wrong. */
  function brief(now: Date): string | null {
    const { projects, bots, workItems, cards } = snap();
    const since = new Date(now.getTime() - DAY_MS).toISOString();
    const sections: string[] = [];
    const waitingOn = (own: (entry: { projectId: string | null; botId: string }) => boolean) => cards.filter((card) => card.status === "pending" && own(card)).map((card) => `Waiting on you: ${card.title}`);
    const lines = (name: string, entries: string[]) => entries.length && sections.push(`**${name}**\n${entries.map((entry) => `- ${entry}`).join("\n")}`);

    for (const project of projects.filter((entry) => entry.status === "active")) {
      const items = workItems.filter((item) => item.projectId === project.id);
      const chats = bots.filter((bot) => bot.projectId === project.id && bot.kind === "chat" && !bot.archivedAt);
      lines(project.name + (project.paused ? " (paused)" : ""), [
        ...items.filter((item) => item.status === "done" && item.updatedAt >= since).map((item) => `Done: ${item.title}`),
        ...items.filter((item) => item.status === "working").map((item) => `Moving: ${item.title}`),
        ...waitingOn((card) => card.projectId === project.id),
        ...chats.filter((chat) => chat.state === "waiting" && !ops.awaitsOwner(chat.id)).map((chat) => `Waiting on you: ${chat.name}, ${chat.currentAction ?? "see its chat"}`),
        ...chats.filter((chat) => chat.state === "blocked").map((chat) => `Stuck: ${chat.name}, ${chat.currentAction ?? "no reason given"}`),
      ]);
    }
    for (const agent of bots.filter((bot) => bot.kind === "agent" && !bot.archivedAt)) {
      const items = workItems.filter((item) => !item.projectId && item.assigneeId === agent.id);
      const said = snap().threads.findLast((message) => message.threadId === agent.id && message.kind === "text" && message.author === "bot");
      lines(`${agent.name}, ${agent.title}`, [
        ...items.filter((item) => item.status === "done" && item.updatedAt >= since).map((item) => `Done: ${item.title}`),
        ...waitingOn((card) => !card.projectId && card.botId === agent.id),
        ...(agent.state === "blocked" ? [`Stuck: ${agent.currentAction ?? "no reason given"}`] : []),
        ...(said?.kind === "text" && said.createdAt >= since ? [`Last said: ${short(said.text.replace(/\s+/g, " "), 240)}`] : []),
      ]);
    }
    const loose = bots.filter((bot) => bot.kind === "chat" && !bot.projectId && !bot.archivedAt);
    lines("Chats in no project", loose.flatMap((chat) => waitingOn((card) => card.botId === chat.id)));
    return sections.length ? sections.join("\n\n") : null;
  }

  return {
    briefWhenDue(now) {
      const { notify, profile, stopped } = snap().workspace;
      if (!notify.brief || stopped) return;
      const today = now.toLocaleDateString("en-CA", { timeZone: profile.timeZone });
      const clock = now.toLocaleTimeString("en-GB", { timeZone: profile.timeZone, hour: "2-digit", minute: "2-digit" });
      const last = (read.get() as { value: string } | undefined)?.value;
      if (last === today || clock < notify.briefAt) return;
      save.run(today);
      // The first day has nothing behind it, and a server started in the afternoon should not send a morning brief.
      if (!last) return;
      const text = brief(now);
      if (!text) return;
      const day = now.toLocaleDateString("en-US", { timeZone: profile.timeZone, weekday: "long", month: "long", day: "numeric" });
      ops.post({ id: nid("m"), kind: "text", threadId: DIRECTOR_ID, author: "bot", botId: DIRECTOR_ID, text: `Your brief for ${day}\n\n${text}`, createdAt: nowIso(), streaming: false });
      mail(`Your brief for ${day}`, `${text.replaceAll("**", "")}\n\n${config.publicUrl}`);
    },
    close: unsubscribe,
  };
}
