import { pushLifetime } from "@wayfarerlabs/agention-api/push-lifetime";
import { atOrBefore, type Closing, type Notified, notifiedPairOf, type Pair } from "./push-data.ts";

// What the service worker does with a push: a close closes the thread's
// notifications it covers, and a notification shows, unless a close the
// worker kept covers it or it already showed one of the thread as new or
// newer. Each push names where it stands in its thread's order by a pair, the
// thread's wake count, then the message (push-data.ts), so a snooze's end
// that notifies at a message whose notification was closed shows. Push
// services do not keep order, so a close can arrive before the notification
// it closes, and an older notification after a newer one, which would
// replace the newer under the thread's tag and leave it to the older one's
// close. The worker so keeps, for each thread, the highest pair a close named
// and the highest it showed, for the push lifetime, after which nothing
// either covers can still arrive. Forgetting by that lifetime is also
// what bounds a server restored from a backup, whose thread ids and messages
// roll back: a kept record can hide a new notification of a thread id reused
// since for at most that long. A close shows nothing, even where no
// notification remains: the browser's allowance for pushes that leave
// nothing showing covers it, and past that the browser shows its own quiet
// notice. The steps run over a record and a registration given to them, so
// they are tested apart from the worker.

// What the worker keeps of a thread: the pairs its closes named, or the
// pairs it showed.
export type Kept = "closed" | "shown";

// The worker's record, by thread (push-record.ts).
export interface PushRecord {
  // keep records a pair of a thread, resolving once its write has committed.
  // A pair lower than the one kept changes nothing, its time included, and
  // an equal one refreshes the time, so what is kept is forgotten a lifetime
  // after its highest pair last arrived.
  keep(kind: Kept, threadId: number, pair: Pair, at: number): Promise<void>;
  // highest reads the highest pair of the thread kept of a kind.
  highest(kind: Kept, threadId: number): Promise<Pair | undefined>;
  // forget removes everything kept before the time given.
  forget(before: number): Promise<void>;
}

// A notification the worker shows, as the registration lists it.
export interface Shown {
  data: unknown;
  close(): void;
}

// What the steps reach of the worker: its record, its registration's
// notifications by tag and showing one, and the device's clock.
export interface WorkerParts {
  record: PushRecord;
  showing(tag: string): Promise<readonly Shown[]>;
  show(title: string, options: NotificationOptions): Promise<void>;
  now(): number;
}

// covers says whether a kept pair covers a notification of a pair: one at or
// before it, or one that names no message, which a server or a worker from
// before closing sent or showed, and is older.
const covers = (kept: Pair | undefined, pair: Pair | undefined): boolean =>
  kept !== undefined && (pair === undefined || atOrBefore(pair, kept));

// closeCovered closes the thread's notifications a close of a pair covers.
async function closeCovered(parts: WorkerParts, threadId: number, close: Pair): Promise<void> {
  for (const shown of await parts.showing(`#${threadId}`)) {
    if (covers(close, notifiedPairOf(shown.data))) {
      shown.close();
    }
  }
}

// forgetSpent forgets everything kept longer than the push lifetime. A record
// that fails keeps it for a later push.
async function forgetSpent(parts: WorkerParts): Promise<void> {
  try {
    await parts.record.forget(parts.now() - pushLifetime * 1000);
  } catch {
    // Kept, and forgotten by a later push.
  }
}

// highestOf reads what the worker kept of a thread, or nothing when the
// record fails, which shows a notification as without the record.
async function highestOf(
  parts: WorkerParts,
  kind: Kept,
  threadId: number,
): Promise<Pair | undefined> {
  try {
    return await parts.record.highest(kind, threadId);
  } catch {
    return undefined;
  }
}

// keepOf records a pair of a thread, a failure leaving it unkept.
async function keepOf(parts: WorkerParts, kind: Kept, threadId: number, pair: Pair) {
  try {
    await parts.record.keep(kind, threadId, pair, parts.now());
  } catch {
    // Unkept: only a later push it would cover shows.
  }
}

// onClose keeps a close, then closes what it covers. It writes before it
// looks, so a notification shown meanwhile either is found here or finds the
// close when it looks again (onNotification). inOrder keeps one worker's
// pushes apart, but during an update an old instance and a new one can each
// handle a push at once, so this order and the second look stay. A close that
// cannot be kept still closes what shows.
export async function onClose(parts: WorkerParts, closing: Closing): Promise<void> {
  await forgetSpent(parts);
  await keepOf(parts, "closed", closing.threadId, closing.pair);
  await closeCovered(parts, closing.threadId, closing.pair);
}

// onNotification shows a notification no kept close covers and no newer one
// shown before it, keeps that it showed it, then looks for a close again,
// since a close handled meanwhile, by another worker instance during an
// update, may have looked before it showed. A
// notification naming its thread by its session alone (agention#218) has no
// number to look up, and shows as ever.
export async function onNotification(
  parts: WorkerParts,
  notified: Notified,
  title: string,
  options: NotificationOptions,
): Promise<void> {
  await forgetSpent(parts);
  const { id } = notified.thread;
  if (id === undefined) {
    await parts.show(title, options);
    return;
  }
  const [closed, shown] = await Promise.all([
    highestOf(parts, "closed", id),
    highestOf(parts, "shown", id),
  ]);
  // A notification naming no message, from a server before closing, is older
  // than one that names any, so whatever the worker kept of its thread covers
  // it: shown, it would replace the newer one and be left to its own close.
  if (covers(closed, notified.pair) || covers(shown, notified.pair)) {
    return;
  }
  await parts.show(title, options);
  if (notified.pair !== undefined) {
    await keepOf(parts, "shown", id, notified.pair);
  }
  const after = await highestOf(parts, "closed", id);
  if (after !== undefined && covers(after, notified.pair)) {
    await closeCovered(parts, id, after);
  }
}

// inOrder runs each push's steps once the steps of every push before it have
// finished, whatever their outcome, so two pushes of a thread handled by one
// worker never interleave: an older notification arriving just after a newer
// one then finds the newer one kept.
export function inOrder(): (steps: () => Promise<void>) => Promise<void> {
  let last: Promise<unknown> = Promise.resolve();
  return (steps) => {
    const next = last.then(steps);
    last = next.catch(() => undefined);
    return next;
  };
}
