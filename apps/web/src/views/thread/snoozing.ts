import {
  maxSnoozeDays,
  type ParticipantsResult,
  type SnoozeInput,
} from "@wayfarerlabs/agention-api";
import { request, threadPath } from "../../api.ts";

// Snoozing a thread: the operator sets it aside until a time, through the
// latest message the page shows, and it leaves the list until then or until
// a new message arrives. The choices' times are computed here, in the
// browser's time zone, and sent as instants.

// The choices of when a snooze ends, besides picking a date and time, in the
// order the page offers them.
export const snoozeChoices = ["later_today", "tomorrow_morning", "next_week"] as const;
export type SnoozeChoice = (typeof snoozeChoices)[number];

export const snoozeChoiceLabel: Record<SnoozeChoice, string> = {
  later_today: "Later today",
  tomorrow_morning: "Tomorrow morning",
  next_week: "Next week",
};

// How long Later today snoozes for, in hours, even past midnight.
const laterHours = 3;

// The hour a morning starts at, and the hour before which the night still
// counts as the morning not yet had, so Tomorrow morning then means this one.
const morningHour = 9;
const nightEndsHour = 5;

// morningAfter is 9:00 on the day days after now's, in the browser's time
// zone; the Date constructor carries a day past a month's end into the next.
const morningAfter = (now: Date, days: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, morningHour);

// snoozeTime is when a choice ends a snooze started now: Later today three
// hours on; Tomorrow morning 9:00 the next day, or, from midnight until 5:00,
// 9:00 the same day, the morning not yet had; Next week 9:00 on the next
// Monday after today, so the next day on a Sunday and a week on on a Monday.
export function snoozeTime(choice: SnoozeChoice, now: Date): Date {
  switch (choice) {
    case "later_today":
      return new Date(now.getTime() + laterHours * 60 * 60 * 1000);
    case "tomorrow_morning":
      return morningAfter(now, now.getHours() < nightEndsHour ? 0 : 1);
    case "next_week":
      return morningAfter(now, (8 - now.getDay()) % 7 || 7);
  }
}

// The furthest ahead a picked time may be, in milliseconds.
export const maxSnooze = maxSnoozeDays * 24 * 60 * 60 * 1000;

// pickedProblem says why a picked time cannot end a snooze started now, or
// nothing when it can: it must be in the future and at most a year ahead, as
// the server refuses otherwise.
export function pickedProblem(picked: Date, now: Date): string | undefined {
  if (Number.isNaN(picked.getTime())) {
    return "Pick a date and a time.";
  }
  if (picked.getTime() <= now.getTime()) {
    return "Pick a time in the future.";
  }
  if (picked.getTime() > now.getTime() + maxSnooze) {
    return `Pick a time at most ${maxSnoozeDays} days ahead.`;
  }
  return undefined;
}

// localInputValue writes a time as a datetime-local field holds it, in the
// browser's time zone, to the minute.
export function localInputValue(time: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return (
    `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}` +
    `T${two(time.getHours())}:${two(time.getMinutes())}`
  );
}

// snoozeThread snoozes the thread through the message given until a time.
export function snoozeThread(
  id: number,
  through: number,
  until: Date,
  csrf: string | undefined,
): Promise<ParticipantsResult> {
  return request<ParticipantsResult>("POST", threadPath(id, "/snooze"), {
    csrf,
    body: { seen_through: through, until: until.toISOString() } satisfies SnoozeInput,
  });
}

// unsnoozeThread ends the operator's snooze on the thread now.
export function unsnoozeThread(id: number, csrf: string | undefined): Promise<ParticipantsResult> {
  return request<ParticipantsResult>("POST", threadPath(id, "/unsnooze"), { csrf });
}
