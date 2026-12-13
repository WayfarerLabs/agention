import { setImmediate as nextTurn } from "node:timers/promises";
import type { Store } from "../store/store.ts";
import { auditSettingsInEffect, type GivenWindows, noteWarning } from "./settings.ts";

// Retention: events older than the retention period in effect are removed,
// oldest first, and only once every sink's cursor has passed them, which the
// delete trigger also holds. With no cursor, age decides, but only once the
// warning has stood for its 5 days (auditWarning), which each pass records as
// it finds it standing (noteWarning). Removal follows the sequence, never the
// time: it stops at the first event too new to remove, even where a clock
// stepped back put a later time before it.

const day = 24 * 60 * 60 * 1000;

// The most events one transaction removes, so a large backlog never holds
// the database for long.
const batchSize = 1000;

// pruneAuditEvents removes the events past the retention in effect, read in
// each batch's transaction, so a window saved in Settings applies at the next
// pass, and keeps the warning's record there. It removes a batch to a
// transaction, yielding to other work between batches, and answers how many
// it removed. The delete trigger checks each row a statement deletes, so each
// deletion is the oldest row alone.
export async function pruneAuditEvents(store: Store, given: GivenWindows): Promise<number> {
  const { db } = store;
  const remove = db.prepare(
    `DELETE FROM audit_events
     WHERE seq = (SELECT min(seq) FROM audit_events)
       AND time < :cutoff
       AND NOT EXISTS (SELECT 1 FROM audit_sinks WHERE delivered_seq < audit_events.seq)`,
  );
  let removed = 0;
  for (;;) {
    const batch = db.transaction(() => {
      const retentionDays = auditSettingsInEffect(db, given).retention_days.value;
      const now = store.clock();
      const warning = noteWarning(db, retentionDays, now);
      if (retentionDays === 0) {
        return 0;
      }
      // The warning stands only with no cursor, when every event removed is
      // held nowhere else, so none goes before its time. With none standing
      // and no cursor, no event is due.
      if (warning !== undefined && now <= warning.deletesAt) {
        return 0;
      }
      const cutoff = now - retentionDays * day;
      let count = 0;
      while (count < batchSize && remove.run({ cutoff }).changes === 1) {
        count += 1;
      }
      // What it removed can stop the warning, so the record never outlives
      // it, even when the server stops before the next pass.
      if (count > 0) {
        noteWarning(db, retentionDays, now);
      }
      return count;
    });
    removed += batch;
    if (batch < batchSize) {
      return removed;
    }
    await nextTurn();
  }
}
