import { formatTimestamp, type PasskeyList, type PasskeyRemoved } from "@wayfarerlabs/agention-api";
import { recordAudit } from "../audit/record.ts";
import type { Database } from "../database/database.ts";
import { invalidInput, notFound } from "../errors.ts";
import { authorizeScope, browserSessionOf, type Identity, ownPerson } from "../identity.ts";
import { authorizeCall, signedInRecently } from "../policy.ts";
import { everySession, type Store } from "../store/index.ts";
import { liveSessionsOf } from "./browser-sessions.ts";

// The operator's own list of their passkeys: each named, renamed at will, and
// removed while another remains. The authorization policy keeps removing one
// to a recent sign-in, as adding one is.

function listOf(db: Database, identity: Identity, now: number): PasskeyList {
  const rows = db
    .prepare(
      `SELECT id, name, created_at, last_used_at FROM passkeys
       WHERE person_id = ? ORDER BY created_at, id`,
    )
    .all(ownPerson(db, identity)) as {
    id: number;
    name: string;
    created_at: number;
    last_used_at: number | null;
  }[];
  return {
    passkeys: rows.map((row) => ({
      id: row.id,
      name: row.name,
      created_at: formatTimestamp(row.created_at),
      ...(row.last_used_at === null ? {} : { last_used_at: formatTimestamp(row.last_used_at) }),
      current: row.id === browserSessionOf(identity)?.passkeyId,
    })),
    recent: signedInRecently(identity, now),
  };
}

// listPasskeys lists the operator's passkeys, oldest first.
export function listPasskeys(store: Store, identity: Identity): PasskeyList {
  const { db } = store;
  return db.readTransaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "passkeys:read", now);
    return listOf(db, identity, now);
  });
}

// renamePasskey names one of the operator's passkeys anew.
export function renamePasskey(store: Store, identity: Identity, id: number, name: string): void {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "passkeys:write", now);
    const previous = db
      .prepare("SELECT name FROM passkeys WHERE id = ? AND person_id = ?")
      .get(id, ownPerson(db, identity)) as { name: string } | undefined;
    if (previous === undefined) {
      throw notFound("id");
    }
    db.prepare("UPDATE passkeys SET name = ? WHERE id = ?").run(name, id);
    recordAudit(store, now, { kind: "identity", identity }, "renamePasskey", {
      passkey: { id, name },
      previousName: previous.name,
    });
  });
}

// removePasskey removes one of the operator's passkeys, never the last, and
// with it every browser session it signed in, this one included if it did:
// the waits across sessions wake, so one those sessions hold ends now. Its
// audit event, naming the sessions it ends, is recorded just before the
// removal, in the same transaction, while the passkey that signed this
// browser in, which it may be, still has its name.
export function removePasskey(store: Store, identity: Identity, id: number): PasskeyRemoved {
  const { db } = store;
  const removed = db.transaction(
    () => {
      const now = store.clock();
      authorizeCall(db, identity, { group: "general", name: "removePasskey" }, now);
      authorizeScope(db, identity, "passkeys:write", now);
      const held = db
        .prepare("SELECT id, name FROM passkeys WHERE person_id = ?")
        .all(ownPerson(db, identity)) as { id: number; name: string }[];
      const passkey = held.find((row) => row.id === id);
      if (passkey === undefined) {
        throw notFound("id");
      }
      if (held.length === 1) {
        throw invalidInput("id", "this is your only passkey: add another before removing it");
      }
      const ended = liveSessionsOf(db, { passkeyId: id }, now);
      recordAudit(store, now, { kind: "identity", identity }, "removePasskey", {
        passkey: { id, name: passkey.name },
        endedSessions: ended,
      });
      db.prepare("DELETE FROM passkeys WHERE id = ?").run(id);
      return { signed_out: id === browserSessionOf(identity)?.passkeyId };
    },
    // Deleting a passkey cascades to its push subscriptions, whose endpoints
    // and keys are secrets.
    { erase: true },
  );
  store.notifier.notify(everySession);
  return removed;
}
