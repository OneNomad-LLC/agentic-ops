import assert from "node:assert/strict";
import { test } from "node:test";
import { nextRun, parseSchedule } from "@agentic-ops/shared";

const next = (words: string, after: string, zone = "America/New_York") => {
  const schedule = parseSchedule(words);
  assert.ok(schedule, `"${words}" should be understood`);
  return nextRun(schedule, new Date(after), zone).toISOString();
};

test("schedules in plain words", () => {
  // Monday 21 December 2026, 08:00 in New York.
  const monday = "2026-12-21T13:00:00Z";
  assert.equal(next("Every day at 9:00", monday), "2026-12-21T14:00:00.000Z");
  assert.equal(next("Every weekday at 7:30", monday), "2026-12-22T12:30:00.000Z");
  assert.equal(next("Fridays at 4pm", monday), "2026-12-25T21:00:00.000Z");
  assert.equal(next("Mondays at 9:00", "2026-12-21T14:00:00Z"), "2026-12-28T14:00:00.000Z");
  assert.equal(next("Every Tuesday and Thursday at noon", monday), "2026-12-22T17:00:00.000Z");
  assert.equal(next("On the 1st at 9:00", monday), "2027-01-01T14:00:00.000Z");
  assert.equal(next("Every hour", monday), "2026-12-21T14:00:00.000Z");
  assert.equal(next("Every 30 minutes", monday), "2026-12-21T13:30:00.000Z");
  assert.equal(next("Daily", monday, "Asia/Kolkata"), "2026-12-22T03:30:00.000Z");
});

test("a daily time stays put when the clocks change", () => {
  // New York springs forward on 14 March 2027.
  assert.equal(next("Every day at 7:30", "2027-03-13T13:00:00Z"), "2027-03-14T11:30:00.000Z");
  assert.equal(next("Every day at 7:30", "2027-03-12T13:00:00Z"), "2027-03-13T12:30:00.000Z");
});

test("words it cannot read are refused, not guessed", () => {
  for (const words of ["", "whenever", "Every minute", "Every day at 25:00", "at 9", "On the 31st", "Mondays at some point"]) assert.equal(parseSchedule(words), null, words);
});
