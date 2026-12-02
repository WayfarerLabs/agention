import { z } from "zod";
import { threadId } from "./bounds.ts";
import { maxMessageText } from "./threads.ts";
import { multilineText } from "./text.ts";

// Test messages: a session schedules a message to itself, which the server
// delivers once it is due into one of the session's test threads, written by
// the session's test actor, so the session finds out whether a message reaches
// it the way the operator's would. Only that session ever sees them.

// The longest a test message may be scheduled ahead, in seconds: an hour.
export const maxTestDelaySeconds = 60 * 60;

// The most test messages a session may have scheduled and not yet delivered.
export const maxWaitingTests = 5;

export const scheduleTestInput = z.object({
  delay_seconds: z
    .number()
    .int()
    .min(0)
    .max(maxTestDelaySeconds)
    .describe(
      `How long from now the message is due, in seconds, 0 to ${maxTestDelaySeconds}; the server ` +
        "delivers it within a minute after that.",
    ),
  text: multilineText({ min: 1, max: maxMessageText })
    .optional()
    .describe("The message's Markdown text; by default it says it is a test."),
  thread_id: threadId
    .optional()
    .describe(
      "One of the session's test threads to deliver it into, by its id, one across all of " +
        "Agention: thread #123 is 123. By default a new test thread.",
    ),
});
export type ScheduleTestInput = z.infer<typeof scheduleTestInput>;

export const scheduledTest = z.object({
  thread_id: threadId.describe("The test thread the message will land in."),
  due_at: z.string().describe("When the message is due."),
  waiting: z
    .number()
    .int()
    .min(1)
    .max(maxWaitingTests)
    .describe(
      `How many of the session's test messages are scheduled and not yet delivered, this one ` +
        `included, at most ${maxWaitingTests}.`,
    ),
});
export type ScheduledTest = z.infer<typeof scheduledTest>;
