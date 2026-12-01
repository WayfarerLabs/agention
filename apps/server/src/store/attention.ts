import type { AttentionCounts } from "@wayfarerlabs/agention-api";
import { authorizeScope, holds, type Identity, ownPerson } from "../identity.ts";
import { countPendingRegistrations } from "./registrations.ts";
import type { Store } from "./store.ts";
import { countUnreadThreads } from "./thread-lists.ts";

// countAttention counts what waits on the operator, as the thread list and
// the sessions view each define it, in one transaction: the threads the
// list's Unread filter holds, under threads:read, and the registrations
// waiting for approval, counted only for a caller holding sessions:read,
// which reads them. Only the operator has anything waiting on them.
export function countAttention(store: Store, identity: Identity): AttentionCounts {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "threads:read", now);
    ownPerson(db, identity);
    const unread = countUnreadThreads(store, identity, now);
    return holds(identity, "sessions:read")
      ? { unread_threads: unread, pending_registrations: countPendingRegistrations(db, now) }
      : { unread_threads: unread };
  });
}
