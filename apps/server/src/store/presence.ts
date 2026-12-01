import { generalApi } from "@wayfarerlabs/agention-api";
import type { Store } from "./store.ts";

// A session's presence: when an approved credential of it last called, kept to
// the minute, from which the reads derive whether it is quiet and whether its
// threads are stranded; and the API version its bridge last stated, from
// which the reads derive how that bridge stands with the server.

// The step last seen moves in: a call stamps it only once that moves it this
// far, so a polling agent writes about once a minute.
export const seenStep = 60_000;

// The session an approved registration acts for, as a condition on sessions'
// id; a registration that is not approved as the statement runs, pending or
// revoked since its token was verified, names none.
const approvedSession = `id = (
    SELECT session_id FROM registrations WHERE id = :registration AND status = 'approved'
  )`;

// markSeen marks the session a registration acts for as seen now, speaking
// apiVersion, a version the general API has already checked it serves. It
// stamps the last seen when that moves it a minute or more, or when the last
// seen is after now, so a clock stepped back never holds it still, and
// records the version whenever it differs from the one recorded, whatever
// the minute; a call that changes neither writes nothing. The general API
// calls it on every call by an approved key, before the call's own work, in a
// transaction of its own, so a call refused later still counts. A
// registration that is not approved as it runs marks nothing.
export function markSeen(store: Store, registrationId: number, apiVersion: number): void {
  const { db } = store;
  const due = "(last_seen_at IS NULL OR last_seen_at <= :now - :step OR last_seen_at > :now)";
  db.transaction(() => {
    db.prepare(
      `UPDATE sessions SET
         last_seen_at = CASE WHEN ${due} THEN :now ELSE last_seen_at END,
         api_version = :version
       WHERE ${approvedSession} AND (${due} OR api_version IS NOT :version)`,
    ).run({
      now: store.clock(),
      registration: registrationId,
      step: seenStep,
      version: apiVersion,
    });
  });
}

// recordRefusedVersion records the API version a call by a registration
// stated when the server refused the call for that version, on the session it
// acts for, writing only when it differs from the one recorded. A refused call
// leaves the last seen as it was: it did nothing on the session. A
// registration that is not approved as it runs records nothing.
export function recordRefusedVersion(
  store: Store,
  registrationId: number,
  apiVersion: number,
): void {
  const { db } = store;
  db.transaction(() => {
    db.prepare(
      `UPDATE sessions SET api_version = :version
       WHERE ${approvedSession} AND api_version IS NOT :version`,
    ).run({ registration: registrationId, version: apiVersion });
  });
}

// bridgeVersionOf is, in SQL over the sessions alias given, how the API
// version a session's bridge last stated stands with the server's: NULL while
// the session is not live, holding no approved registration or stopped by its
// latest status, which restarting the session does not fix, and before it has
// stated one; otherwise too_new above the server's version, too_old below the
// oldest it serves, behind below its own, and current. The server's versions
// are read here, never stored, so once an upgrade moves them every live
// session recorded at an old version stands as it now does, before it calls
// again.
export function bridgeVersionOf(sessions: string): string {
  return `CASE
    WHEN ${sessions}.api_version IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM registrations r WHERE r.session_id = ${sessions}.id AND r.status = 'approved'
      )
      OR (
        SELECT u.state FROM session_updates u WHERE u.session_id = ${sessions}.id
        ORDER BY u.seq DESC LIMIT 1
      ) IS 'stopped'
      THEN NULL
    WHEN ${sessions}.api_version > ${generalApi.version} THEN 'too_new'
    WHEN ${sessions}.api_version < ${generalApi.oldest} THEN 'too_old'
    WHEN ${sessions}.api_version < ${generalApi.version} THEN 'behind'
    ELSE 'current'
  END`;
}
