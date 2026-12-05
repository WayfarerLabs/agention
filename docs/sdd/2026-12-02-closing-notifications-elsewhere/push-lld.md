# Closing notifications elsewhere: Push Low-Level Design

<!-- cspell:ignore aes128gcm renotify p256dh -->

- Status: Following the HLA and the FRD as accepted, with Q1, Q2, and Q3 ruled (FRD rulings 1 to 4).
- Date: 2026-12-03
- Requirements: [FRD](frd.md); architecture: [HLA](hla.md); research:
  [prior art](prior-art-research.md); plan item: "`push-lld.md`" under P0 in [the plan](plan.md)
- Base: `main` at 876f7830. Every `file:line` below is at 876f7830.

This design fills in P1 of the plan: the migration, the clearing statements and the list they fill
until commit, the check's new outcomes, the close and what "still wanted" reads for it, the sender's
shutdown, the device input's new field and the page's question, and the service worker's branch and
its record of closes.

## Where the code goes

| Where                                                 | Holds                                                                         |
| ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| `apps/server/src/database/migrations.ts`              | the device's `can_close`, one migration after the last                        |
| `apps/server/src/database/database.ts`                | `afterCommit`, work a transaction hands on once it commits                    |
| `apps/server/src/store/store.ts`                      | the `afterNotifiedCleared` hook, as `afterAgentMessage` is one                |
| `apps/server/src/store/notified.ts` (new)             | the one clearing of the mark, handing it to the hook after commit             |
| `apps/server/src/store/threads.ts`, `marks.ts`        | `raiseReadMark` and `archiveFound` clearing the mark through it               |
| `apps/server/src/store/thread-actions.ts`             | the store reaching `raiseReadMark`, `archiveFound`, and `declineAsks`         |
| `apps/server/src/store/notifications.ts`              | the check's close, `closeOf`, the close's "still wanted", the device's field  |
| `apps/server/src/push/sender.ts`                      | sending closes, and shutdown keeping an accepted mark                         |
| `apps/server/src/cli.ts`                              | `agention serve` giving the hook to the sender, and stopping it last          |
| `packages/api/src/notifications.ts`                   | the device input's `can_close`, the notification's `seq`, the close's payload |
| `packages/api/src/push-lifetime.ts` (new, own export) | the push lifetime, which the sender's `TTL` and the worker's record share     |
| `apps/web/src/service-worker/push-data.ts`            | reading a close, the notification's `seq`, and the page's question            |
| `apps/web/src/service-worker/closes.ts` (new)         | the worker's branch: what a close and a notification do, over its record      |
| `apps/web/src/service-worker/push-record.ts` (new)    | the closes and shown messages in the worker's IndexedDB store                 |
| `apps/web/src/service-worker/service-worker.ts`       | the push handler's branch and the question's listener                         |
| `apps/web/src/push/subscription.ts`                   | asking the active worker, and stating its answer on turning on and refreshing |

## The migration

Appended after the last migration (`apps/server/src/database/migrations.ts:987-1004`, the 18th), and
its hash joins `frozen` in `migrations.test.ts:11-49` in the same change. A device registered before
it cannot close until its next refresh states otherwise.

```sql
-- Whether the device's service worker closes a notification on a close
-- push, which the web UI states on turning the device on and on every
-- refresh by asking its active worker. A worker from before closing never
-- answers and would show a close as a generic notification, so a device is
-- sent closes only while this is 1.
ALTER TABLE push_subscriptions ADD COLUMN can_close INTEGER NOT NULL DEFAULT 0
  CHECK (can_close IN (0, 1));
```

## After commit

`Database.transaction` (`apps/server/src/database/database.ts:90-109`, through `#commit` at
`:111-129`) gains `afterCommit(task: () => void)`: called only inside a transaction (outside one it
throws, since nothing would ever run the task), it queues the task; `#commit` runs the queue in
order after `COMMIT` (`:121`) and empties it on `ROLLBACK` (`:124-126`), so a rolled-back bulk
action hands nothing on. Each task runs in its own `try`: one that throws is logged through the log
`Database.open` takes, and the tasks after it still run, since the transaction has committed and its
caller must not see it fail. The one task this design queues calls the store's hook, which the
sender wraps.

The store's hook sits beside `afterAgentMessage` (`apps/server/src/store/store.ts:28-33`, `:57`,
`:78`):

```ts
// The operator's notified mark on a thread, once a committed write cleared
// it: the operator's actor, the thread, and the message that notified.
export interface ClearedNotified {
  operator: number;
  threadId: number;
  seq: number;
}
readonly afterNotifiedCleared: (cleared: ClearedNotified) => void;
```

`agention serve` sets it to the sender's `afterNotifiedCleared` beside `afterAgentMessage`
(`apps/server/src/cli.ts:376-380`); elsewhere it does nothing, so the command line's own stores, and
the store's tests that do not ask for it, send nothing. The fixture takes it as an option
(`apps/server/src/store/test-fixture.ts:123-145`).

## The clearing statements

`store/notified.ts` holds the one clearing of the mark, which every path that clears it calls, the
check's and the sender's included, inside the caller's transaction:

```ts
// closeNotified clears a thread's notified mark while it still names the
// message given, and, when it did, hands it on once the transaction commits.
export function closeNotified(store: Store, cleared: ClearedNotified): void;
// clearsNotified clears the mark of the message that notified an actor of a
// thread when raising its read or archive mark to through reaches it, and
// closes it (closeNotified).
export function clearsNotified(store, actor, threadId, mark: "read_seq" | "archived_seq", through);
```

```sql
-- clearsNotified
SELECT notified_seq FROM thread_marks
WHERE actor_id = :actor AND thread_id = :thread AND notified_seq <= max(<mark>, :through);
-- closeNotified, which queues the close only when it changed a row
UPDATE thread_marks SET notified_seq = NULL
WHERE actor_id = :operator AND thread_id = :thread AND notified_seq = :seq;
```

The rule "this raise clears the mark" is written once, in `clearsNotified`: `raiseReadMark`
(`apps/server/src/store/threads.ts:187-194`) and `archiveFound`
(`apps/server/src/store/marks.ts:145-171`) call it and drop the `IIF` that cleared `notified_seq` in
their inserts. SQLite's `RETURNING` gives the new values only, so the sequence is read before it is
cleared. Only the operator's mark holds a `notified_seq`, so an agent's raise reads nothing.

Both functions take the store in place of the database so they can queue, and so do the functions
between them and their callers, each of which already holds the store:

- `raiseReadMark(store, ...)`, called from `appendMessage` (`threads.ts:279-379`, the call at
  `:376`), `readThrough` (`marks.ts:46-56`), and the thread actions' `actOn` and `archiveAndRead`
  (`apps/server/src/store/thread-actions.ts:53-66`, `:95`).
- `archiveFound(store, ...)`, called from `archiveThrough` (`marks.ts:127-136`) and `archiveAndRead`
  (`thread-actions.ts:59`).
- `appendMessage(store, ...)` from `addThread` (`threads.ts:708`), `writeMessage` (`:932`), and
  `declineAsks` (`:977-1010`, the call at `:997`), which takes the store too; `readThrough` and
  `archiveThrough` take it from `markRead`, `bulkRead`, `archiveThread`, and `bulkArchive`
  (`marks.ts:59-256`); the thread actions' `Acting` (`thread-actions.ts:40-51`) carries the store
  beside its database.

That covers each way the HLA names: marking read and archiving one thread or many, the thread
actions, the operator's own message (whose `appendMessage` raises the operator's read mark), and an
API key reaching any of them, which is the crossing FRD E3 records. Since `scopeGrants` in
`packages/api/src/scopes.ts` is where each scope's grant is written once (review check A18), the
`threads:write` grant says reading, archiving, or writing in a thread closes its notifications, as
the `saved-views:write` grant says what it does to notifying, and the API document is generated
again from it.

## The check's new outcomes

`checkNotification` (`apps/server/src/store/notifications.ts:431-487`) keeps its transaction and its
first reads (`:437-447`). It then reads whether the message settles its thread
(`SELECT settles FROM messages WHERE thread_id = ? AND seq = ?`) and goes on in this order:

1. **A settling message** (FRD Q3): with the mark set, it clears the mark and closes; either way it
   returns no notification, whatever the views' filters.
2. **The mark set** (`:448-450` returned at once): it runs the views' loop (`:451-462`), and when no
   notifying view keeps the thread, clears the mark and closes. When one keeps it, nothing changes.
3. **The mark clear**: as today, a notification when a view keeps it (`:463-486`).

Clearing and closing are `closeNotified`, the same path as the clearing statements', so the check's
answer stays `Notification | undefined` and one place hands every close to the sender. By FRD Q2,
the next agent message that a view keeps then finds the mark clear and notifies again.

The early return while no device is on (`:442-444`) stays: with no device there is nothing to close
on.

## The close

### Its payload and size

`packages/api/src/notifications.ts` beside `pushPayload` (`:101-107`):

```ts
// A close as the server encrypts it to a device whose worker can close: the
// thread, and the message whose notification it closes, never a title or
// text. The worker closes the thread's notifications of that message or
// older, and keeps the close so a late notification it covers never shows.
export const pushClose = z.object({
  type: z.literal("close"),
  thread_id: threadId,
  seq: sequence.min(1),
});
```

A notification's payload gains `seq: sequence.min(1)`, the message that notified, which the worker
keeps in the notification's data. A close is about 50 bytes and `encryptPush` pads every record to
1088 octets (`apps/server/src/push/encryption.ts:13-14`, `:57-66`), so a close's body is 1190 bytes,
as a notification's is: nothing more to pad.

### Its headers

The sender's `pushHeaders` (`apps/server/src/push/sender.ts:38-43`) serve both, unchanged in value:
`Urgency: high`, no `Topic`, and `TTL` from `pushLifetime` in `packages/api/src/push-lifetime.ts`, a
module with no imports and an export of its own, as `name-pattern.ts` has, so the worker reads the
same lifetime without the schemas. HLA "The close" gives why the headers are a notification's.

### What it is sent to

```ts
// A close the server sends for a notified mark that left: the thread, the
// message whose notification it closes, the operator, what it says, and
// every device whose worker can close.
export interface Close {
  threadId;
  seq;
  operator;
  payload: PushClose;
  targets: PushTarget[];
}
// closeOf reads the devices a close goes to, and answers nothing with none.
export function closeOf(store: Store, cleared: ClearedNotified): Close | undefined;
```

`closeOf` reads
`SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE can_close = 1 ORDER BY id`, one
statement, so it needs no transaction of its own.

### Still wanted

`stillWanted` (`notifications.ts:494-503`) stays the notification's. The close's, read before each
try with no wait before the request, as the notification's is (`sender.ts:209-233`):

```sql
SELECT 1 FROM push_subscriptions WHERE id = :id AND p256dh = :p256dh AND auth = :auth AND can_close = 1;
SELECT 1 FROM thread_marks
WHERE actor_id = :operator AND thread_id = :thread AND notified_seq > :seq;
```

It is wanted while the first finds the device as it was and still able to close, and the second
finds nothing: the mark is clear, or names the close's message or an older one. A newer notification
of the thread moves the mark past it and cancels the close (FRD C4), since that notification
replaces the older one by tag on the device.

## The sender

- `afterNotifiedCleared(cleared)`, the store's hook: `closeOf`, then `sendClose` in the background,
  each failure logged and never thrown, as `afterAgentMessage` does (`sender.ts:126-143`).
- `send(notification)` and `sendClose(close)` share `#sendTo` (`:164-203`) and `#try` (`:209-233`),
  which take the payload's bytes and the still-wanted read to make. The outcomes, the retry
  schedule, `markAccepted`, and removing a gone device are unchanged and apply to closes alike. A
  log line says which it was: `push to device 3 (fcm.googleapis.com) failed: 403`, or
  `close to device 3 ...`.
- **Shutdown.** `#pending` (`:84`) becomes a map from each notification to whether a device has
  accepted it yet, set as one accepts. The shutdown listener (`:97-106`) clears only the marks of
  those none has accepted, so a mark whose notification reached a device stays until a read or
  archive closes it. Closes in flight end with the signal and leave nothing to clear; a close the
  server stopped in the middle of is not sent again, as a crash's notification is not.
  `agention serve` (`cli.ts:445-456`) ends the long polls with a signal of their own, waits for the
  listener to close within its grace, and only then aborts the sender, so the closes of marks the
  last requests clear start rather than being dropped before they are queued.
- `clearNotified` (`notifications.ts:521-528`), for a notification no device accepted, clears the
  mark through `closeNotified` in a transaction of its own, so it closes it too. No device shows
  that notification, but it may have cancelled the close of an older one of the thread (still wanted
  reads the mark past it), and its own close covers that older one, which would otherwise stay.

## The device's field and the page's question

`pushSubscriptionInput` (`packages/api/src/notifications.ts:55-63`) gains
`can_close: z.boolean().default(false)`. A page from before this effort, still open after the
upgrade, sends none and states that it cannot close, which is true of its worker, since a new worker
waits until every window closes.

`Subscription` and `checkedSubscription` (`notifications.ts:169-192`) carry it; `turnOnDevice`'s
insert (`:304-317`) writes it; `HeldRow` and `updateHeld` (`:207-268`) read it, count a change in it
as a change (`:243-249`), and write it, so a device that gained a closing worker is updated by its
next refresh, which records `refreshPushDevice` as any change does.

The page asks the active worker in `apps/web/src/push/subscription.ts`:

```ts
// How long the page waits for the active service worker to say it closes
// notifications: a worker from before closing has no listener and never
// answers, so it cannot.
export const promptAnswerWait = 3_000;
export const refreshAnswerWait = 10_000;
async function workerCanClose(
  registration: ServiceWorkerRegistration | undefined,
  wait: number,
): Promise<boolean>;
```

It posts `{ type: "can-close" }` to `registration.active` with a `MessageChannel`'s second port, and
answers true when a message of that type comes back on the first within the wait. The operator's
taps, turning on and Off's refresh, wait 3 seconds (`promptAnswerWait`): turning on asks a worker it
has just waited to become active, and turning off ends the device anyway. The background refresh
waits 10, since the browser may first have to start a worker gone idle, which on a slow phone takes
seconds, and a shorter wait would state a closing worker as one that cannot, and back again,
recording each flip. `subscriptionInput` (`:91-98`) takes the answer. Turning on asks the
registration it activated (`:140`); refreshing (`:282-304`) and Off's refresh (`:228-242`) ask the
registration they read the subscription from, which `heldSubscription` (`:102-108`) now returns with
it. The active worker is the one pushes reach, so a new worker still waiting behind an open window
is never stated before it serves.

## The worker

### Its branch

The push handler (`apps/web/src/service-worker/service-worker.ts:12-14`) reads the data once:
`closeOf` (new, in `push-data.ts`) takes `{ type: "close", thread_id, seq }`, checked by hand; then
`payloadOf` (`push-data.ts:91-104`) as today, now reading `seq` too when it is a whole number from
1; anything else shows the generic notification (`service-worker.ts:18-21`). A close shows nothing,
even where none remains (FRD Q1).

`show` (`:16-36`) keeps `seq` in the notification's data beside `thread_id` and `shown_at`, so the
data is `{ thread_id, seq, shown_at }`. The page's own clearing reads only `thread_id` and
`shown_at` (`apps/web/src/push/clearing.ts:34-45`) and is unchanged.

A message listener answers the page's question with the question itself, `{ type: "can-close" }`, on
the port it came with, and ignores every other message.

The push handler runs each push's steps once those of every push before it have finished (`inOrder`
in `closes.ts`), so two pushes of a thread handled by one worker never interleave.

### Its record

`push-record.ts` opens the IndexedDB database `agention-service-worker`, version 1, with two object
stores keyed by `thread_id`, each holding `{ thread_id, seq, at }`: `closes`, the highest sequence a
close of the thread named, and `shown`, the highest sequence of the thread the worker showed, each
with when that highest one arrived, by the device's clock. It is opened once per worker instance and
kept; a failure to open or use it fails only the step that needed it.

```ts
export type Kept = "closed" | "shown";
export interface PushRecord {
  // Records a message of a thread, resolving once its transaction has committed.
  keep(kind: Kept, threadId: number, seq: number, at: number): Promise<void>;
  // The highest message of the thread kept of a kind, if any.
  highest(kind: Kept, threadId: number): Promise<number | undefined>;
  // Removes everything kept before the time given, of both kinds.
  forget(before: number): Promise<void>;
}
```

`keep` reads and writes in one `readwrite` transaction, and resolves on the transaction's
`complete`. It writes the row only when the new sequence is at or above the kept one, so `at` is
always the arrival of the highest, which forgetting goes by; a lower close, as a server restored
from a backup sends, renews nothing, so a stale high row is forgotten a lifetime after it arrived.

Push services reorder pushes, so an older notification can arrive after a newer one of its thread,
replace it under the thread's tag, and then be closed by its own close, leaving nothing where the
newer one should show. Keeping the highest message shown, and showing nothing at or below it, keeps
the newer one.

### The order of its steps

`closes.ts` holds the steps over a `PushRecord` and the registration's `getNotifications` and
`showNotification`, so the tests run them against an in-memory record and a stubbed registration.

- **Every push** first forgets records that arrived more than `pushLifetime` seconds ago: a
  notification never reaches a device later than its push lifetime, so they cover nothing that can
  still arrive. The same lifetime bounds a server restored from a backup, whose thread ids and
  messages roll back: a kept record can hide a new notification of a reused thread id for at most a
  day.
- **A close**: `keep` of `closed`, awaited, then `getNotifications({ tag: "#<thread>" })`, closing
  each whose data's `seq` is at or below the close's, or which has none (shown by a worker before
  sequences, so older).
- **A notification of a thread by its number**: `highest` of both kinds; when either kept sequence
  is at or above the notification's, or the notification has none and either kind is kept, it shows
  nothing. One naming none comes from a server before closing, so it is older than any that names
  one; shown, it would replace the newer under the thread's tag and be left to its own close.
  Otherwise it shows, keeps its sequence as `shown`, then reads the kept close again and, when one
  now covers it, closes the thread's notifications that close covers. A close writes before it looks
  and a notification looks again after it shows, so whichever finishes second finds the other.
  `inOrder` already keeps one worker's pushes apart; the order and the second look stay for an old
  and a new worker instance handling pushes at once during an update.
- **A notification naming its thread by its session** (agention#218) has no thread id to look up and
  shows as today.
- A failed `keep` still closes what shows; a failed `highest` shows the notification, as without the
  record.

## Testing

Each level the HLA's "Testing" names, at the code above:

- **Store** (`store/notifications.test.ts`, "closing" and "devices"; `database/database.test.ts`):
  each way the mark leaves hands one `ClearedNotified` to the hook after commit: marking read,
  archiving, bulk read and archive, each thread action, the operator's message, an API key's read,
  an agent's message leaving the thread unkept, a settling message, and `clearNotified`; a bulk
  action that fails hands none; a marked thread a view still keeps hands none and does not notify;
  after falling out, the next matching message notifies again. A refresh changing `can_close`
  updates the row, makes the device a close's target, and records once; a close is no longer wanted
  once its device cannot close. `Database.afterCommit`: runs after commit, in order, every task
  though one throws, never after a rollback, and refuses outside a transaction.
- **Migration**: the frozen hash; an older database keeps its devices with `can_close` 0.
- **Sender** (`push/sender.test.ts`): a close's payload decrypts to `{ type, thread_id, seq }`, with
  the notification's headers and body size; it goes only to devices that can close; a newer
  notification cancels it, and that notification failing everywhere sends its own close; shutdown
  keeps a mark some device accepted and clears one none did.
- **Worker** (`service-worker/closes.test.ts`, `push-data.test.ts`): reading a close; closing by tag
  at or below its sequence, an older notification without one included; the ruled Q1 behavior
  (nothing shown on a close); a close before the notification it covers, which then shows nothing,
  and before a newer one, which shows; the record kept across a new worker instance; a notification
  and its close handled at once, in both orders of their steps, the close's write held until the
  notification has run pinning write-before-look; an older notification after a newer one, alone and
  with its close, leaving the newer; records past the push lifetime forgotten; pushes run in order.
- **Page** (`push/subscription.test.ts`): the question answered, and timing out against a worker
  that never answers, each stated in the request.
- **Browser** (`e2e/notifications.spec.ts`): turning on states `can_close` true from the real
  worker; with the worker's notifications stubbed as today, a close push closes the thread's
  notification and leaves a newer one, a close delivered first leaves its notification closed once
  it arrives, and a lower close after a higher one never shows a notification between them, which
  the real record's highest kept close decides.
- **The operator's devices**: the FRD's definition of done.
