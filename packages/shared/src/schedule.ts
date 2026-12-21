/** When a routine runs: every so many minutes, or at a time on some days. */
export type Schedule =
  | { kind: "every"; minutes: number }
  /** weekdays: 0 is Sunday. Null means every day. monthDay wins over weekdays. */
  | { kind: "at"; minuteOfDay: number; weekdays: number[] | null; monthDay: number | null };

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DEFAULT_MINUTE = 9 * 60;

function timeIn(text: string): number | null {
  if (/\bnoon\b/.test(text)) return 12 * 60;
  if (/\bmidnight\b/.test(text)) return 0;
  const match = /\b(?:at\s+)?(\d{1,2}):(\d{2})\s*(am|pm)?\b/.exec(text) ?? /\b(?:at\s+)?(\d{1,2})()\s*(am|pm)\b/.exec(text) ?? /\bat\s+(\d{1,2})()()\b/.exec(text);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  if (match[3] && (hour < 1 || hour > 12)) return null;
  if (match[3]) hour = (hour % 12) + (match[3] === "pm" ? 12 : 0);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

/** Reads plain words such as "Every weekday at 7:30", "Mondays at 9am" or "Every 2 hours". Null when it can't. */
export function parseSchedule(words: string): Schedule | null {
  const text = words.trim().toLowerCase();
  const every = /\bevery\s+(?:(\d{1,4})\s+)?(minute|hour)s?\b/.exec(text) ?? (/\bhourly\b/.test(text) ? ["", "1", "hour"] : null);
  if (every) {
    const minutes = Number(every[1] ?? 1) * (every[2] === "hour" ? 60 : 1);
    return minutes >= 5 && minutes <= 7 * 24 * 60 ? { kind: "every", minutes } : null;
  }
  const minuteOfDay = timeIn(text);
  // A time that was given but can't be read should not quietly become 9:00.
  if (minuteOfDay === null && /\bat\b|\d:\d|\d\s*(am|pm)\b/.test(text)) return null;
  const at = { kind: "at" as const, minuteOfDay: minuteOfDay ?? DEFAULT_MINUTE };
  const monthDay = /\b(\d{1,2})(?:st|nd|rd|th)\b/.exec(text)?.[1] ?? (/\b(first|start) (day )?of (the|every|each) month\b|\bmonthly\b/.test(text) ? "1" : undefined);
  if (monthDay) return Number(monthDay) >= 1 && Number(monthDay) <= 28 ? { ...at, weekdays: null, monthDay: Number(monthDay) } : null;
  const weekdays = DAYS.flatMap((day, i) => (new RegExp(`\\b(${day}|${day.slice(0, 3)})s?\\b`).test(text) ? [i] : []));
  if (/\bweekdays?\b/.test(text)) weekdays.push(1, 2, 3, 4, 5);
  if (/\bweekends?\b/.test(text)) weekdays.push(0, 6);
  if (weekdays.length) return { ...at, weekdays: [...new Set(weekdays)].sort(), monthDay: null };
  if (/\b(every ?day|each day|daily|every (morning|evening|night))\b/.test(text)) return { ...at, weekdays: null, monthDay: null };
  return /\bweekly\b|\bevery week\b/.test(text) ? { ...at, weekdays: [1], monthDay: null } : null;
}

/** Minutes the zone is ahead of UTC at that moment. */
export function offsetAt(time: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(time);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const local = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((local - Math.floor(time / 60_000) * 60_000) / 60_000);
}

/** The first run after a moment, by the owner's clock, so 7:30 stays 7:30 when the clocks change. */
export function nextRun(schedule: Schedule, after: Date, timeZone: string): Date {
  if (schedule.kind === "every") return new Date(after.getTime() + schedule.minutes * 60_000);
  const today = new Date(after.getTime() + offsetAt(after.getTime(), timeZone) * 60_000);
  for (let ahead = 0; ahead <= 62; ahead++) {
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + ahead));
    const { minuteOfDay, weekdays, monthDay } = schedule;
    if (monthDay ? day.getUTCDate() !== monthDay : weekdays && !weekdays.includes(day.getUTCDay())) continue;
    const local = day.getTime() + minuteOfDay * 60_000;
    // The offset is looked up twice, because the first guess can fall on the other side of a clock change.
    const guess = local - offsetAt(local, timeZone) * 60_000;
    const run = new Date(local - offsetAt(guess, timeZone) * 60_000);
    if (run > after) return run;
  }
  throw new Error("This schedule never comes round.");
}
