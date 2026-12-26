import { z } from "zod";

// The general API's version. Every request states in generalApiHeader the
// version its client speaks, and every answer on the general API states the
// version the server speaks. version is the one this release speaks, and the
// server serves every version from oldest to version, so a client left as it
// was keeps working when the server is upgraded. A released version never
// changes: the first change to the general API's contract after a release
// bumps version by one, and later changes before the next release join it
// (CONTRIBUTING.md "The general API", which names the exceptions the operator
// ruled, ADRs 0018 and 0028); oldest moves only by a maintainer's
// decision. The general API continues the agent API's line, which ended at 9.
export const generalApi: { readonly version: number; readonly oldest: number } = {
  version: 15,
  oldest: 10,
};

// The version of the general API each addition the store, rather than an
// operation's olderAnswer, handles apart arrived in: rows, and fields that many
// operations' answers or their refusals carry, which it leaves out of answers
// to an earlier version, so a client written against that version never meets
// them, and request fields it refuses from an earlier version. Test
// messages: the scheduleTest operation,
// test threads, test on a thread's summary and the test author kind. The OTLP
// audit sink: its row in the sinks' delivery. Matching except: the threads an
// action on every thread that matches leaves out. Started since: the thread
// list's started_since, which marks the threads started since an as_of.
// Neighbors as seen: the threads above and below one placing a kept thread's
// groups with it, and the folds they skip. Snooze: the list's leaving out
// snoozed threads and the snoozed filter, the sessions view's counts leaving
// them out, and snoozed_until on a thread's summary and its participants.
// Read through: a message's read_through, which raises its writer's read mark
// only as far as they read. Acknowledgments: deliveries and
// acknowledging them, which a key's wait across sessions is refused for, and a
// message without read_through raising no read mark but for the asks it
// answers, and a session's wait going by each thread's latest unread message
// rather than its latest. Refused registration: the refusal of a key that is
// not approved stating its registration's status. Resume stated: the refusal of
// a stopped session's message that gives no state. Ask types: an ask's type,
// written and read, and the thread list's ask_type filter.
export const generalApiAddedIn = {
  testMessages: 11,
  otlpSink: 12,
  matchingExcept: 12,
  startedSince: 12,
  neighborsAsSeen: 12,
  snooze: 12,
  readThrough: 13,
  acknowledgments: 14,
  refusedRegistration: 14,
  resumeStated: 15,
  askTypes: 15,
} as const;

export const generalApiHeader = "Agention-API";

// A version as generalApiHeader carries it: a positive integer written without
// leading zeros, read whole, however many digits it has, so a version above
// any this release knows compares as above it. A request stating none is
// refused before this reads it, with the versions the server serves.
export const generalApiVersion = z
  .string()
  .regex(/^[1-9][0-9]*$/, "must be a positive integer, written without leading zeros")
  .transform((digits) => BigInt(digits));
