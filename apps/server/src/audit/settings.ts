import {
  type AuditSettings,
  type AuditSettingsInput,
  auditKeepDays,
  auditRetentionDays,
  formatTimestamp,
} from "@wayfarerlabs/agention-api";
import type { Database } from "../database/database.ts";
import { ApiError, invalidInput } from "../errors.ts";
import { authorizeScope, type Identity } from "../identity.ts";
import { authorizeCall } from "../policy.ts";
import type { Store } from "../store/store.ts";
import type { SinkKind } from "./actions.ts";
import { holdsAnyCursor } from "./cursors.ts";
import { recordAudit } from "./record.ts";

// The audit log's settings: its two retention windows, the days the database
// keeps events and the renamed files the file sink keeps. The database's in
// effect is agention serve's option when it was given one, else the value
// saved in Settings in the audit_settings row, else the default; every reader
// of it, the prune and the operations, asks auditSettingsInEffect when it
// acts, so a save reaches each without a restart. The files' keep is the
// option, else the default, and only the option changes it: no sink proves it
// holds what older files do, since a sink set up later starts at the oldest
// event the database still keeps (openCursor).
//
// A save lengthens the database's window freely, and shortens it freely while
// a configured sink has its cursor, since the prune then removes only events
// every cursor has passed. Any other shortening removes events no configured
// sink holds, so it needs the operator's confirmation, and is refused without
// it, the refusal counting what it would remove. With no cursor at all, even
// a confirmed one removes nothing until the warning has stood for warningDays
// under the shorter window. A window saved shorter stays in effect if the sink
// it was saved under is later forgotten.
//
// The warning stands while the prune is within warningDays of removing
// events no sink holds. With no cursor, the prune removes nothing until the
// warning has stood for warningDays under the window in effect, whatever
// lowered the window: an upgrade to a shorter default, agention serve's
// option, or a sink forgotten.

// The windows agention serve's options give, each undefined when its option
// was not given; tests and the app's own requests give none.
export interface GivenWindows {
  retentionDays?: number | undefined;
  keepDays?: number | undefined;
}

type InEffect = Pick<AuditSettings, "retention_days" | "keep_days">;

// savedRetentionDays reads the database's window Settings saved, null for
// none, as for no row. The row's check holds it to its bounds, so it is
// trusted.
export function savedRetentionDays(db: Database): number | null {
  return (
    db.one<{ retention_days: number | null }>(
      "SELECT retention_days FROM audit_settings WHERE id = 1",
    )?.retention_days ?? null
  );
}

function retentionOf(saved: number | null, given: GivenWindows): InEffect["retention_days"] {
  if (given.retentionDays !== undefined) {
    return { value: given.retentionDays, source: "option" };
  }
  return saved === null
    ? { value: auditRetentionDays.default, source: "default" }
    : { value: saved, source: "settings" };
}

// keepInEffect answers the files' keep in effect and where it comes from: the
// option given, else the default.
export function keepInEffect(given: GivenWindows): InEffect["keep_days"] {
  return given.keepDays === undefined
    ? { value: auditKeepDays.default, source: "default" }
    : { value: given.keepDays, source: "option" };
}

// auditSettingsInEffect answers each window in effect and where it comes
// from.
export function auditSettingsInEffect(db: Database, given: GivenWindows): InEffect {
  return {
    retention_days: retentionOf(savedRetentionDays(db), given),
    keep_days: keepInEffect(given),
  };
}

const day = 24 * 60 * 60 * 1000;

// How long before the oldest event falls due the warning stands.
export const warningDays = 5;

// oldestEventTime reads when the oldest event the database keeps, by its
// sequence, was recorded, if it keeps any.
export function oldestEventTime(db: Database): number | undefined {
  return db.one<{ time: number }>("SELECT time FROM audit_events ORDER BY seq LIMIT 1")?.time;
}

// warningStands says whether the prune is within warningDays of removing an
// event no sink holds, or already is: the retention is not 0, the database
// holds no sink's cursor at all, since any cursor holds back every event
// after it, and the oldest event, recorded at oldest and the first the prune
// removes, falls due within warningDays at now.
function warningStands(
  db: Database,
  retentionDays: number,
  oldest: number | undefined,
  now: number,
): oldest is number {
  return (
    retentionDays !== 0 &&
    oldest !== undefined &&
    !holdsAnyCursor(db) &&
    now >= oldest + (retentionDays - warningDays) * day
  );
}

// The warning's record, which the prune writes (noteWarning) and a save
// that changes the window clears, so nothing moves it earlier: since when
// it has stood, under the window it stood under.
function warningRecord(db: Database): { since: number; retentionDays: number } | undefined {
  const row = db.one<{ since: number | null; retention_days: number | null }>(
    `SELECT warning_since AS since, warning_retention_days AS retention_days
     FROM audit_settings WHERE id = 1`,
  );
  // The row's check holds the two null together.
  return row === undefined || row.since === null || row.retention_days === null
    ? undefined
    : { since: row.since, retentionDays: row.retention_days };
}

// auditWarning answers, while the warning stands, when the server starts
// removing events no sink holds: once the oldest event falls due, and never
// before the warning has stood for warningDays under the window in effect,
// counted from when the prune recorded it standing, or from now where it has
// not yet. So on an upgrade to a shorter default, a window shortened by
// agention serve's option, or a shorter one confirmed in Settings, the
// history past it waits warningDays. It reads
// what the prune reads by the prune's own rule (pruneAuditEvents), which
// removes the oldest event exactly once now is past deletesAt.
export function auditWarning(
  db: Database,
  retentionDays: number,
  oldest: number | undefined,
  now: number,
): { deletesAt: number } | undefined {
  if (!warningStands(db, retentionDays, oldest, now)) {
    return undefined;
  }
  return warningOf(warningRecord(db), retentionDays, oldest, now);
}

// warningOf answers the warning that stands, from its record: counted from
// when the record says it stood under this window, else from now.
function warningOf(
  record: { since: number; retentionDays: number } | undefined,
  retentionDays: number,
  oldest: number,
  now: number,
): { deletesAt: number } {
  const since = record?.retentionDays === retentionDays ? record.since : now;
  return { deletesAt: Math.max(oldest + retentionDays * day, since + warningDays * day) };
}

// removableEvents counts the events a prune pass at a time would remove
// under retentionDays, as though no warning held them back, by the prune's
// own rule (pruneAuditEvents): from the oldest, by sequence, each recorded
// before the cutoff and passed by every cursor, up to the first that is not.
export function removableEvents(db: Database, retentionDays: number, at: number): number {
  if (retentionDays === 0) {
    return 0;
  }
  const cutoff = at - retentionDays * day;
  return (
    db.one<{ count: number }>(
      `SELECT count(*) AS count FROM audit_events
       WHERE seq < coalesce(
         (SELECT seq FROM audit_events
          WHERE time >= :cutoff
             OR EXISTS (SELECT 1 FROM audit_sinks WHERE delivered_seq < audit_events.seq)
          ORDER BY seq LIMIT 1),
         (SELECT max(seq) + 1 FROM audit_events))`,
      { cutoff },
    )?.count ?? 0
  );
}

// noteWarning keeps the warning's record for the prune, inside its
// transaction, and answers the warning: it records now, with the window,
// when it first finds the warning standing under the window in effect, and
// clears the record once the warning stops, so a warning that stops and
// stands again, or stands under another window, waits its warningDays anew.
// The record is the server's own housekeeping, recorded in no event; a save
// that changes the window clears it, the reads never write it, and the
// browser's dismissal never touches it.
export function noteWarning(
  db: Database,
  retentionDays: number,
  now: number,
): { deletesAt: number } | undefined {
  const oldest = oldestEventTime(db);
  const record = warningRecord(db);
  if (!warningStands(db, retentionDays, oldest, now)) {
    if (record !== undefined) {
      db.prepare(
        "UPDATE audit_settings SET warning_since = NULL, warning_retention_days = NULL WHERE id = 1",
      ).run();
    }
    return undefined;
  }
  // A record under another window is replaced by one from now, which is
  // what warningOf counts it from.
  if (record?.retentionDays !== retentionDays) {
    db.prepare(
      `INSERT INTO audit_settings (id, warning_since, warning_retention_days) VALUES (1, ?, ?)
       ON CONFLICT (id) DO UPDATE SET warning_since = excluded.warning_since,
         warning_retention_days = excluded.warning_retention_days`,
    ).run(now, retentionDays);
  }
  return warningOf(record, retentionDays, oldest, now);
}

function answerOf(db: Database, given: GivenWindows, now: number): AuditSettings {
  const inEffect = auditSettingsInEffect(db, given);
  const oldest = oldestEventTime(db);
  const warning = auditWarning(db, inEffect.retention_days.value, oldest, now);
  return {
    ...inEffect,
    oldest_event_at: oldest === undefined ? null : formatTimestamp(oldest),
    warning: warning === undefined ? null : { deletes_at: formatTimestamp(warning.deletesAt) },
  };
}

// readAuditSettings reads the audit log's settings as they stand, with the
// oldest event's time and the warning, under audit:read, writing nothing.
export function readAuditSettings(
  store: Store,
  identity: Identity,
  given: GivenWindows,
): AuditSettings {
  const { db } = store;
  return db.readTransaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "audit:read", now);
    return answerOf(db, given, now);
  });
}

// shortens says whether a window of next is shorter than one of current, 0
// being longer than any number.
const shortens = (next: number, current: number) => next !== 0 && (current === 0 || next < current);

// saveAuditSettings saves the database's window the input gives, which needs
// a recent sign-in, and answers the settings as they then stand. Left out, it
// keeps what is saved, and null clears it. A window the option sets is
// refused, and so is a shorter one that removes events no configured sink
// holds, unless the input confirms it (above). A save that changes what is
// saved records setAuditSettings; one that changes nothing records nothing.
export function saveAuditSettings(
  store: Store,
  identity: Identity,
  services: { given: GivenWindows; configured: readonly SinkKind[] },
  input: AuditSettingsInput,
): AuditSettings {
  const { db } = store;
  const { given } = services;
  return db.transaction(() => {
    const now = store.clock();
    authorizeCall(db, identity, { group: "general", name: "saveAuditSettings" }, now);
    authorizeScope(db, identity, "settings:write", now);
    if (input.retention_days !== undefined && given.retentionDays !== undefined) {
      throw invalidInput(
        "retention_days",
        "is set by agention serve's --audit-retention-days, so leave it out",
      );
    }
    const previous = savedRetentionDays(db);
    const saved = input.retention_days === undefined ? previous : input.retention_days;
    const next = retentionOf(saved, given).value;
    const current = retentionOf(previous, given).value;
    // The configured sinks that have their cursor, each holding every event
    // the prune would remove.
    const held = new Set(
      db.all<{ name: SinkKind }>("SELECT name FROM audit_sinks").map((row) => row.name),
    );
    if (
      shortens(next, current) &&
      !services.configured.some((kind) => held.has(kind)) &&
      input.confirm_removal !== true
    ) {
      // With no cursor at all, nothing goes until the warning has stood its
      // days under the shorter window, so count what has passed it by then;
      // a kept cursor's events go at once.
      const count = removableEvents(db, next, held.size > 0 ? now : now + warningDays * day);
      throw new ApiError(
        "invalid_input",
        `would remove ${count} ${count === 1 ? "event" : "events"} no configured audit sink ` +
          "holds a copy of, and later ones as they pass it: send confirm_removal true to " +
          "shorten it, or set up a sink first",
        { field: "confirm_removal", wouldRemove: count },
      );
    }
    if (saved !== previous) {
      db.prepare(
        `INSERT INTO audit_settings (id, retention_days) VALUES (1, ?)
         ON CONFLICT (id) DO UPDATE SET retention_days = excluded.retention_days`,
      ).run(saved);
      recordAudit(store, now, { kind: "identity", identity }, "setAuditSettings", {
        saved,
        previous,
      });
    }
    if (next !== current) {
      // A warning recorded under an earlier window no longer counts, even one
      // under the window saved now, so a window lengthened and shortened
      // again between passes waits warningDays anew.
      db.prepare(
        "UPDATE audit_settings SET warning_since = NULL, warning_retention_days = NULL WHERE id = 1",
      ).run();
    }
    return answerOf(db, given, now);
  });
}
