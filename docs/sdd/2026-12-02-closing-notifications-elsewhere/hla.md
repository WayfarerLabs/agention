# Closing notifications elsewhere: High-Level Architecture

<!-- cspell:ignore deprioritizing -->

- Status: Accepted with the [FRD](frd.md), 2026-12-03.
- Date: 2026-12-02
- Builds on: the notifications design as shipped (`docs/architecture.md` "Notifications" and
  "Closing notifications", ADR 0008), and agention#243's closing on the device.

## Decisions at a glance

| Decision                   | Choice                                                                     |
| -------------------------- | -------------------------------------------------------------------------- |
| What closes a notification | A second kind of push, a close, naming the thread and the notified message |
| Who is sent a close        | Every device whose worker can close, once per notification                 |
| When                       | The operator's notified mark leaves, after the write commits               |
| Old workers                | Never sent a close: a device states its worker's ability on turn-on        |
| A newer notification       | Never closed by an older close, on the server or the device                |
| Pushes out of order        | The worker keeps closes and shown messages, and never shows one they cover |
| On the wire                | The same headers and padded size as a notification; no `Topic`             |
| The last notification      | Closed like any other; the browser shows its own fallback (FRD Q1)         |
| Agents and the general API | No new route; an API key's read or archive closes, as a recorded crossing  |

## Server

### The mark carries the promise

The notified mark (`thread_marks.notified_seq`) already says a thread notified, at which message,
and that the operator has not since read or archived it. A close is sent when the mark leaves, so
each notification gets at most one close (FRD C3) with no record of its own. Closes go to every
device whose worker can close, not only those that accepted the notification: the server cannot know
which notifications are still on screen anyway, since the operator may have swiped one away or the
page's own clearing may have closed it, so a close where nothing shows is a cost the design already
accepts (FRD Q1).

### Where the mark leaves

1. **Read or archived.** `raiseReadMark` (`apps/server/src/store/threads.ts`) and `archiveFound`
   (`apps/server/src/store/marks.ts`) clear the mark inside their callers' transactions: marking
   read, archiving, the bulk operations, thread actions, and the operator's own message. Their
   statements clear it through one function, which hands the thread and its sequence to a list the
   database flushes only after its transaction commits, so a rolled-back bulk action sends nothing.
   One place drains that list to the sender. API keys reach the same writes, which is the crossing
   FRD E3 records.
2. **Fallen out.** An agent's later message reaches the notification check, which today returns
   early while the mark is set. It now runs the check's existing `threadKept` loop for a marked
   thread too, and when no notifying view keeps it, clears the mark and returns a close. By FRD Q2,
   a later matching message then notifies again.
3. **Settled.** By FRD Q3's ruling, the check treats a settling message as closing its thread
   everywhere, never as notifying, whatever the views' filters.

`clearNotified`, the sender's own clearing when no device accepted a notification, closes it too: no
device shows that notification, but it may have cancelled the close of an older one of the thread,
which its own close then covers. On shutdown the sender now clears only a notification no device has
accepted yet, so a mark whose notification reached a device stays until a read or archive closes it.

### The close

A close's payload names the thread and the notified message's sequence, never a title or text, and
is padded to the one size every push has. It carries the same headers as a notification: Urgency
`high` and the same TTL, with no `Topic`. Identical headers keep what the push service sees in clear
unchanged (ADR 0008's rule and review check A21; FRD E2). FCM documents deprioritizing high-priority
app messages that show nothing; whether it does so for Web Push is unverified. If it does, it is
Chrome on Android whose pushes arrive late, notifications as well as closes, so the device check
times both.

A close for sequence `s` is still wanted, before each try, while the mark is clear or names a
sequence at or below `s`; a newer notification of the thread cancels it (FRD C4). Tries, outcomes,
the retry schedule, and removing a gone device are the sender's, as for a notification.

### Devices that can close

A device's record gains whether its worker can close. The page states it on turning a device on and
on every refresh (both take one input, `pushSubscriptionInput`), by asking the active service
worker. A worker from before this effort has no message listener and never answers, so the page
waits a short while and states that it cannot. A device that never loads the web UI again keeps its
old worker and is never sent a close (FRD E1). The routes are the web UI's own, so neither agents
nor the general API see a change.

## The service worker

A notification's data gains its message's sequence. On a close, the worker finds its notifications
with the thread's tag whose sequence is at or below the close's, and closes them, within the push
event's `waitUntil`. By FRD Q1's ruling, it shows nothing more, even where none remains: the
browser's allowance covers a push that leaves nothing showing.

Push services do not keep order, so a device coming back online can receive a close before the
notification it closes, which would then show and stay, since its mark has left and no second close
follows (FRD C1). An older notification can likewise arrive after a newer one, replace it under the
thread's tag, and be closed by its own close, leaving nothing where the newer one should show (FRD
C4). The worker therefore keeps what it has closed and what it has shown: for each thread, the
highest sequence a close named and the highest it showed, each with when that highest one arrived,
in the worker's own IndexedDB store, which outlives the worker between pushes and across a browser
restart. It handles one push at a time.

- **On a close**, the worker first records the close and waits for the write to commit, then closes
  what it covers.
- **On a notification**, the worker shows nothing if a recorded close covers its sequence, or it
  showed one of the thread as new or newer; by the same ruling, the browser's allowance covers it. A
  newer notification of the thread shows as any does (FRD C4), and is recorded as shown.
- **Pushes handled at once.** A notification read the record before a close wrote it may show after
  the close looked for it, so once the browser has shown one the worker reads the record again and
  closes it if a close now covers it. A close writes before it looks, so either the close finds the
  notification or the notification finds the close.
- **Forgetting.** A notification never reaches a device later than its push lifetime (the TTL both
  pushes carry), so a record older than that covers nothing that can still arrive, and the worker
  removes such records as it handles any push. The same lifetime bounds a server restored from a
  backup, whose thread ids and messages roll back: a record can hide a new notification of a reused
  thread id for at most a day. A device whose site data is cleared loses the record, as it loses its
  subscription with it.

The record holds thread ids and sequences, no title or text, on the operator's own device, where the
notifications themselves already are.

A notification from a worker that predates sequences carries none; a close treats it as older. One
shown by a worker from before thread numbers is tagged by session and number
(`apps/web/src/old-format/session-thread.ts`), which a close naming the thread cannot match; such a
notification stays until tapped or dismissed, as today, until that format is retired (agention#218).

## The web UI

The page's own clearing (agention#243) stays as it is: it closes this device's notifications while
the web UI is open, and a visible Agention tab is what exempts a device from showing anything on a
close. Turning on and refreshing a device state the worker's answer.

## Security model additions

A close tells the operator's own devices that a thread stopped needing them, through the push
services already in use, encrypted, padded, and with the headers of any push, so nothing in a push's
headers, size, or content tells a close from a notification; only which devices receive it differs,
since a close goes only to those that can close. An API key that reads or archives now also closes
the operator's notifications: a new crossing, recorded in a new ADR beside ADR 0008 and in review
check A18 with a test.

## Testing

- Store: each way the mark leaves (read, archive, bulk operations, thread actions, the operator's
  message, an API key's write, an agent's message leaving the thread unkept, and Q3's settling)
  names a close after commit; a rolled-back bulk action names none; `clearNotified` names one.
- Sender: a close's payload and headers match a notification's shape and size; a newer notification
  cancels an older close; shutdown keeps a mark some device accepted.
- Worker: reading a close, closing by tag at or below its sequence, an older notification without a
  sequence, and the ruled Q1 behavior, with a stubbed registration; a close arriving before the
  notification it covers, which then shows nothing, and before a newer one, which shows; the record
  kept across a new worker instance; a notification and its close handled at once, in both orders of
  their steps; an older notification after a newer one, with and without its close, leaving the
  newer; records past the push lifetime removed; and the page's question timing out against a worker
  that never answers.
- Browser: with notifications stubbed as today, a close push closes the thread's notification and
  leaves a newer one.
- On the operator's devices: the FRD's definition of done, since no emulation shows a real
  platform's allowance or rendering.

## Decision record

- **A close push, not a data-only push.** Browsers require a push to leave something visible, so a
  close is designed around that rule (prior art, "Chromium").
- **The mark, not a record per device.** The server cannot know what is still on screen, so a record
  of where a notification was accepted buys little, and a record written on accept races a read made
  while the request is in flight. The mark already promises one close per notification.
- **No second close for a late accept.** A device that accepts a notification after its mark left is
  sent nothing more: the close sent when the mark left reaches it too, and the worker's record of
  closes handles either arrival order, so a second close would only add an empty push (FRD ruling
  5).
- **No `Topic`.** A shared topic would let a device offline for both a notification and its close
  receive only the close, but it is a value in clear that links a thread's pushes, which ADR 0008
  rules out. The worker's record of closes handles the same case on the device instead, where
  nothing is in clear.
- **The record on the device, not on the server.** Only the device knows the order its pushes
  arrived in. The server could hold back a close until the notification's delivery is confirmed, but
  push services confirm acceptance, not delivery.
- **Same headers as a notification.** Urgency `normal` would cost a close less with FCM but would
  tell the push service which pushes are closes, and so when the operator reads.
