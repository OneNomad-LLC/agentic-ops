import ical, { type VEvent } from "node-ical";
import type { Fields } from "../vault";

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

export async function checkCalendar(fields: Fields): Promise<string> {
  const calendar = Object.values(await load(fields)).find((entry) => entry?.type === "VCALENDAR") as { "WR-CALNAME"?: string } | undefined;
  return calendar?.["WR-CALNAME"] ?? "Calendar";
}

export async function listEvents(fields: Fields, from: Date, to: Date, timeZone: string): Promise<string> {
  const events = Object.values(await load(fields)).filter((entry): entry is VEvent => entry?.type === "VEVENT");
  const show = (date: Date, allDay: boolean) => date.toLocaleString("en-US", { timeZone: allDay ? undefined : timeZone, weekday: "short", month: "short", day: "numeric", ...(allDay ? {} : { hour: "numeric", minute: "2-digit" }) });
  const found = events
    .flatMap((event) => ical.expandRecurringEvent(event, { from, to }))
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map((instance) => {
      const { location } = instance.event;
      const where = typeof location === "string" ? location : location?.val;
      return `${show(instance.start, instance.isFullDay)}${instance.isFullDay ? " (all day)" : ` to ${show(instance.end, false)}`}: ${typeof instance.summary === "string" ? instance.summary : instance.summary.val}${where ? `, at ${where}` : ""}`;
    });
  return found.join("\n") || "Nothing in the calendar for that time.";
}
