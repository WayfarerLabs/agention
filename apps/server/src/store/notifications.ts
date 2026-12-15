import {
  formatTimestamp,
  maxPushDevices,
  type NotificationsState,
  type PushClose,
  type PushDevice,
  type PushDeviceResult,
  type PushPayload,
  type PushReason,
  type PushSubscriptionInput,
  refusedFilterNames,
  refusedFiltersOn,
  type ThreadSummary,
} from "@wayfarerlabs/agention-api";
import { createECDH } from "node:crypto";
import { recordAudit } from "../audit/record.ts";
import type { Database } from "../database/database.ts";
import { invalidInput, notFound } from "../errors.ts";
import {
  authorizeScope,
  type BrowserSessionCredential,
  browserSessionOf,
  checkCredential,
  type Identity,
} from "../identity.ts";
import { authorizeCall, signedInRecently } from "../policy.ts";
import { endpointProblem } from "../push/endpoint.ts";
import { findOperator } from "./directory.ts";
import { closeNotified } from "./notified.ts";
import { sessionThreadOf } from "./old-format.ts";
import { readView } from "./saved-views.ts";
import type { ClearedNotified, Store } from "./store.ts";
import { threadKept } from "./thread-filters.ts";
import { readThread, snoozedBy, viewerAndCutoff } from "./thread-reads.ts";

// Notifications, as the store keeps them: which saved views notify, the
// devices that receive notifications, and the check, after an agent's message
// or as a snooze ends, of whether its thread now needs the operator. Only a
// browser session reaches the views' notifying and the devices, which the
// authorization policy keeps to a passkey's sign-in; no API key or agent does.
// The sender (push/sender.ts) does the network work; nothing here does.

// Every write that may remove or replace a push subscription erases its secret
// endpoint and keys from the database's files; these operations run rarely, so
// each erases unconditionally.
const eraseSubscription = { erase: true } as const;

// actorOf is an audit event's actor for an identity.
const actorOf = (identity: Identity) => ({ kind: "identity", identity }) as const;

// thisBrowser answers the browser session a device's subscription is held
// under, which only an identity signed in with a passkey has: a subscription
// is this browser's, so there is none to turn on or refresh without one.
function thisBrowser(identity: Identity): BrowserSessionCredential {
  const session = browserSessionOf(identity);
  if (session === undefined) {
    throw notFound();
  }
  return session;
}

// readNotifications reads what Settings show of notifications.
export function readNotifications(
  store: Store,
  identity: Identity,
  publicKey: string,
): NotificationsState {
  const { db } = store;
  return db.readTransaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "notifications:read", now);
    const current = browserSessionOf(identity)?.id;
    const devices = db
      .all<DeviceRow>(
        `SELECT id, label, session_id, created_at, accepted_at FROM push_subscriptions
         ORDER BY id`,
      )
      .map((row) => deviceOf(row, current));
    const notifying = db
      .all<{ id: number }>("SELECT id FROM saved_views WHERE notifies = 1 ORDER BY id")
      .map((row) => row.id);
    return {
      public_key: publicKey,
      recent: signedInRecently(identity, now),
      devices,
      notifying,
    };
  });
}

// notifyView turns a saved view's notifying on, refusing a view with a filter
// on that a notifying view refuses. Turning on a view that already notifies
// changes nothing and records nothing.
export function notifyView(store: Store, identity: Identity, id: number): void {
  const { db } = store;
  db.transaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "notifications:write", now);
    const row = db.one<{ name: string; view: string; notifies: number }>(
      "SELECT name, view, notifies FROM saved_views WHERE id = ?",
      id,
    );
    if (row === undefined) {
      throw notFound("view");
    }
    const [refused] = refusedFiltersOn(readView(row.view));
    if (refused !== undefined) {
      throw invalidInput(
        "view",
        `its ${refusedFilterNames[refused]} filter is on, and a view with that filter on cannot notify`,
      );
    }
    if (row.notifies === 1) {
      return;
    }
    db.prepare("UPDATE saved_views SET notifies = 1 WHERE id = ?").run(id);
    recordAudit(store, now, actorOf(identity), "notifyView", { view: { id, name: row.name } });
  });
}

// stopNotifying turns a saved view's notifying off. Turning off a view that
// does not notify changes nothing and records nothing.
export function stopNotifying(store: Store, identity: Identity, id: number): void {
  const { db } = store;
  db.transaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "notifications:write", now);
    const row = db.one<{ name: string; notifies: number }>(
      "SELECT name, notifies FROM saved_views WHERE id = ?",
      id,
    );
    if (row === undefined) {
      throw notFound("id");
    }
    if (row.notifies === 0) {
      return;
    }
    db.prepare("UPDATE saved_views SET notifies = 0 WHERE id = ?").run(id);
    recordAudit(store, now, actorOf(identity), "stopNotifying", { view: { id, name: row.name } });
  });
}

// A device's row as Settings list it.
interface DeviceRow {
  id: number;
  label: string;
  session_id: string;
  created_at: number;
  accepted_at: number | null;
}

const deviceOf = (row: DeviceRow, current: string | undefined): PushDevice => ({
  id: row.id,
  label: row.label,
  created_at: formatTimestamp(row.created_at),
  ...(row.accepted_at === null ? {} : { accepted_at: formatTimestamp(row.accepted_at) }),
  current: row.session_id === current,
});

// readDevice reads a device as Settings list it.
const readDevice = (db: Database, id: number, current: string): PushDevice =>
  deviceOf(
    db.mustOne<DeviceRow>(
      `SELECT id, label, session_id, created_at, accepted_at FROM push_subscriptions
       WHERE id = ?`,
      id,
    ),
    current,
  );

// A subscription as a device sent it, checked: an endpoint the server sends
// to, in its canonical form, so one subscription is never stored twice
// under two spellings, keys that decode to a P-256 point and a 16-octet
// secret, its label, and whether its worker can close, as 1 or 0.
interface Subscription {
  endpoint: string;
  p256dh: Buffer;
  auth: Buffer;
  label: string;
  canClose: number;
}

// checkedSubscription checks a subscription's endpoint and keys, which arrive
// from the browser.
function checkedSubscription(input: PushSubscriptionInput): Subscription {
  const problem = endpointProblem(input.endpoint);
  if (problem !== undefined) {
    throw invalidInput("endpoint", problem);
  }
  const p256dh = Buffer.from(input.keys.p256dh, "base64url");
  if (p256dh.length !== 65 || !onCurve(p256dh)) {
    throw invalidInput("keys.p256dh", "must be base64url of a P-256 public key, 65 octets");
  }
  const auth = Buffer.from(input.keys.auth, "base64url");
  if (auth.length !== 16) {
    throw invalidInput("keys.auth", "must be base64url of 16 octets");
  }
  return {
    endpoint: new URL(input.endpoint).href,
    p256dh,
    auth,
    label: input.label,
    canClose: Number(input.can_close),
  };
}

// onCurve says whether a public key is a point on P-256, by agreeing a secret
// with it from a key thrown away.
function onCurve(point: Buffer): boolean {
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    ecdh.computeSecret(point);
    return true;
  } catch {
    return false;
  }
}

// A subscription the server holds, as On and a refresh compare it.
interface HeldRow {
  id: number;
  p256dh: Uint8Array;
  auth: Uint8Array;
  label: string;
  can_close: number;
  passkey_id: number;
  session_id: string;
}

const heldRow = (db: Database, endpoint: string) =>
  db.one<HeldRow>(
    `SELECT id, p256dh, auth, label, can_close, passkey_id, session_id FROM push_subscriptions
     WHERE endpoint = ?`,
    endpoint,
  );

// updateHeld brings a held subscription up to date: the keys, label and
// worker's ability the device sent, and the browser session and passkey now
// holding it, first
// removing any other row that session holds, its browser's older
// subscription, so a session holds one. Only a change is recorded.
function updateHeld(
  store: Store,
  identity: Identity,
  now: number,
  held: HeldRow,
  subscription: Subscription,
  session: BrowserSessionCredential,
): PushDeviceResult {
  const { db } = store;
  const replaced = db
    .all<{ id: number }>(
      "DELETE FROM push_subscriptions WHERE session_id = ? AND id <> ? RETURNING id",
      session.id,
      held.id,
    )
    .map((row) => row.id);
  const changed =
    replaced.length > 0 ||
    !subscription.p256dh.equals(held.p256dh) ||
    !subscription.auth.equals(held.auth) ||
    subscription.label !== held.label ||
    subscription.canClose !== held.can_close ||
    session.passkeyId !== held.passkey_id ||
    session.id !== held.session_id;
  if (changed) {
    db.prepare(
      `UPDATE push_subscriptions SET p256dh = ?, auth = ?, label = ?, can_close = ?, passkey_id = ?,
         session_id = ? WHERE id = ?`,
    ).run(
      subscription.p256dh,
      subscription.auth,
      subscription.label,
      subscription.canClose,
      session.passkeyId,
      session.id,
      held.id,
    );
    recordAudit(store, now, actorOf(identity), "refreshPushDevice", {
      device: { id: held.id, name: subscription.label },
      replaced,
    });
  }
  return { device: readDevice(db, held.id, session.id) };
}

// turnOnDevice registers this browser's subscription, which the
// authorization policy keeps to a recent sign-in. An endpoint the server
// already holds is updated as a refresh updates it, rather than duplicated; a
// new one takes the place of the subscription this browser session holds, if
// any, or is added while fewer than maxPushDevices are.
export function turnOnDevice(
  store: Store,
  identity: Identity,
  input: PushSubscriptionInput,
): PushDeviceResult {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    authorizeCall(db, identity, { group: "web", name: "turnOnDevice" }, now);
    const session = thisBrowser(identity);
    const subscription = checkedSubscription(input);
    const held = heldRow(db, subscription.endpoint);
    if (held !== undefined) {
      return updateHeld(store, identity, now, held, subscription, session);
    }
    const replaced = db
      .all<{ id: number }>(
        "DELETE FROM push_subscriptions WHERE session_id = ? RETURNING id",
        session.id,
      )
      .map((row) => row.id);
    const { count } = db.mustOne<{ count: number }>(
      "SELECT count(*) AS count FROM push_subscriptions",
    );
    if (count >= maxPushDevices) {
      throw invalidInput(
        undefined,
        `${maxPushDevices} devices receive notifications, the most there can be; remove one first`,
      );
    }
    const { id } = db.mustOne<{ id: number }>(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, passkey_id, session_id, label,
         can_close, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      subscription.endpoint,
      subscription.p256dh,
      subscription.auth,
      session.passkeyId,
      session.id,
      subscription.label,
      subscription.canClose,
      now,
    );
    recordAudit(store, now, actorOf(identity), "addPushDevice", {
      device: { id, name: subscription.label },
      replaced,
    });
    return { device: readDevice(db, id, session.id) };
  }, eraseSubscription);
}

// refreshDevice updates the subscription of an endpoint the server holds,
// with no recent sign-in: its keys and label, and the browser session and
// passkey now holding it, which moves it to a new sign-in on the same
// browser. Any other endpoint is not found, and the web UI then stops the
// device's notifications. A refresh that changes nothing records nothing.
export function refreshDevice(
  store: Store,
  identity: Identity,
  input: PushSubscriptionInput,
): PushDeviceResult {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    checkCredential(db, identity, now);
    const session = thisBrowser(identity);
    const subscription = checkedSubscription(input);
    const held = heldRow(db, subscription.endpoint);
    if (held === undefined) {
      throw notFound("endpoint");
    }
    return updateHeld(store, identity, now, held, subscription, session);
  }, eraseSubscription);
}

// removeDevice removes any device's subscription, this browser's included,
// which the authorization policy keeps to a recent sign-in, as revoking an API
// key is. This browser turns its own off with no recent sign-in through
// turnOffDevice.
export function removeDevice(store: Store, identity: Identity, id: number): void {
  const { db } = store;
  db.transaction(() => {
    const now = store.clock();
    authorizeCall(db, identity, { group: "general", name: "removeDevice" }, now);
    authorizeScope(db, identity, "notifications:write", now);
    const row = db.one<{ label: string }>("SELECT label FROM push_subscriptions WHERE id = ?", id);
    if (row === undefined) {
      throw notFound("id");
    }
    db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(id);
    recordAudit(store, now, actorOf(identity), "removePushDevice", {
      device: { id, name: row.label },
    });
  }, eraseSubscription);
}

// turnOffDevice removes the subscription this browser session holds, of
// which it holds at most one, with no recent sign-in, since it is turning
// this device off. A browser holding none is not found.
export function turnOffDevice(store: Store, identity: Identity): void {
  const { db } = store;
  db.transaction(() => {
    const now = store.clock();
    checkCredential(db, identity, now);
    const session = thisBrowser(identity);
    const row = db.one<{ id: number; label: string }>(
      "DELETE FROM push_subscriptions WHERE session_id = ? RETURNING id, label",
      session.id,
    );
    if (row === undefined) {
      throw notFound();
    }
    recordAudit(store, now, actorOf(identity), "removePushDevice", {
      device: { id: row.id, name: row.label },
    });
  }, eraseSubscription);
}

// A subscription as the sender encrypts to it.
export interface PushTarget {
  id: number;
  endpoint: string;
  p256dh: Uint8Array;
  auth: Uint8Array;
}

// pushTargets reads the devices a push goes to: every one, or only those
// whose worker can close.
function pushTargets(db: Database, closing: boolean): PushTarget[] {
  return db.all<PushTarget>(
    `SELECT id, endpoint, p256dh, auth FROM push_subscriptions
     ${closing ? "WHERE can_close = 1" : ""} ORDER BY id`,
  );
}

// A notification the check decided on: the thread, the message and the wake
// count the thread's mark now names, the operator's actor, whose mark it is,
// what it says, and every device to send it to.
export interface Notification {
  threadId: number;
  seq: number;
  wake: number;
  operator: number;
  payload: PushPayload;
  targets: PushTarget[];
}

// A close for a notified mark that left: the thread, the message and wake
// count of the notification it closes, the operator's actor, what it says,
// and every device whose worker can close.
export interface Close {
  threadId: number;
  seq: number;
  wake: number;
  operator: number;
  payload: PushClose;
  targets: PushTarget[];
}

// reasonOf says why a thread needs the operator, from its open asks.
function reasonOf(thread: ThreadSummary): PushReason {
  const asks = thread.open_asks;
  if (asks.blocking) {
    return "blocking";
  }
  if (asks.priority === "urgent") {
    return "urgent";
  }
  return asks.count > 0 ? "open" : "message";
}

// checkNotification decides, in one transaction, right after an agent's
// message in a thread committed, what it does to the thread's notifications
// (checkThread).
export function checkNotification(store: Store, threadId: number): Notification | undefined {
  return store.db.transaction(() => checkThread(store, threadId));
}

// checkThread decides what the thread, at its latest message, does to its
// notifications, while some device receives notifications, inside the
// caller's transaction: after an agent's message, or as a snooze still in
// effect ends at its wake time (snoozes.ts).
//
// - A notification the operator has read or archived past is spent: it
//   closes and the thread is judged afresh. A wake notifies of a message the
//   operator may already have read, and opening the thread then reads
//   nothing new, so no read clears that mark; without this its next agent
//   message would find it and stay silent.
// - A thread the operator has snoozed closes its notification, when it has
//   one, and never notifies: its snooze ends at its wake time or with the
//   next message, which check it again.
// - A latest message that settles its thread closes the thread's
//   notification, when it has one, and never notifies, whatever the views'
//   filters.
// - A thread that notified since the operator last read or archived it
//   closes its notification when no notifying view's list keeps it any
//   more, so its next agent message a view keeps notifies again.
// - Any other notifies when some notifying view's list keeps it: it sets the
//   thread's mark to its latest message, carrying the thread's wake count,
//   and answers what to send where.
//
// A close clears the mark and goes to the store's afterNotifiedCleared once
// the transaction commits, as every clearing of the mark does (notified.ts).
// With no device it sends nothing and marks no thread, so a device turned on
// later is not denied a thread already marked; if a thread still carries an
// earlier mark when the last device was removed, settling or leaving every
// notifying view clears that mark directly so a device turned on later is
// notified again.
export function checkThread(store: Store, threadId: number): Notification | undefined {
  const { db } = store;
  const now = store.clock();
  const { count } = db.mustOne<{ count: number }>(
    "SELECT count(*) AS count FROM push_subscriptions",
  );
  const operator = findOperator(db)?.actorId;
  if (operator === undefined) {
    return undefined;
  }
  const marked = db.one<{
    notified_seq: number | null;
    spent: number;
    wakes: number;
    snoozed: number;
    last_seq: number;
    settles: number;
  }>(
    `SELECT mark.notified_seq,
       COALESCE(mark.notified_seq <= max(mark.read_seq, mark.archived_seq), 0) AS spent,
       COALESCE(mark.wakes, 0) AS wakes,
       COALESCE(${snoozedBy("mark", "t")}, 0) AS snoozed, t.last_seq, latest.settles
     FROM threads t
     JOIN messages latest ON latest.thread_id = t.id AND latest.seq = t.last_seq
     LEFT JOIN thread_marks mark ON mark.actor_id = :operator AND mark.thread_id = t.id
     WHERE t.id = :thread`,
    { operator, thread: threadId, sees_snoozes: 1 },
  );
  if (marked === undefined) {
    return undefined;
  }
  const { wakes } = marked;
  let notified = marked.notified_seq;
  const close = () => {
    if (notified != null) {
      closeNotified(
        store,
        { operator, threadId, seq: notified, wake: wakes },
        { notify: count > 0 },
      );
    }
    return undefined;
  };
  if (marked.spent === 1) {
    close();
    notified = null;
  }
  if (count === 0 && notified == null) {
    return undefined;
  }
  if (marked.snoozed === 1 || marked.settles === 1) {
    return close();
  }
  const views = db.all<{ view: string }>(
    "SELECT view FROM saved_views WHERE notifies = 1 ORDER BY id",
  );
  // A notifying view never has a refused filter on, which notifyView and
  // replaceSavedView keep so; one is skipped all the same.
  const kept = views
    .map((row) => readView(row.view))
    .some(
      (view) =>
        refusedFiltersOn(view).length === 0 && threadKept(store, threadId, operator, view, now),
    );
  if (notified != null) {
    return kept ? undefined : close();
  }
  if (!kept) {
    return undefined;
  }
  const seq = marked.last_seq;
  db.prepare(
    `INSERT INTO thread_marks (actor_id, thread_id, notified_seq) VALUES (?, ?, ?)
     ON CONFLICT (actor_id, thread_id) DO UPDATE SET notified_seq = excluded.notified_seq`,
  ).run(operator, threadId, seq);
  const thread = readThread(store, threadId, viewerAndCutoff(store, operator, now, true), now);
  return {
    threadId,
    seq,
    wake: wakes,
    operator,
    payload: {
      thread_id: thread.id,
      seq,
      wake: wakes,
      title: thread.title,
      why: reasonOf(thread),
      ...sessionThreadOf(store, thread.id), // Old format (agention#218): for older service workers.
    },
    targets: pushTargets(db, false),
  };
}

// closeOf reads what to send for a notified mark that left: its close, of
// the mark's message and wake count, to every device whose worker can close,
// or nothing when none can.
export function closeOf(store: Store, cleared: ClearedNotified): Close | undefined {
  const targets = pushTargets(store.db, true);
  if (targets.length === 0) {
    return undefined;
  }
  return {
    ...cleared,
    payload: { type: "close", thread_id: cleared.threadId, seq: cleared.seq, wake: cleared.wake },
    targets,
  };
}

// deviceAsFound says whether a device's subscription is as a send found it:
// not removed nor given other keys (an id's endpoint never changes), and,
// for a close, its worker still able to close.
function deviceAsFound(db: Database, target: PushTarget, closing: boolean): boolean {
  return (
    db.one(
      `SELECT 1 FROM push_subscriptions WHERE id = ? AND p256dh = ? AND auth = ?
       ${closing ? "AND can_close = 1" : ""}`,
      target.id,
      target.p256dh,
      target.auth,
    ) !== undefined
  );
}

// stillWanted says whether a send of a notification to a device is still
// wanted: the device is as the check found it, and the thread's mark still
// names the notification's pair, its wake count and message, not cleared by a
// read or archive nor moved on by a newer notification, a wake's at the same
// message included.
export function stillWanted(store: Store, notification: Notification, target: PushTarget): boolean {
  const { db } = store;
  return db.readTransaction(() => {
    const marked = db.one(
      `SELECT 1 FROM thread_marks
       WHERE actor_id = ? AND thread_id = ? AND wakes = ? AND notified_seq = ?`,
      notification.operator,
      notification.threadId,
      notification.wake,
      notification.seq,
    );
    return deviceAsFound(db, target, false) && marked !== undefined;
  });
}

// closeStillWanted says whether a send of a close to a device is still
// wanted: the device is as closeOf found it and can still close, and no
// newer notification of the thread moved the mark past the close's pair, by
// wake count and then message, since that notification replaces the one the
// close is for on the device. A mark naming no message is no notification, so
// a wake that raised the wake count and notified nothing leaves the close
// wanted.
export function closeStillWanted(store: Store, close: Close, target: PushTarget): boolean {
  const { db } = store;
  return db.readTransaction(() => {
    const newer = db.one(
      `SELECT 1 FROM thread_marks
       WHERE actor_id = ? AND thread_id = ? AND notified_seq IS NOT NULL
         AND (wakes, notified_seq) > (?, ?)`,
      close.operator,
      close.threadId,
      close.wake,
      close.seq,
    );
    return deviceAsFound(db, target, true) && newer === undefined;
  });
}

// markAccepted records that a push service accepted a send to a device.
export function markAccepted(store: Store, id: number): void {
  store.db.transaction(() => {
    store.db
      .prepare("UPDATE push_subscriptions SET accepted_at = ? WHERE id = ?")
      .run(store.clock(), id);
  });
}

// forgetDevice removes a subscription its push service says is gone.
export function forgetDevice(store: Store, id: number): void {
  store.db.transaction(() => {
    store.db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(id);
  }, eraseSubscription);
}

// clearNotified clears the thread's mark while it still names the
// notification's pair, so the thread's next agent message notifies again:
// for a notification no device accepted, or one the server stopped in the
// middle of before any did. It closes the notification all the same
// (closeNotified): no device shows this one, but a close of its message
// covers an older one of the thread whose own close this notification
// cancelled, which would otherwise stay.
export function clearNotified(store: Store, notification: Notification): void {
  store.db.transaction(() => {
    closeNotified(store, {
      operator: notification.operator,
      threadId: notification.threadId,
      seq: notification.seq,
      wake: notification.wake,
    });
  });
}
