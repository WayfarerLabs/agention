import type { Database } from "../database/database.ts";

// clearWarningRecord forgets when the warning of removing events no sink
// holds first stood, inside the caller's transaction, so the next prune pass
// that finds it standing records it anew and waits its days from then. The
// prune clears it once the warning stops; a save that changes the window, a
// sink's cursor opened, and a cursor forgotten clear it too, each in its own
// transaction, so none of those leaves an old record to end the next wait
// early, even when the server stops before another pass. A window that
// agention serve's option changes is noticed only by the next completed pass.
export function clearWarningRecord(db: Database): void {
  db.prepare(
    "UPDATE audit_settings SET warning_since = NULL, warning_retention_days = NULL WHERE id = 1",
  ).run();
}
