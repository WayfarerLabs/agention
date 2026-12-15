import type { ClearedNotified, Store } from "./store.ts";

// The operator's notified mark leaving: each write that clears it, by these
// functions alone, hands the mark to the store's afterNotifiedCleared once its
// transaction commits, which agention serve has close the notification on the
// operator's devices. A rolled-back write hands nothing on.

// closeNotified clears a thread's notified mark while it still names the
// pair given, its wake count and message, and, when it did and notify is
// true, hands it on once the transaction commits. It runs inside the caller's
// transaction.
export function closeNotified(
  store: Store,
  cleared: ClearedNotified,
  { notify = true } = {},
): void {
  const { changes } = store.db
    .prepare(
      `UPDATE thread_marks SET notified_seq = NULL
       WHERE actor_id = ? AND thread_id = ? AND wakes = ? AND notified_seq = ?`,
    )
    .run(cleared.operator, cleared.threadId, cleared.wake, cleared.seq);
  if (changes > 0 && notify) {
    store.db.afterCommit(() => store.afterNotifiedCleared(cleared));
  }
}

// clearsNotified clears the mark of the message that notified an actor of a
// thread when raising its read or archive mark to through reaches it, and
// closes it (closeNotified). It runs inside the caller's transaction, before
// or after the raise alike, since it reads the mark against both the raise's
// value and the one stored. Only the operator's marks hold one, so an agent's
// raise finds none.
export function clearsNotified(
  store: Store,
  actor: number,
  threadId: number,
  mark: "read_seq" | "archived_seq",
  through: number,
): void {
  const row = store.db.one<{ notified_seq: number; wakes: number }>(
    `SELECT notified_seq, wakes FROM thread_marks
     WHERE actor_id = ? AND thread_id = ? AND notified_seq <= max(${mark}, ?)`,
    actor,
    threadId,
    through,
  );
  if (row !== undefined) {
    closeNotified(store, {
      operator: actor,
      threadId,
      seq: row.notified_seq,
      wake: row.wakes,
    });
  }
}
