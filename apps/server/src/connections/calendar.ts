import ical, { type VEvent } from "node-ical";
import type { Fields } from "../vault";
import { askGoogle, GOOGLE, googleAccount } from "./google";

const MAX_CALENDAR = 20 * 1024 * 1024;

async function load(fields: Fields) {
  const url = new URL((fields.url ?? "").replace(/^webcal:/, "https:"));
  if (url.protocol !== "https:") throw new Error("The address has to start with https://.");
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`The calendar's address answered with an error (${response.status}).`);
  const text = await response.text();
  if (!text.includes("BEGIN:VCALENDAR") || text.length > MAX_CALENDAR) throw new Error("There is no calendar at that address.");
  return ical.parseICS(text);
}

interface GoogleEvent {
  summary?: string;
  location?: string;
  start: { date?: string; dateTime?: string };
  end: { date?: string; dateTime?: string };
}

const show = (date: Date, allDay: boolean, timeZone?: string) => date.toLocaleString("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", ...(allDay ? {} : { hour: "numeric", minute: "2-digit" }) });

const calendarsOf = async (fields: Fields) => (await askGoogle<{ items?: { id: string; summary: string; selected?: boolean; primary?: boolean }[] }>(fields, `${GOOGLE.calendar}/users/me/calendarList?maxResults=250`)).items ?? [];

/** From every calendar the owner has switched on in Google Calendar. */
async function googleEvents(fields: Fields, from: Date, to: Date, timeZone: string): Promise<string> {
  const shown = (await calendarsOf(fields)).filter(({ selected, primary }) => selected || primary);
  const query = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", maxResults: "2500", timeMin: from.toISOString(), timeMax: to.toISOString() });
  const found = await Promise.all(
    shown.map(async ({ id, summary: calendar }) => {
      const { items = [] } = await askGoogle<{ items?: GoogleEvent[] }>(fields, `${GOOGLE.calendar}/calendars/${encodeURIComponent(id)}/events?${query}`);
      return items.map(({ summary, location, start, end }) => {
        const allDay = start.date !== undefined;
        const at = new Date(start.date ?? start.dateTime ?? 0);
        const when = allDay ? `${show(at, true, "UTC")} (all day)` : `${show(at, false, timeZone)} to ${show(new Date(end.dateTime ?? 0), false, timeZone)}`;
        return { at: at.getTime(), text: `${when}: ${summary ?? "Busy"}${location ? `, at ${location}` : ""}${shown.length > 1 ? ` [${calendar}]` : ""}` };
      });
    }),
  );
  return found.flat().sort((a, b) => a.at - b.at).map(({ text }) => text).join("\n") || "Nothing in the calendar for that time.";
}

export async function checkCalendar(fields: Fields): Promise<string> {
  if (fields.login) {
    await calendarsOf(fields);
    return googleAccount(fields);
  }
  const calendar = Object.values(await load(fields)).find((entry) => entry?.type === "VCALENDAR") as { "WR-CALNAME"?: string } | undefined;
  return calendar?.["WR-CALNAME"] ?? "Calendar";
}

export async function listEvents(fields: Fields, from: Date, to: Date, timeZone: string): Promise<string> {
  if (fields.login) return googleEvents(fields, from, to, timeZone);
  const events = Object.values(await load(fields)).filter((entry): entry is VEvent => entry?.type === "VEVENT");
  const found = events
    .flatMap((event) => ical.expandRecurringEvent(event, { from, to }))
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map((instance) => {
      const { location } = instance.event;
      const where = typeof location === "string" ? location : location?.val;
      return `${show(instance.start, instance.isFullDay, instance.isFullDay ? undefined : timeZone)}${instance.isFullDay ? " (all day)" : ` to ${show(instance.end, false, timeZone)}`}: ${typeof instance.summary === "string" ? instance.summary : instance.summary.val}${where ? `, at ${where}` : ""}`;
    });
  return found.join("\n") || "Nothing in the calendar for that time.";
}
