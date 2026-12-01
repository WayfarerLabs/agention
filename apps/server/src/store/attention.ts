import type { AttentionCounts } from "@wayfarerlabs/agention-api";
import { authorizeScope, holds, type Identity, ownPerson } from "../identity.ts";
import { bridgeVersionOf, failingOf } from "./presence.ts";
import { countPendingRegistrations } from "./registrations.ts";
import type { Store } from "./store.ts";
import { countUnreadThreads } from "./thread-lists.ts";

// countAttention counts what waits on the operator, as the thread list and
// the sessions view each define it, in one transaction: the threads the
// list's Unread filter holds, under threads:read; and, counted only for a
// caller holding sessions:read, which reads them, the registrations waiting
// for approval, the live sessions whose bridge the server refuses for the
// API version it speaks, and the sessions with an error among their problems
// (failingOf). Only the operator has anything waiting on them.
export function countAttention(store: Store, identity: Identity): AttentionCounts {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "threads:read", now);
    ownPerson(db, identity);
    const unread = countUnreadThreads(store, identity, now);
    if (!holds(identity, "sessions:read")) {
      return { unread_threads: unread };
    }
    const { refused, failing } = db
      .prepare(
        `SELECT count(*) FILTER (WHERE ${bridgeVersionOf("s")} IN ('too_old', 'too_new')) AS refused,
                count(*) FILTER (WHERE ${failingOf("s")}) AS failing
         FROM sessions s`,
      )
      .get() as { refused: number; failing: number };
    return {
      unread_threads: unread,
      pending_registrations: countPendingRegistrations(db, now),
      refused_bridges: refused,
      failing_sessions: failing,
    };
  });
}
