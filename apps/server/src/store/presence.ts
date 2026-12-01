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
// the minute; a call that changes neither writes nothing. A served call also
// clears when a call was last refused, which a later refusal of the version
// it served must not inherit. The general API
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
         api_version = :version,
         refused_at = NULL
       WHERE ${approvedSession}
         AND (${due} OR api_version IS NOT :version OR refused_at IS NOT NULL)`,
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
// acts for, and when that happened, kept to the minute as last seen is:
// writing when the version differs from the one recorded, when the stamp is
// due, or when the session's latest status entry is not before the stamp, so
// a refused call after a stop always counts, as bridgeVersionOf reads it; and
// nothing otherwise. A refused call leaves the last seen as it was: it did
// nothing on the session. A registration that is not approved as it runs
// records nothing.
export function recordRefusedVersion(
  store: Store,
  registrationId: number,
  apiVersion: number,
): void {
  const { db } = store;
  const due = "(refused_at IS NULL OR refused_at <= :now - :step OR refused_at > :now)";
  // The latest entry's time, by the log's primary key, the entry
  // bridgeVersionOf compares the stamp with. An entry in the stamp's own
  // millisecond does not count as before it there, so it is stamped again.
  const latest = `(
    SELECT u.created_at FROM session_updates u WHERE u.session_id = sessions.id
    ORDER BY u.seq DESC LIMIT 1
  )`;
  db.transaction(() => {
    db.prepare(
      `UPDATE sessions SET api_version = :version, refused_at = :now
       WHERE ${approvedSession}
         AND (api_version IS NOT :version OR ${due} OR ${latest} >= refused_at)`,
    ).run({
      now: store.clock(),
      registration: registrationId,
      step: seenStep,
      version: apiVersion,
    });
  });
}

// bridgeVersionOf is, in SQL over the sessions alias given, how the API
// version a session's bridge last stated stands with the server's:
// too_new above the server's version, too_old below the oldest it serves,
// behind below its own, and current; NULL before it has stated one, and
// while the session is not live. A live session holds an approved
// registration and has not stopped, as threadsSeen's stranded test reads it
// (thread-reads.ts), which restarting the session does not fix. A stopped
// session whose bridge the server refuses is live again once a refused call
// came after its stop, strictly, since that bridge can report no new state;
// a refusal in the stop's own millisecond is not after it, and
// recordRefusedVersion stamps the next one again. The
// server's versions are read here, never stored, so once an upgrade moves
// them every live session recorded at an old version stands as it now does,
// before it calls again; a stopped one then waits for a refused call.
export function bridgeVersionOf(sessions: string): string {
  const s = sessions;
  const refused = `(${s}.api_version > ${generalApi.version} OR ${s}.api_version < ${generalApi.oldest})`;
  return `CASE
    WHEN ${s}.api_version IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM registrations r WHERE r.session_id = ${s}.id AND r.status = 'approved'
      )
      OR (
        SELECT u.state = 'stopped' AND NOT (${refused} AND COALESCE(${s}.refused_at > u.created_at, 0))
        FROM session_updates u WHERE u.session_id = ${s}.id
        ORDER BY u.seq DESC LIMIT 1
      ) IS 1
      THEN NULL
    WHEN ${s}.api_version > ${generalApi.version} THEN 'too_new'
    WHEN ${s}.api_version < ${generalApi.oldest} THEN 'too_old'
    WHEN ${s}.api_version < ${generalApi.version} THEN 'behind'
    ELSE 'current'
  END`;
}
