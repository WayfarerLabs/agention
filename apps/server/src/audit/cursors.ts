import type { AuditSinkErrorClass } from "@wayfarerlabs/agention-api";
import type { Database } from "../database/database.ts";
import type { Store } from "../store/store.ts";
import type { SinkKind } from "./actions.ts";
import { openAt, recordAudit } from "./record.ts";
import { clearWarningRecord } from "./warning-record.ts";

// Each sink's cursor: the last sequence it delivered, kept in audit_sinks by
// its kind. The table is every sink's outbox: a sink's batch is the events
// after its cursor, in sequence, stopping before the first coalesced failure
// still open.

export const sinkKinds: readonly SinkKind[] = ["stdout", "file", "otlp"];

// An event as a sink receives it.
export interface AuditRecord {
  seq: number;
  uid: string;
  time: number;
  json: string;
}

// The most a batch holds: 100 events, or 1 MiB of them, but always one.
export const maxBatchEvents = 100;
export const maxBatchBytes = 1024 * 1024;

// holdsAnyCursor says whether the database keeps any sink's cursor, for a
// sink configured or not. While one does, retention removes only events
// every cursor has passed, so none is removed that no sink received.
export function holdsAnyCursor(db: Database): boolean {
  return db.one("SELECT 1 AS held FROM audit_sinks LIMIT 1") !== undefined;
}

// openCursor gives a sink new to the database its cursor, just before the
// oldest event retained, or, with none retained, at the latest sequence ever
// taken, so a new destination receives every event the log still holds; a
// sink that has a cursor keeps it. Opening one clears the warning's record,
// which no longer stands while a cursor is kept (clearWarningRecord). It
// answers the cursor.
export function openCursor(store: Store, kind: SinkKind): number {
  const { db } = store;
  return db.transaction(() => {
    const held = db.one<{ delivered_seq: number }>(
      "SELECT delivered_seq FROM audit_sinks WHERE name = ?",
      kind,
    );
    if (held !== undefined) {
      return held.delivered_seq;
    }
    const { start } = db.mustOne<{ start: number }>(
      `SELECT coalesce(
         (SELECT min(seq) - 1 FROM audit_events),
         (SELECT seq FROM sqlite_sequence WHERE name = 'audit_events'),
         0) AS start`,
    );
    db.prepare("INSERT INTO audit_sinks (name, delivered_seq, created_at) VALUES (?, ?, ?)").run(
      kind,
      start,
      store.clock(),
    );
    clearWarningRecord(db);
    return start;
  });
}

// A sink's next events, after its cursor and before the first event after it
// still open by the store's clock. The open events are found through their
// own index, which INDEXED BY names, since SQLite would otherwise walk the
// primary key from its start for min(seq), the whole backlog. Delivery closes
// every event it takes, so none behind the cursor is open; bounding the open
// events by the cursor is defense in depth.
export const batchQuery = `SELECT seq, uid, time, event FROM audit_events
  WHERE seq > :delivered
    AND seq < coalesce(
      (SELECT min(seq) FROM audit_events INDEXED BY audit_events_open
        WHERE ${openAt} AND seq > :delivered),
      9223372036854775807)
  ORDER BY seq LIMIT ${maxBatchEvents}`;

// When the first event still open ends, through the same index.
export const openEndQuery = `SELECT min(open_until) AS ends
  FROM audit_events INDEXED BY audit_events_open WHERE ${openAt} AND seq > :delivered`;

// readBatch reads a sink's next batch, and closes each coalesced failure in
// it, in the same transaction: once an event is copied for a destination,
// nothing counts into it again, even once a clock stepped back makes it look
// open, so every destination and the database hold the same count for it,
// and a later failure of its kind starts an event of its own.
export function readBatch(store: Store, delivered: number): AuditRecord[] {
  const { db } = store;
  return db.transaction(() => {
    const rows = db.all<{
      seq: number;
      uid: string;
      time: number;
      event: string;
    }>(batchQuery, { delivered, now: store.clock() });
    const batch: AuditRecord[] = [];
    let bytes = 0;
    for (const row of rows) {
      bytes += Buffer.byteLength(row.event);
      if (batch.length > 0 && bytes > maxBatchBytes) {
        break;
      }
      batch.push({ seq: row.seq, uid: row.uid, time: row.time, json: row.event });
    }
    const [first, last] = [batch[0]?.seq, batch.at(-1)?.seq];
    if (first !== undefined && last !== undefined) {
      db.prepare(
        `UPDATE audit_events SET open_until = NULL
         WHERE seq BETWEEN ? AND ? AND open_until IS NOT NULL`,
      ).run(first, last);
    }
    return batch;
  });
}

// nextOpenEnd answers when the first coalesced failure still open after a
// sink's cursor ends, if one is, which is when the events behind it become
// deliverable to that sink.
export function nextOpenEnd(store: Store, delivered: number): number | undefined {
  const { db } = store;
  return db.readTransaction(() => {
    const row = db.mustOne<{ ends: number | null }>(openEndQuery, {
      delivered,
      now: store.clock(),
    });
    return row.ends ?? undefined;
  });
}

// advanceCursor moves a sink's cursor to the last sequence it delivered,
// noting when, and ends any failure it had noted, since the sink delivers
// again. It answers false when the sink has no cursor, as once agention audit
// forget-sink has removed it from a server still running.
export function advanceCursor(store: Store, kind: SinkKind, through: number): boolean {
  return store.db.transaction(
    () =>
      store.db
        .prepare(
          `UPDATE audit_sinks SET delivered_seq = max(delivered_seq, :through), delivered_at = :now,
             failing_since = NULL, error_class = NULL, error_code = NULL, error_status = NULL,
             refused_seq = NULL
           WHERE name = :kind`,
        )
        .run({ through, now: store.clock(), kind }).changes === 1,
  );
}

// What audit_sinks keeps of a failed delivery: its class, and the error code
// or the HTTP status it had, if any, never a message, which can name where
// the sink delivers; and for a refusal of a single event, that event's
// sequence, which agention audit skip-event moves the sink past.
export interface SinkFailure {
  errorClass: AuditSinkErrorClass;
  code?: string | undefined;
  status?: number | undefined;
  refusedSeq?: number | undefined;
}

// noteSinkFailure notes that a sink's delivery failed: since when its
// deliveries have been failing, kept from the first failure after it last
// delivered, even across a restart, until its next delivery, but for a
// refusal, which pauses the sink from its own time; and the last failure's
// class, code and status. It answers since when the sink has been
// failing, or undefined for a sink with no cursor, which it leaves as it is.
export function noteSinkFailure(
  store: Store,
  kind: SinkKind,
  failure: SinkFailure,
): number | undefined {
  return store.db.transaction(() => {
    const row = store.db.one<{ failing_since: number }>(
      `UPDATE audit_sinks SET failing_since = CASE :errorClass
           WHEN 'refused' THEN :now ELSE coalesce(failing_since, :now) END,
         error_class = :errorClass, error_code = :code, error_status = :status,
         refused_seq = :refusedSeq
       WHERE name = :kind RETURNING failing_since`,
      {
        now: store.clock(),
        errorClass: failure.errorClass,
        code: failure.code ?? null,
        status: failure.status ?? null,
        refusedSeq: failure.refusedSeq ?? null,
        kind,
      },
    );
    return row?.failing_since;
  });
}

// errorCode answers an error's code, such as ENOSPC from the system or
// ERR_STREAM_DESTROYED from Node, the only part of a failure audit_sinks
// keeps; anything else, a message included, is none.
export function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : undefined;
}

// How far behind a cursor is: the events after it, and when the oldest of
// them was recorded.
export interface Lag {
  behind: number;
  oldest: number | undefined;
}

export function lagOf(store: Store, delivered: number): Lag {
  const { db } = store;
  return db.readTransaction(() => {
    const row = db.mustOne<{ behind: number; oldest: number | null }>(
      "SELECT count(*) AS behind, min(time) AS oldest FROM audit_events WHERE seq > ?",
      delivered,
    );
    return { behind: row.behind, oldest: row.oldest ?? undefined };
  });
}

// cursorsOf lists every cursor the database holds, by kind.
export function cursorsOf(store: Store): { kind: SinkKind; delivered: number }[] {
  const { db } = store;
  return db.readTransaction(() =>
    db
      .all<{ name: SinkKind; delivered_seq: number }>(
        "SELECT name, delivered_seq FROM audit_sinks ORDER BY name",
      )
      .map((row) => ({ kind: row.name, delivered: row.delivered_seq })),
  );
}

// forgetSink removes a sink's cursor, so retention no longer waits for it,
// and records that the command line forgot it, with the sequence it had
// delivered, in one transaction, clearing the warning's record, so a warning
// that stands again once no cursor is kept waits its days anew. It answers
// that sequence, or undefined for a kind with no cursor, which changes
// nothing.
export function forgetSink(store: Store, kind: SinkKind): number | undefined {
  const { db } = store;
  return db.transaction(() => {
    const forgotten = db.one<{ delivered_seq: number }>(
      "DELETE FROM audit_sinks WHERE name = ? RETURNING delivered_seq",
      kind,
    );
    if (forgotten === undefined) {
      return undefined;
    }
    // No record stands while a cursor is held, since openCursor clears it
    // and the prune records only with none; clearing here too keeps the
    // fresh wait local to the transition that ends the last cursor.
    clearWarningRecord(db);
    recordAudit(store, store.clock(), { kind: "cli", command: "audit forget-sink" }, "forgetSink", {
      sink: kind,
      deliveredSeq: forgotten.delivered_seq,
    });
    return forgotten.delivered_seq;
  });
}

// What agention audit skip-event found: the event it moved a sink past, or
// why it moved none.
export type SkipEvent =
  // The sink's cursor moved past the event, which was recorded.
  | { outcome: "skipped"; seq: number; uid: string }
  // Its cursor is already past the event refused, seq, so the next start of
  // agention serve resumes it from the event after.
  | { outcome: "skipped_already"; seq: number }
  // The sink is paused, answered status, by a refusal that named no single
  // event: one of several events, or not about the event, such as of its
  // credentials or its address.
  | { outcome: "no_single_event"; status: number }
  // The sink is not paused, or has no cursor at all.
  | { outcome: "not_paused" };

// A state skipEvent cannot act on, which no path of the server makes, such
// as a refused event no longer the next after the cursor.
export class SkipEventError extends Error {}

// skipEvent moves a paused sink's cursor past the one event its destination
// refused, when the pause named that event in refused_seq, and records that
// the command line skipped it, naming the sink and the event, in one
// transaction. Any other state changes nothing. The sink stays paused, as
// audit_sinks keeps it, until the next start of agention serve resumes it
// from the event after; a server still running delivers nothing more to it
// meanwhile, since its loop ended with the pause. A start whose first
// delivery is under way, its result not yet overwriting the refusal, may
// still deliver the skipped event, as delivering at least once allows.
export function skipEvent(store: Store, kind: SinkKind): SkipEvent {
  const { db } = store;
  return db.transaction(() => {
    const sink = db.one<{
      delivered_seq: number;
      error_class: AuditSinkErrorClass | null;
      error_status: number | null;
      refused_seq: number | null;
    }>(
      `SELECT delivered_seq, error_class, error_status, refused_seq FROM audit_sinks
       WHERE name = ?`,
      kind,
    );
    if (sink?.error_class !== "refused") {
      return { outcome: "not_paused" };
    }
    if (sink.refused_seq === null) {
      // A refusal always keeps its status, as audit_sinks' CHECK holds.
      return { outcome: "no_single_event", status: sink.error_status ?? 0 };
    }
    if (sink.refused_seq <= sink.delivered_seq) {
      return { outcome: "skipped_already", seq: sink.refused_seq };
    }
    // The refused event was the first after the cursor when the sink sent
    // it, and a delivery, the cursor's one other move, clears it, so it
    // still is.
    const next = db.one<{ seq: number; uid: string }>(
      "SELECT seq, uid FROM audit_events WHERE seq > ? ORDER BY seq LIMIT 1",
      sink.delivered_seq,
    );
    if (next?.seq !== sink.refused_seq) {
      throw new SkipEventError(
        `the ${kind} sink's refused event, sequence ${sink.refused_seq}, is not the next it ` +
          "would send; nothing was changed",
      );
    }
    db.prepare("UPDATE audit_sinks SET delivered_seq = ? WHERE name = ?").run(next.seq, kind);
    recordAudit(store, store.clock(), { kind: "cli", command: "audit skip-event" }, "skipEvent", {
      sink: kind,
      skipped: { seq: next.seq, uid: next.uid },
    });
    return { outcome: "skipped", seq: next.seq, uid: next.uid };
  });
}
