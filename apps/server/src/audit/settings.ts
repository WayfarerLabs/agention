import {
  type AuditSettings,
  type AuditSettingsInput,
  auditKeepDays,
  auditRetentionDays,
  formatTimestamp,
} from "@wayfarerlabs/agention-api";
import type { Database } from "../database/database.ts";
import { invalidInput } from "../errors.ts";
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
// A save lengthens the database's window freely, but shortens it only while a
// configured sink has its cursor, so the prune removes only events every
// cursor has passed and Settings never removes the last copy of an event. A
// shortening otherwise takes agention serve's option. A window saved shorter
// stays in effect if the sink it was saved under is later forgotten.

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

// auditWarning answers when the oldest event, recorded at oldest, falls due,
// while the prune is within warningDays of removing an event no sink holds,
// or already is: the retention is not 0, the database holds no sink's cursor
// at all, since any cursor holds back every event after it, and the oldest
// event, the first the prune removes, falls due within warningDays at now.
// It reads what the prune reads by the prune's own rule
// (pruneAuditEvents): the prune removes the oldest event exactly once now is
// past deletesAt.
export function auditWarning(
  db: Database,
  retentionDays: number,
  oldest: number | undefined,
  now: number,
): { deletesAt: number } | undefined {
  if (retentionDays === 0 || oldest === undefined || holdsAnyCursor(db)) {
    return undefined;
  }
  const deletesAt = oldest + retentionDays * day;
  return now >= deletesAt - warningDays * day ? { deletesAt } : undefined;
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
// refused, and so is a shorter one unless a sink holds what it would remove
// (above). A save that changes what is saved records setAuditSettings; one
// that changes nothing records nothing.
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
    // The configured sinks that have their cursor, each holding every event
    // the prune would remove.
    const held = new Set(
      db.all<{ name: SinkKind }>("SELECT name FROM audit_sinks").map((row) => row.name),
    );
    if (
      shortens(retentionOf(saved, given).value, retentionOf(previous, given).value) &&
      !services.configured.some((kind) => held.has(kind))
    ) {
      throw invalidInput(
        "retention_days",
        "would remove events no audit sink holds a copy of: set up a sink first, as Settings' " +
          "audit log shows under Delivery, or give agention serve --audit-retention-days, which " +
          "sets it whatever the sinks",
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
    return answerOf(db, given, now);
  });
}
