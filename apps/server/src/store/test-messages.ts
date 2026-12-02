import {
  formatTimestamp,
  maxWaitingTests,
  type ScheduledTest,
  type ScheduleTestInput,
} from "@wayfarerlabs/agention-api";
import type { Database } from "../database/database.ts";
import { invalidInput, notFound } from "../errors.ts";
import { type Identity, seesTests } from "../identity.ts";
import { sessionActorId, testActorId } from "./directory.ts";
import { writeDigest } from "./digest.ts";
import type { Store } from "./store.ts";
import { testThread } from "./thread-reads.ts";
import {
  appendMessage,
  authorizeSession,
  raiseReadMark,
  type SessionTarget,
  type Writer,
} from "./threads.ts";

// Test messages: a session schedules a message to itself, which the server
// delivers once it is due into one of the session's test threads, written by
// the session's test actor. From then on it is an ordinary message of the
// thread, unread for the session and waking its waits as the operator's
// message does, which is what makes the test worth running. Only the session
// ever sees a test thread (seesTests); nothing about one notifies the
// operator, counts for them or shows in the session's status, and the audit
// log records neither scheduling nor delivery, since a test message carries
// no one's authority and reaches no one but its own session.

// How often the delivery pass runs after the first, in milliseconds: often
// enough that a message is delivered within a minute of its due time, with
// room for a slow pass.
export const deliveryInterval = 15_000;

// What a new test thread is called, and what its first message says. A
// thread always holds a message, so a test thread opens with one from the
// test actor, which its session has already read, so it wakes nothing.
const testThreadTitle = "Test messages";
const openingText = "The test messages you schedule to yourself arrive in this thread.";

// What a test message says when its session gave no text.
const defaultText = "This is a test message you scheduled to yourself.";

// startTestThread starts a test thread in the session, with its opening
// message, which the session has read.
function startTestThread(db: Database, writer: Writer, sessionId: number, now: number): number {
  const requester = sessionActorId(db, sessionId);
  const { number } = db
    .prepare("SELECT COALESCE(MAX(number), 0) + 1 AS number FROM threads WHERE session_id = ?")
    .get(sessionId) as { number: number };
  const { id } = db
    .prepare(
      `INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
         created_at, last_seq)
       VALUES (?, ?, ?, ?, ?, ?, 1) RETURNING id`,
    )
    .get(sessionId, number, requester, writer.actor, testThreadTitle, now) as { id: number };
  const parts = { text: openingText };
  appendMessage(db, { id, session_id: sessionId }, 1, writer, {
    requestId: `test-thread-${id}`,
    digest: writeDigest("test_thread", { session: sessionId, thread: number }, parts),
    parts,
    attachments: [],
    now,
  });
  raiseReadMark(db, requester, id, 1);
  return id;
}

// scheduleTest schedules a test message from the session to itself, due
// delay_seconds from now, into the test thread it names or, naming none, a
// new one. It refuses a thread that is not one of the session's test threads,
// unknown or another session's alike, and another message while
// maxWaitingTests of the session's wait, scheduling nothing. Only a session
// schedules one, in itself, through a version of the general API that has
// test messages; to anyone else the operation does not exist.
export function scheduleTest(
  store: Store,
  identity: Identity,
  target: SessionTarget,
  input: ScheduleTestInput,
): ScheduledTest {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    const sessionId = authorizeSession(db, identity, "threads:write", target, now);
    if (identity.credential.kind !== "registration" || !seesTests(identity)) {
      throw notFound();
    }
    if (input.thread_id !== undefined) {
      const named = db
        .prepare(`SELECT 1 FROM threads t WHERE id = ? AND session_id = ? AND ${testThread("t")}`)
        .get(input.thread_id, sessionId);
      if (named === undefined) {
        throw invalidInput("thread_id", "names no test thread of this session");
      }
    }
    const { waiting } = db
      .prepare(
        `SELECT count(*) AS waiting FROM test_messages m JOIN threads t ON t.id = m.thread_id
         WHERE t.session_id = ?`,
      )
      .get(sessionId) as { waiting: number };
    if (waiting >= maxWaitingTests) {
      throw invalidInput(
        undefined,
        `${waiting} of your test messages are waiting to be delivered, the most a session may ` +
          `have, ${maxWaitingTests}: schedule another once one arrives`,
      );
    }
    const writer: Writer = {
      actor: testActorId(db, sessionId),
      registrationId: identity.credential.registrationId,
      method: "signed_request",
    };
    const threadId = input.thread_id ?? startTestThread(db, writer, sessionId, now);
    const dueAt = now + input.delay_seconds * 1000;
    db.prepare(
      `INSERT INTO test_messages (thread_id, registration_id, text, created_at, due_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(threadId, writer.registrationId, input.text ?? defaultText, now, dueAt);
    return { thread_id: threadId, due_at: formatTimestamp(dueAt), waiting: waiting + 1 };
  });
}

// A scheduled test message as delivery reads it, with its thread.
interface DueTest {
  id: number;
  thread_id: number;
  registration_id: number;
  text: string;
  session_id: number;
  number: number;
  audience_actor_id: number;
  last_seq: number;
}

// deliverTest delivers one scheduled test message in a transaction of its
// own: it deletes its row and appends its message, by the test actor, the
// thread's audience, recording the registration that scheduled it, so it is
// written exactly once. It answers the session it wrote to. Its pass read the
// row's id just before, and nothing else removes a row, so it is there.
function deliverTest(store: Store, id: number): number {
  const { db } = store;
  return db.transaction(() => {
    const due = db
      .prepare(
        `SELECT m.id, m.thread_id, m.registration_id, m.text, t.session_id, t.number,
           t.audience_actor_id, t.last_seq
         FROM test_messages m JOIN threads t ON t.id = m.thread_id WHERE m.id = ?`,
      )
      .get(id) as unknown as DueTest;
    db.prepare("DELETE FROM test_messages WHERE id = ?").run(id);
    const parts = { text: due.text };
    appendMessage(
      db,
      { id: due.thread_id, session_id: due.session_id },
      due.last_seq + 1,
      {
        actor: due.audience_actor_id,
        registrationId: due.registration_id,
        method: "signed_request",
      },
      {
        requestId: `test-${due.id}`,
        digest: writeDigest("test_message", { session: due.session_id, thread: due.number }, parts),
        parts,
        attachments: [],
        now: store.clock(),
      },
    );
    return due.session_id;
  });
}

// deliverDueTests delivers every scheduled test message whose due time has
// come, oldest due first, each in its own transaction, and then wakes the
// waits of each session it wrote to. A message whose delivery fails stays
// scheduled for the next pass, and the others are delivered all the same. It
// answers how many it delivered.
export function deliverDueTests(store: Store, log: (message: string) => void): number {
  const { db } = store;
  const due = db.transaction(
    () =>
      db
        .prepare("SELECT id FROM test_messages WHERE due_at <= ? ORDER BY due_at, id")
        .all(store.clock()) as { id: number }[],
  );
  const sessions: number[] = [];
  for (const { id } of due) {
    try {
      sessions.push(deliverTest(store, id));
    } catch (error) {
      log(`cannot deliver test message ${id}: ${(error as Error).message}`);
    }
  }
  for (const session of new Set(sessions)) {
    store.notifier.notify(session);
  }
  return sessions.length;
}

// deliverTestsRegularly runs the delivery pass now and then every
// deliveryInterval on a timer that never holds the process open, until stop.
// A message that fell due while the server was down is delivered by the first
// pass, as the server starts.
export function deliverTestsRegularly(
  store: Store,
  log: (message: string) => void,
): { stop: () => void } {
  const pass = () => {
    try {
      deliverDueTests(store, log);
    } catch (error) {
      log(`cannot deliver test messages: ${(error as Error).message}`);
    }
  };
  pass();
  const timer = setInterval(pass, deliveryInterval);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}
