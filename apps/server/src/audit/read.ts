import {
  type AuditCredentialKind,
  type AuditEvent,
  type AuditEventList,
  type AuditEventsQuery,
  type AuditSink,
  type AuditSinkErrorClass,
  type AuditSinkList,
  formatTimestamp,
  generalApi,
  generalApiAddedIn,
} from "@wayfarerlabs/agention-api";
import { authorizeScope, type Identity } from "../identity.ts";
import type { Store } from "../store/store.ts";
import type { SinkKind } from "./actions.ts";
import { openAt } from "./record.ts";

// Reading the audit log, for the operator: a page of its events, and each
// sink's delivery. Both read under audit:read and write nothing, so reading
// the log is never recorded in it.

interface EventRow {
  seq: number;
  time: number;
  action: string;
  outcome: "success" | "failure";
  credential_kind: AuditCredentialKind;
  credential_id: string | null;
  open: number;
  event: string;
}

// auditEventsStatement builds a read's statement, with its parameters, from
// the filters it has and the time it runs at: the index it walks is chosen by
// the filter that leads, so a page is a range of one index in the log's order,
// and INDEXED BY names it, so a missing index fails the statement rather than
// walking the whole log. A filter that does not lead is tested on the rows
// the index gives. Each filter is a plain equality, the outcome written as its
// literal, one of two, so the planner can match the failures' partial index;
// nothing a client sent is written into the text.
export function auditEventsStatement(
  query: AuditEventsQuery,
  now: number,
): { sql: string; parameters: Record<string, string | number | null> } {
  const where: string[] = [];
  const parameters: Record<string, string | number | null> = { now, limit: query.limit };
  let index = "";
  if (query.credential_kind !== undefined) {
    index = "INDEXED BY audit_events_credentials";
    where.push("credential_kind = :kind", "credential_id IS :id");
    parameters.kind = query.credential_kind;
    parameters.id = query.credential_id ?? null;
  }
  if (query.action !== undefined) {
    index ||= "INDEXED BY audit_events_actions";
    where.push("action = :action");
    parameters.action = query.action;
  }
  if (query.outcome !== undefined) {
    if (query.outcome === "failure") {
      index ||= "INDEXED BY audit_events_failures";
    }
    where.push(query.outcome === "failure" ? "outcome = 'failure'" : "outcome = 'success'");
  }
  if (query.before !== undefined) {
    where.push("seq < :before");
    parameters.before = query.before;
  }
  const sql = `SELECT seq, time, action, outcome, credential_kind, credential_id, event,
      coalesce(${openAt}, 0) AS open
    FROM audit_events ${index}
    ${where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`}
    ORDER BY seq DESC LIMIT :limit`;
  return { sql, parameters };
}

// listAuditEvents reads a page of the log, newest first, before the sequence
// the query gives or from the latest without one, filtered as it asks.
export function listAuditEvents(
  store: Store,
  identity: Identity,
  query: AuditEventsQuery,
): AuditEventList {
  const { db } = store;
  return db.readTransaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "audit:read", now);
    const { sql, parameters } = auditEventsStatement(query, now);
    const rows = db.all<EventRow>(sql, parameters);
    return { events: rows.map(eventOf) };
  });
}

function eventOf(row: EventRow): AuditEvent {
  return {
    seq: row.seq,
    time: formatTimestamp(row.time),
    action: row.action,
    outcome: row.outcome,
    credential:
      row.credential_id === null
        ? { kind: row.credential_kind }
        : { kind: row.credential_kind, id: row.credential_id },
    open: row.open === 1,
    event: JSON.parse(row.event) as Record<string, unknown>,
  };
}

interface SinkRow {
  name: SinkKind;
  delivered_seq: number;
  delivered_at: number | null;
  failing_since: number | null;
  error_class: AuditSinkErrorClass | null;
  error_code: string | null;
  error_status: number | null;
}

// listAuditSinks answers each sink's delivery: each sink this server delivers
// to, the configured kinds, and each cursor the database keeps for one it
// does not, in kind order, but for the OTLP sink to a version of the general
// API before it (generalApiAddedIn). Sequences are taken one after another with none
// skipped, and only events every cursor has passed are ever removed, so the
// events after a cursor number the head less the cursor.
export function listAuditSinks(
  store: Store,
  identity: Identity,
  configured: readonly SinkKind[],
): AuditSinkList {
  const { db } = store;
  return db.readTransaction(() => {
    authorizeScope(db, identity, "audit:read", store.clock());
    const { head } = db.mustOne<{ head: number }>(
      "SELECT coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'audit_events'), 0) AS head",
    );
    const rows = db.all<SinkRow>(
      `SELECT name, delivered_seq, delivered_at, failing_since, error_class, error_code,
         error_status FROM audit_sinks`,
    );
    const held = new Map(rows.map((row) => [row.name, row]));
    // A client of a version before the OTLP sink never meets it.
    const otlp =
      (identity.origin.generalApiVersion ?? generalApi.version) >= generalApiAddedIn.otlpSink;
    const kinds = [...new Set([...configured, ...held.keys()])]
      .filter((kind) => otlp || kind !== "otlp")
      .sort();
    const sinks = kinds.map((kind): AuditSink => {
      const row = held.get(kind);
      if (row === undefined) {
        return { kind, configured: true };
      }
      const behind = Math.max(0, head - row.delivered_seq);
      const oldest =
        behind === 0
          ? undefined
          : db.one<{ time: number }>(
              "SELECT time FROM audit_events WHERE seq = ?",
              row.delivered_seq + 1,
            );
      return {
        kind,
        configured: configured.includes(kind),
        delivered_seq: row.delivered_seq,
        behind,
        ...(oldest === undefined ? {} : { oldest_undelivered: formatTimestamp(oldest.time) }),
        ...(row.delivered_at === null ? {} : { delivered_at: formatTimestamp(row.delivered_at) }),
        ...(row.failing_since === null
          ? {}
          : { failing_since: formatTimestamp(row.failing_since) }),
        ...(row.error_class === null ? {} : { error_class: row.error_class }),
        ...(row.error_code === null ? {} : { error_code: row.error_code }),
        ...(row.error_status === null ? {} : { error_status: row.error_status }),
      };
    });
    return { sinks };
  });
}
