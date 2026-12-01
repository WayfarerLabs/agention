import { type BridgeVersion, generalApi, type SessionProblem } from "@wayfarerlabs/agention-api";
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
// clears where a refused call was recorded, which a later refusal of the
// version it served must not inherit. The general API calls it on every call
// by an approved key, before the call's own work, in a transaction of its
// own, so a call refused later still counts. A registration that is not
// approved as it runs marks nothing.
export function markSeen(store: Store, registrationId: number, apiVersion: number): void {
  const { db } = store;
  const due = "(last_seen_at IS NULL OR last_seen_at <= :now - :step OR last_seen_at > :now)";
  db.transaction(() => {
    db.prepare(
      `UPDATE sessions SET
         last_seen_at = CASE WHEN ${due} THEN :now ELSE last_seen_at END,
         api_version = :version,
         refused_at_seq = NULL
       WHERE ${approvedSession}
         AND (${due} OR api_version IS NOT :version OR refused_at_seq IS NOT NULL)`,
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
// acts for, with where in the session's status log it came: the sequence of
// its latest entry then, 0 with none, which bridgeVersionOf compares a stop
// with. It writes when the version differs from the one recorded or a status
// entry has arrived since, and nothing otherwise: status entries come only
// from served calls, and a change of version only as often as each key's
// budget for refused calls allows (trySpendForRefusedKey). A refused call leaves the last seen as it was: it
// did nothing on the session. A registration that is not approved as it runs
// records nothing.
export function recordRefusedVersion(
  store: Store,
  registrationId: number,
  apiVersion: number,
): void {
  const { db } = store;
  // The latest entry's sequence, by the log's primary key.
  const latest = `COALESCE(
    (SELECT max(u.seq) FROM session_updates u WHERE u.session_id = sessions.id), 0
  )`;
  db.transaction(() => {
    db.prepare(
      `UPDATE sessions SET api_version = :version, refused_at_seq = ${latest}
       WHERE ${approvedSession}
         AND (api_version IS NOT :version OR refused_at_seq IS NOT ${latest})`,
    ).run({ registration: registrationId, version: apiVersion });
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
// was recorded with the stop already its latest status entry, since that
// bridge can report no new state; the log's order decides, never the clock,
// so a refusal and a stop in one millisecond are told apart. The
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
        SELECT u.state = 'stopped' AND NOT (${refused} AND COALESCE(${s}.refused_at_seq >= u.seq, 0))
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

// The problem each standing of a bridge is, a current bridge being none: one
// behind the server works with less, and one the server refuses cannot work.
const bridgeProblems: Record<BridgeVersion, SessionProblem | undefined> = {
  current: undefined,
  behind: { kind: "bridge_behind", severity: "warning" },
  too_old: { kind: "bridge_too_old", severity: "error" },
  too_new: { kind: "bridge_too_new", severity: "error" },
};

// problemsOf is a session's problems, errors first, from how its bridge
// stands (bridgeVersionOf), undefined while it does not stand at all.
export function problemsOf(bridge: BridgeVersion | undefined): SessionProblem[] {
  const problem = bridge === undefined ? undefined : bridgeProblems[bridge];
  return problem === undefined ? [] : [problem];
}

// failingOf is, in SQL over the sessions alias given, whether a session has an
// error among its problems (problemsOf): whether its bridge stands where the
// problem is an error.
export function failingOf(sessions: string): string {
  const standings = Object.entries(bridgeProblems)
    .filter(([, problem]) => problem?.severity === "error")
    .map(([standing]) => `'${standing}'`);
  return `(${bridgeVersionOf(sessions)} IN (${standings.join(", ")}))`;
}
