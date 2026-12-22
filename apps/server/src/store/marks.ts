import type {
  AckInput,
  BulkArchiveResult,
  BulkMarkInput,
  BulkReadResult,
  MarkInput,
  Marks,
  MarksResult,
  Participants,
  ParticipantsResult,
  UnreadInput,
} from "@wayfarerlabs/agention-api";
import type { ArchivedThread } from "../audit/actions.ts";
import { recordAudit } from "../audit/record.ts";
import type { Database } from "../database/database.ts";
import { invalidInput } from "../errors.ts";
import { authorizeScope, type Identity, requireDeliveries, seesSnoozes } from "../identity.ts";
import { clearsNotified } from "./notified.ts";
import { statusOnWrite } from "./sessions.ts";
import type { Store } from "./store.ts";
import { marksOf, participantsOf } from "./thread-reads.ts";
import {
  authorizeThread,
  raiseReadMark,
  type StoredThread,
  threadRef,
  type ThreadTarget,
} from "./threads.ts";

// Marking read, marking unread and archiving move only the caller's own marks
// on a thread. They write no message, so none of them conflicts with a write,
// and they wake no one. Each is a write to the thread all the same, so a
// session's own marks it working while idle (statusOnWrite), but for its marks
// on a test thread, which the operator never sees any trace of
// (statusOnThreadWrite), and which the audit log does not record either.

// statusOnThreadWrite applies a mark's status to the thread's session, as
// statusOnWrite does, unless the thread is a test thread.
function statusOnThreadWrite(
  db: Database,
  identity: Identity,
  thread: StoredThread,
  now: number,
): void {
  if (thread.test === 0) {
    statusOnWrite(db, identity, thread.session_id, {}, now);
  }
}

// checkThrough refuses a mark beyond the thread's latest message.
export function checkThrough(thread: StoredThread, through: number, field?: string): void {
  if (through > thread.last_seq) {
    throw invalidInput(
      field === undefined ? "through" : `${field}.through`,
      "is beyond the thread's latest message",
    );
  }
}

// readThrough raises the identity's read cursor on a thread it is authorized
// for, inside the caller's transaction, and returns the thread's participants.
// field names the thread in errors, when it is one of several.
function readThrough(
  store: Store,
  identity: Identity,
  thread: StoredThread,
  through: number,
  field?: string,
): Participants {
  checkThrough(thread, through, field);
  raiseReadMark(store, identity.actor, thread.id, through);
  return participantsOf(store.db, thread, seesSnoozes(identity));
}

// markRead raises the identity's read cursor to through; it never lowers it.
export function markRead(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  input: MarkInput,
): ParticipantsResult {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    const thread = authorizeThread(db, identity, "threads:write", target.id, now);
    const participants = readThrough(store, identity, thread, input.through);
    statusOnThreadWrite(db, identity, thread, now);
    return { participants };
  });
}

// lowerReadMark lowers an actor's read cursor on a thread to just before the
// message it starts from; it never raises it.
export function lowerReadMark(db: Database, actor: number, threadId: number, from: number) {
  db.prepare(
    `UPDATE thread_marks SET read_seq = :seq
     WHERE actor_id = :actor AND thread_id = :thread AND read_seq > :seq`,
  ).run({ seq: from - 1, actor, thread: threadId });
}

// markUnread lowers the identity's read cursor to just before the message it
// starts from, so that message and every later one by another actor are
// unread again. It never raises the cursor, so it cannot claim a message the
// identity has not seen.
export function markUnread(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  input: UnreadInput,
): ParticipantsResult {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    const thread = authorizeThread(db, identity, "threads:write", target.id, now);
    if (input.from > thread.last_seq) {
      throw invalidInput("from", "is beyond the thread's latest message");
    }
    lowerReadMark(db, identity.actor, thread.id, input.from);
    statusOnThreadWrite(db, identity, thread, now);
    return { participants: participantsOf(db, thread, seesSnoozes(identity)) };
  });
}

// openAsksThrough lists the numbers of the asks open to the identity, as the
// thread's audience, on messages at or before through.
export function openAsksThrough(
  db: Database,
  identity: Identity,
  thread: StoredThread,
  through: number,
): number[] {
  if (identity.actor !== thread.audience_actor_id) {
    return [];
  }
  const rows = db.all<{ number: number }>(
    "SELECT number FROM open_asks WHERE thread_id = ? AND seq <= ? ORDER BY number",
    thread.id,
    through,
  );
  return rows.map((row) => row.number);
}

// archiveThrough archives a thread the identity is authorized for through a
// message (archiveFound), answering the outcome. field names the thread in
// errors, when it is one of several.
function archiveThrough(
  store: Store,
  identity: Identity,
  thread: StoredThread,
  through: number,
  field?: string,
): { marks: Marks } | { openAsks: number[] } {
  checkThrough(thread, through, field);
  return archiveFound(store, identity, thread, through);
}

// archiveFound raises the identity's archive mark on a thread found already
// to through, at most its latest message, carried on over the identity's own
// messages that directly follow it, or, when an ask open to it sits at or
// before through, archives nothing and returns those asks. Carried on,
// archiving through the last message another party wrote archives the thread
// though the identity replied since. Archiving through the message that last
// notified the operator clears its mark, as reading through it does, and
// closes its notification on the operator's devices once the transaction
// commits (notified.ts).
export function archiveFound(
  store: Store,
  identity: Identity,
  thread: StoredThread,
  through: number,
): { marks: Marks } | { openAsks: number[] } {
  const { db } = store;
  const openAsks = openAsksThrough(db, identity, thread, through);
  if (openAsks.length > 0) {
    return { openAsks };
  }
  const { carried } = db.mustOne<{ carried: number }>(
    `SELECT COALESCE(
       (SELECT min(seq) - 1 FROM messages WHERE thread_id = ? AND seq > ? AND actor_id <> ?),
       ?
     ) AS carried`,
    thread.id,
    through,
    identity.actor,
    thread.last_seq,
  );
  clearsNotified(store, identity.actor, thread.id, "archived_seq", carried);
  db.prepare(
    `INSERT INTO thread_marks (actor_id, thread_id, archived_seq) VALUES (?, ?, ?)
     ON CONFLICT (actor_id, thread_id) DO UPDATE
       SET archived_seq = max(archived_seq, excluded.archived_seq)`,
  ).run(identity.actor, thread.id, carried);
  return { marks: marksOf(db, identity.actor, thread.id) };
}

// archiveThread raises the identity's archive mark to through, carried on over
// the identity's own messages that directly follow it; it never lowers it. A
// thread is archived while the mark reaches its latest message, so a later
// message from another party brings it back out of the archive. It is refused
// while an ask open to the identity sits at or before through, so the
// audience answers or declines first; since an answer is never retracted and
// every new ask arrives after the mark, a thread holding an ask open to the
// identity is never archived for it.
export function archiveThread(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  input: MarkInput,
): MarksResult {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    const thread = authorizeThread(db, identity, "threads:write", target.id, now);
    const outcome = archiveThrough(store, identity, thread, input.through);
    if ("openAsks" in outcome) {
      const [number] = outcome.openAsks;
      throw invalidInput(
        "through",
        `ask ${number} is open to you; answer or decline it before archiving`,
      );
    }
    if (thread.test === 0) {
      const status = statusOnWrite(db, identity, thread.session_id, {}, now);
      recordAudit(store, now, { kind: "identity", identity }, "archiveThread", {
        thread: threadRef(thread),
        through: input.through,
        status,
      });
    }
    return outcome;
  });
}

// acknowledge records in one transaction that the caller has handled each
// thread's messages through the one given, so they are delivered no more
// (deliveries.ts): every thread's or, when any is refused, none. An API key
// raises its own mark, which only it sees and which moves nothing of the
// operator's; a session raises its read mark. Unlike marking read, it leaves an
// idle session idle, since a session acknowledges as it goes on waiting.
export function acknowledge(store: Store, identity: Identity, input: AckInput): void {
  const { db } = store;
  db.transaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "threads:read", now);
    requireDeliveries(identity);
    input.threads.forEach(({ thread_id: id, through }, index) => {
      const field = `threads.${index}`;
      const thread = authorizeThread(db, identity, "threads:read", id, now, field);
      checkThrough(thread, through, field);
      if (identity.credential.kind === "api_key") {
        db.prepare(
          `INSERT INTO api_key_acks (key_id, thread_id, seq) VALUES (?, ?, ?)
           ON CONFLICT (key_id, thread_id) DO UPDATE SET seq = max(seq, excluded.seq)`,
        ).run(identity.credential.id, id, through);
      } else {
        raiseReadMark(store, identity.actor, id, through);
      }
    });
  });
}

// bulkRead marks several threads read in one transaction, each through the
// message given: every one or, when any fails, none.
export function bulkRead(store: Store, identity: Identity, input: BulkMarkInput): BulkReadResult {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "threads:write", now);
    return {
      threads: input.threads.map((target, index) => {
        const field = `threads.${index}`;
        const thread = authorizeThread(db, identity, "threads:write", target.thread_id, now, field);
        const participants = readThrough(store, identity, thread, target.through, field);
        return { thread_id: thread.id, participants };
      }),
    };
  });
}

// bulkArchive archives several threads in one transaction, each through the
// message given, and skips each thread holding an ask open to the identity at
// or before it, naming the asks by number. Any other refusal archives none.
export function bulkArchive(
  store: Store,
  identity: Identity,
  input: BulkMarkInput,
): BulkArchiveResult {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "threads:write", now);
    const result: BulkArchiveResult = { archived: [], skipped: [] };
    const archived: ArchivedThread[] = [];
    input.threads.forEach((target, index) => {
      const field = `threads.${index}`;
      const thread = authorizeThread(db, identity, "threads:write", target.thread_id, now, field);
      const outcome = archiveThrough(store, identity, thread, target.through, field);
      if ("openAsks" in outcome) {
        result.skipped.push({ thread_id: thread.id, open_asks: outcome.openAsks });
      } else {
        result.archived.push({ thread_id: thread.id, marks: outcome.marks });
        archived.push({ thread: threadRef(thread), through: target.through });
      }
    });
    if (archived.length > 0) {
      recordAudit(store, now, { kind: "identity", identity }, "bulkArchive", { archived });
    }
    return result;
  });
}
