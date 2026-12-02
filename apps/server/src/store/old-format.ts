import type { SessionThread } from "@wayfarerlabs/agention-api";
import { notFound } from "../errors.ts";
import type { Identity } from "../identity.ts";
import type { Store } from "./store.ts";
import { testThread } from "./thread-reads.ts";
import { authorizeSession, type SessionTarget } from "./threads.ts";

// The old format: a thread named by its session and its number within it, as
// everything from before threads were numbered across the system names it.
// The store finds a thread's number across the system from it, for the web
// UI's old addresses, notifications older service workers show, and drafts
// kept under their old keys, and names a thread so in the push payload, for
// those workers. The first release more than 30 days after the one that
// numbered threads across the system removes this module and every reader of
// it (agention#218).

// findThreadId finds the id of a thread by its session and its number within
// it, for an identity that may read the session; anything else fails as
// not_found, a test thread included, since only the operator's web UI asks.
export function findThreadId(
  store: Store,
  identity: Identity,
  target: SessionTarget & { number: number },
): { id: number } {
  const { db } = store;
  return db.transaction(() => {
    const sessionId = authorizeSession(db, identity, "threads:read", target, store.clock());
    const row = db
      .prepare(
        `SELECT id FROM threads t WHERE session_id = ? AND number = ? AND NOT ${testThread("t")}`,
      )
      .get(sessionId, target.number) as { id: number } | undefined;
    if (row === undefined) {
      throw notFound();
    }
    return { id: row.id };
  });
}

// sessionThreadOf names a thread by its session and its number within it,
// as the push payload does for older service workers.
export function sessionThreadOf(store: Store, id: number): SessionThread {
  return store.db
    .prepare(
      `SELECT a.name AS agent, s.name AS session, t.number AS thread
       FROM threads t JOIN sessions s ON s.id = t.session_id JOIN agents a ON a.id = s.agent_id
       WHERE t.id = ?`,
    )
    .get(id) as unknown as SessionThread;
}
