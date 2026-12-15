import { describe, expect, it } from "vitest";
import { pickedProblem, snoozeTime } from "./snoozing.ts";

// When each choice ends a snooze, in the browser's own time zone, which these
// times are built in, and which picked times a snooze takes.

// local is a time on the browser's clock: 14 December 2026 is a Monday.
const local = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

describe("Later today", () => {
  it("is three hours on, past midnight too", () => {
    const now = local(14, 22, 30);
    expect(snoozeTime("later_today", now).getTime() - now.getTime()).toBe(3 * 60 * 60 * 1000);
  });
});

describe("Tomorrow morning", () => {
  it.each([
    ["the evening", local(14, 21), local(15, 9)],
    ["just before midnight", local(14, 23, 59), local(15, 9)],
    ["from 5:00", local(15, 5), local(16, 9)],
    ["a month's last day", local(31, 18), new Date(2027, 0, 1, 9)],
  ])("is 9:00 the next day in %s", (_, now, at) => {
    expect(snoozeTime("tomorrow_morning", now)).toEqual(at);
  });

  it.each([
    ["midnight", local(15, 0)],
    ["4:59", local(15, 4, 59)],
  ])("is 9:00 the same day from %s, the morning not yet had", (_, now) => {
    expect(snoozeTime("tomorrow_morning", now)).toEqual(local(15, 9));
  });
});

describe("Next week", () => {
  it.each([
    ["a Sunday, the next day", local(13, 20), local(14, 9)],
    ["a Monday before 9:00, a week on", local(14, 7), local(21, 9)],
    ["a Monday after 9:00, a week on", local(14, 10), local(21, 9)],
    ["a Wednesday", local(16, 12), local(21, 9)],
    ["a Saturday", local(19, 12), local(21, 9)],
  ])("is 9:00 on the next Monday from %s", (_, now, at) => {
    expect(snoozeTime("next_week", now)).toEqual(at);
  });
});

describe("a picked time", () => {
  const now = local(14, 12);
  const day = 24 * 60 * 60 * 1000;

  it("ends a snooze in the future, at most 365 days ahead", () => {
    expect(pickedProblem(new Date(now.getTime() + 1), now)).toBeUndefined();
    expect(pickedProblem(new Date(now.getTime() + 365 * day), now)).toBeUndefined();
  });

  it.each([
    ["now", new Date(now.getTime())],
    ["the past", new Date(now.getTime() - 1)],
    ["past 365 days", new Date(now.getTime() + 365 * day + 1)],
    ["no time", new Date("")],
  ])("is refused at %s", (_, picked) => {
    expect(pickedProblem(picked, now)).toBeDefined();
  });
});
