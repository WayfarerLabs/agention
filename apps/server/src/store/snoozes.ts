import {
  maxSnoozeDays,
  parseTimestamp,
  type ParticipantsResult,
  type SnoozeInput,
} from "@wayfarerlabs/agention-api";
import { recordAudit } from "../audit/record.ts";
import { invalidInput } from "../errors.ts";
import { type Identity, seesSnoozes } from "../identity.ts";
import { checkThread, type Notification } from "./notifications.ts";
import { clearsNotified } from "./notified.ts";
import type { Store } from "./store.ts";
import { participantsOf } from "./thread-reads.ts";
import { authorizeThread, checkSeenThrough, threadRef, type ThreadTarget } from "./threads.ts";

// Snoozes: the operator sets a thread aside until a time, through the latest
// message they saw of it. The snooze is a mark beside their read and archive
// marks, and like the archive mark what it does is derived: the thread is
// snoozed while the mark reaches its latest message (snoozedBy, in
// thread-reads.ts), so any later message, the agent's or the operator's own,
// ends it with no write. Unsnoozing clears the mark, and the wake pass clears
// it at its wake time and, for a snooze still in effect, raises the thread's
// wake count and runs the notification check an agent's message would (ADR
// 0020). Snoozing changes no other mark, no message, and no ask. Only the
// operator snoozes, under snoozes:write, a scope no key holds, through a
// passkey's sign-in, which the authorization policy keeps so; the audit log
// records snoozing and unsnoozing, and nothing of the wake pass, which has no
// actor.

// How often the wake pass runs after the first, in milliseconds: often enough
// that a snooze ends within a minute of its wake time, with room for a slow
// pass, as the test messages' delivery pass does.
export const wakeInterval = 15_000;

// The furthest ahead a snooze may wake, in milliseconds.
const maxSnooze = maxSnoozeDays * 24 * 60 * 60 * 1000;

// snoozeThread snoozes a thread for the identity until a time, through the
// latest message it saw, which must be the thread's latest: a thread with a
// later message refuses it as stale, with the messages missed, so a snooze
// never hides a message its operator has not seen. A snooze already there is
// replaced. Snoozing closes the thread's notification on the operator's
// devices once it commits (notified.ts), as reading it does.
export function snoozeThread(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  input: SnoozeInput,
): ParticipantsResult {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    const thread = authorizeThread(db, identity, "snoozes:write", target.id, now);
    checkSeenThrough(db, identity, thread, input.seen_through);
    const until = parseTimestamp(input.until);
    if (until <= now) {
      throw invalidInput("until", "must be in the future");
    }
    if (until > now + maxSnooze) {
      throw invalidInput("until", `must be at most ${maxSnoozeDays} days ahead`);
    }
    clearsNotified(store, identity.actor, thread.id, "read_seq", input.seen_through);
    db.prepare(
      `INSERT INTO thread_marks (actor_id, thread_id, snooze_seq, snooze_until) VALUES (?, ?, ?, ?)
       ON CONFLICT (actor_id, thread_id) DO UPDATE
         SET snooze_seq = excluded.snooze_seq, snooze_until = excluded.snooze_until`,
    ).run(identity.actor, thread.id, input.seen_through, until);
    recordAudit(store, now, { kind: "identity", identity }, "snoozeThread", {
      thread: threadRef(thread),
      seenThrough: input.seen_through,
      until,
    });
    return { participants: participantsOf(db, thread, seesSnoozes(identity)) };
  });
}

// unsnoozeThread ends the identity's snooze on a thread, clearing its mark,
// and sends no notification: the operator is at the web UI. Like archiving,
// it is recorded on every call, a thread with no snooze mark included.
export function unsnoozeThread(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
): ParticipantsResult {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    const thread = authorizeThread(db, identity, "snoozes:write", target.id, now);
    db.prepare(
      `UPDATE thread_marks SET snooze_seq = NULL, snooze_until = NULL
       WHERE actor_id = ? AND thread_id = ? AND snooze_seq IS NOT NULL`,
    ).run(identity.actor, thread.id);
    recordAudit(store, now, { kind: "identity", identity }, "unsnoozeThread", {
      thread: threadRef(thread),
    });
    return { participants: participantsOf(db, thread, seesSnoozes(identity)) };
  });
}

// A snooze mark whose wake time has come, as the wake pass reads it.
interface DueSnooze {
  actor_id: number;
  thread_id: number;
}

// wakeSnooze ends one snooze whose wake time has come, in a transaction of
// its own: it clears the mark and, when the snooze was still in effect,
// raises the thread's wake count and runs the notification check an agent's
// message at the thread's latest message would (checkThread), and answers the
// notification it decided on. The raised count orders that notification
// after any close of the same message a device received (ADR 0020). A snooze
// a message already ended is cleared and checks nothing, since that message
// ran its own check. A mark unsnoozed, or snoozed again to a later time,
// since the pass read it is left as it is.
function wakeSnooze(store: Store, due: DueSnooze): Notification | undefined {
  const { db } = store;
  return db.transaction(() => {
    const mark = db.one<{ in_effect: number }>(
      `SELECT m.snooze_seq >= t.last_seq AS in_effect
       FROM thread_marks m JOIN threads t ON t.id = m.thread_id
       WHERE m.actor_id = ? AND m.thread_id = ? AND m.snooze_until <= ?`,
      due.actor_id,
      due.thread_id,
      store.clock(),
    );
    if (mark === undefined) {
      return undefined;
    }
    db.prepare(
      `UPDATE thread_marks SET snooze_seq = NULL, snooze_until = NULL, wakes = wakes + ?
       WHERE actor_id = ? AND thread_id = ?`,
    ).run(mark.in_effect, due.actor_id, due.thread_id);
    return mark.in_effect === 1 ? checkThread(store, due.thread_id) : undefined;
  });
}

// wakeDueSnoozes ends every snooze whose wake time has come, the earliest
// first, each in its own transaction, and hands each notification decided on
// to afterWake once its transaction has committed. A snooze whose wake fails
// stays for the next pass, and the others wake all the same.
export function wakeDueSnoozes(
  store: Store,
  log: (message: string) => void,
  afterWake: (notification: Notification) => void,
): void {
  const { db } = store;
  const due = db.readTransaction(() =>
    db.all<DueSnooze>(
      `SELECT actor_id, thread_id FROM thread_marks
       WHERE snooze_until <= ? ORDER BY snooze_until, thread_id`,
      store.clock(),
    ),
  );
  for (const each of due) {
    let notification: Notification | undefined;
    try {
      notification = wakeSnooze(store, each);
    } catch (error) {
      log(`cannot end the snooze of thread ${each.thread_id}: ${(error as Error).message}`);
      continue;
    }
    if (notification !== undefined) {
      afterWake(notification);
    }
  }
}

// wakeSnoozesRegularly runs the wake pass now and then every wakeInterval on
// a timer that never holds the process open, until stop. A snooze that fell
// due while the server was down ends with the first pass, as the server
// starts.
export function wakeSnoozesRegularly(
  store: Store,
  log: (message: string) => void,
  afterWake: (notification: Notification) => void,
): { stop: () => void } {
  const pass = () => {
    try {
      wakeDueSnoozes(store, log, afterWake);
    } catch (error) {
      log(`cannot end snoozes: ${(error as Error).message}`);
    }
  };
  pass();
  const timer = setInterval(pass, wakeInterval);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}
