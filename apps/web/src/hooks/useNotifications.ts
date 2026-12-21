import { useEffect } from "react";
import type { Bot, OpsEvent } from "@agentic-ops/shared";
import { backend } from "../state/backend";
import { useUi, type View } from "../state/ui";

const KEY = "notifications";
export const canNotify = "Notification" in window;
export const notificationsOn = () => canNotify && Notification.permission === "granted" && localStorage.getItem(KEY) !== "off";

export async function turnNotifications(on: boolean): Promise<boolean> {
  localStorage.setItem(KEY, on ? "on" : "off");
  if (on && canNotify && Notification.permission !== "granted") await Notification.requestPermission();
  return notificationsOn();
}

function placeOf(bot: Bot): View {
  if (bot.kind === "director") return { kind: "director" };
  return bot.kind === "agent" ? { kind: "agent", agentId: bot.id } : { kind: "chat", chatId: bot.parentId ?? bot.id };
}

const isOpen = (view: View, bot: Bot) => JSON.stringify(placeOf(bot)) === JSON.stringify({ ...view, tab: undefined, subchatId: undefined });

/** Desktop notifications for a new card, finished work, and anything the Director leaves for the owner. */
export function useNotifications() {
  useEffect(() => {
    const seen = new Set(backend.snapshot().cards.map((card) => card.id));
    const escalated = new Set<string>();
    const before = new Map(backend.snapshot().bots.map((bot) => [bot.id, bot.state]));

    function show(tag: string, title: string, body: string, view: View) {
      if (!notificationsOn()) return;
      const notice = new Notification(title, { body, tag });
      notice.onclick = () => {
        window.focus();
        useUi.getState().setView(view);
        notice.close();
      };
    }

    function read(event: OpsEvent) {
      const bots = backend.snapshot().bots;
      const watching = (bot: Bot) => document.hasFocus() && isOpen(useUi.getState().view, bot);
      if (event.type === "card_upsert" && event.card.status === "pending" && !seen.has(event.card.id)) {
        seen.add(event.card.id);
        const bot = bots.find((entry) => entry.id === event.card.botId);
        if (!bot || !watching(bot)) show(event.card.id, "Needs you", event.card.title, { kind: "inbox" });
      }
      if (event.type === "bot_state") {
        const was = before.get(event.botId);
        before.set(event.botId, event.state);
        const bot = bots.find((entry) => entry.id === event.botId);
        const ended = (was === "working" || was === "thinking") && event.state === "idle" && !event.currentAction;
        if (bot && ended && (bot.kind === "chat" || bot.kind === "agent") && !watching(bot)) show(bot.id, `${bot.name} is done`, bot.title, placeOf(bot));
      }
      if (event.type === "director_log" && event.entry.action === "escalated") {
        const what = `${event.entry.subject}: ${event.entry.reason}`;
        // The Director logs the same thing at every look until it is sorted out. A card has already been announced.
        if (escalated.has(what) || event.entry.reason.includes("Left the card with you")) return;
        escalated.add(what);
        show(what, `${event.entry.subject} is stuck`, event.entry.reason, { kind: "director" });
      }
    }
    return backend.subscribe((events) => events.forEach(read));
  }, []);
}
