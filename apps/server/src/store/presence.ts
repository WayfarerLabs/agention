import type { Store } from "./store.ts";

// A session's presence: when its agent last checked in, kept to the minute,
// and when its bridge last made a background request. The reads derive from
// them whether it is quiet, whether it is connected and whether its threads
// are stranded.

// The step last seen moves in: a check-in stamps it only once that moves it
// this far, so a polling agent writes about once a minute.
export const seenStep = 60_000;

// How long a background request keeps a session connected. A bridge makes
// one at least every 25 seconds while it runs, so a session stops showing
// connected within a minute of its bridge ending.
export const connectedFor = 60_000;

// markCheckedIn stamps the agent of the session a registration acts for as
// checked in now, when that moves its last check-in a minute or more, or when
// its last check-in is after now, so a clock stepped back never holds it
// still. The general API calls it on every call by an approved key but its
// bridge's background ones, before the call's own work, in a transaction of
// its own, so a call refused later still counts. A registration that is not
// approved as it runs, pending or revoked since its token was verified,
// stamps nothing.
export function markCheckedIn(store: Store, registrationId: number): void {
  const { db } = store;
  db.transaction(() => {
    db.prepare(
      `UPDATE sessions SET last_seen_at = :now
       WHERE id = (
           SELECT session_id FROM registrations WHERE id = :registration AND status = 'approved'
         )
         AND (last_seen_at IS NULL OR last_seen_at <= :now - :step OR last_seen_at > :now)`,
    ).run({ now: store.clock(), registration: registrationId, step: seenStep });
  });
}

// markBackground stamps the session a registration acts for as connected
// now, on every background request of its bridge, and never as a check-in.
// It stamps each one, so a clock stepped back moves it back on the next. A
// registration that is not approved as it runs stamps nothing.
export function markBackground(store: Store, registrationId: number): void {
  const { db } = store;
  db.transaction(() => {
    db.prepare(
      `UPDATE sessions SET background_at = :now
       WHERE id = (
         SELECT session_id FROM registrations WHERE id = :registration AND status = 'approved'
       )`,
    ).run({ now: store.clock(), registration: registrationId });
  });
}
