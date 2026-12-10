import { pendingLifetime } from "@wayfarerlabs/agention-api";
import { setImmediate as nextTurn } from "node:timers/promises";
import { pruneAuditEvents } from "../audit/retention.ts";
import type { GivenWindows } from "../audit/settings.ts";
import { removePending } from "./files.ts";
import type { Store } from "./store.ts";

// The sweep removes what the server keeps no longer: the audit log's events
// past their retention, and the uploads no message will name, those that
// completed longer than pendingLifetime ago and those left incomplete that no
// upload in flight is still filling, which only a crash or a failed Abort
// leaves. A slow upload is never swept, however long a chunk takes to fill.
// It also empties the database's log of a removed secret (finishErasing).
// It runs once as agention serve starts, before it listens, when nothing is
// in flight, so every incomplete upload goes, and then on a timer.

// How often the sweep runs after the first.
export const sweepInterval = 10 * 60_000;

// The pages each vacuum step returns to the disk: 8 MiB of 4 KiB pages, which
// holds the connection for about 15 ms.
const vacuumStepPages = 2048;

// sweepFiles removes the uploads the sweep removes, each file in a
// transaction of its own, and then, when that or an earlier removal freed
// pages, returns them to the disk a vacuum step at a time, yielding to other
// work between steps. A database not yet switched to incremental vacuuming
// keeps its free pages for reuse. It answers how many files it removed.
export async function sweepFiles(store: Store): Promise<number> {
  const { db } = store;
  const candidates = db.readTransaction(() =>
    db.all<{ id: number }>(
      `SELECT id FROM files WHERE attached_at IS NULL
         AND (completed_at IS NULL OR completed_at <= ?)`,
      store.clock() - pendingLifetime,
    ),
  );
  const swept = candidates.filter(({ id }) => !store.uploadsInFlight.has(id));
  for (const { id } of swept) {
    removePending(db, id);
  }
  if (db.incrementalVacuum) {
    // A step that returns nothing ends the pass, so no state of the file can
    // keep it stepping.
    for (let free = db.freePages(), before = Infinity; free > 0 && free < before;) {
      db.vacuumStep(vacuumStepPages);
      await nextTurn();
      [before, free] = [free, db.freePages()];
    }
  }
  return swept.length;
}

// sweepRegularly runs the sweep now, resolving first once that pass is done,
// and then every sweepInterval on a timer that never holds the process open,
// until stop, which resolves once a pass under way is done. Each pass prunes
// the audit log under the retention in effect then, which the options given
// to agention serve, Settings, or the default set (auditSettingsInEffect),
// keeping events forever for 0, then sweeps the uploads, whose vacuum
// returns the pages both freed, and last empties the database's log, which
// finishes erasing a removed secret when another process held that up or the
// server stopped first (Database.finishErasing). A pass that fails is
// logged, and the next tries again; a pass still running when the timer
// fires is not run twice.
export function sweepRegularly(
  store: Store,
  log: (message: string) => void,
  options: { auditWindows: GivenWindows },
): { first: Promise<void>; stop: () => Promise<void> } {
  let running: Promise<void> | undefined;
  const pass = (): Promise<void> => {
    running ??= pruneAuditEvents(store, options.auditWindows)
      .then(
        () => undefined,
        (error: unknown) => {
          log(`cannot remove audit events past their retention: ${(error as Error).message}`);
        },
      )
      .then(() => sweepFiles(store))
      .then(
        () => undefined,
        (error: unknown) => {
          log(`cannot sweep expired and unfinished uploads: ${(error as Error).message}`);
        },
      )
      .then(() => {
        store.db.finishErasing();
      })
      .then(
        () => undefined,
        (error: unknown) => {
          log(`cannot empty the database's log: ${(error as Error).message}`);
        },
      )
      .finally(() => {
        running = undefined;
      });
    return running;
  };
  const first = pass();
  const timer = setInterval(() => void pass(), sweepInterval);
  timer.unref();
  return {
    first,
    stop: async () => {
      clearInterval(timer);
      await running;
    },
  };
}
