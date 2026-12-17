# 16. Closing the operator's notifications on every device

Date: 2026-12-03

## Status

Accepted. Amends [ADR 0008](0008-web-push-to-the-operator.md): a thread notifies once while it needs
the operator, and the server closes its notification on the operator's devices once it stops, which
an agent's message that leaves the thread kept by no notifying view does as well as a read or an
archive; a later message a view keeps then notifies again. Amends the notifications line of
[ADR 0009](0009-settled-threads.md)'s consequences: an agent's settling message closes its thread's
notification on every device and never notifies, whatever the views' filters.

Amended by [ADR 0020](0020-snoozing-a-thread.md) in "The notified mark carries the promise", "The
mark leaves", and "The worker keeps its closes, and what it showed", and by
[ADR 0022](0022-a-write-reads-only-as-far-as-its-writer-read.md) in "The mark leaves", each noted
where it stands.

## Context

The operator gets Agention's notifications on several devices, a phone and browsers on Windows. The
web UI closed a notification only on the device where it was open, so a thread the operator read on
the desktop, archived, or saw settled kept its notification on the phone until tapped or dismissed
there, and a pile of notifications that no longer needed anyone hid the one that did. A thread whose
blocking ask its agent withdrew kept its notification everywhere until read.

Browsers require every push to leave a notification showing, or spend an allowance: Chromium counts
the notifications its service worker shows once the push is handled, and with none spends from a
budget earned by the site's use, past which it shows its own quiet "This site has been updated in
the background"; Firefox allows 16 such pushes, refilled by visits. A worker from before closing
would show any push it cannot read as a generic, audible notification. Push services keep no order
between pushes.

## Decision

- **A close is a push of its own.** It names the thread and the message whose notification it
  closes, never a title or text, padded to the one size every push has, with a notification's
  headers: Urgency `high`, the same lifetime, and no `Topic`, so nothing in a push's headers, size,
  or content tells a close from a notification. Only which devices receive it differs, since a close
  goes only to the devices that can close.
- **The notified mark carries the promise.** A close is sent when the operator's notified mark on
  the thread leaves, after the write that cleared it commits, so each notification gets one close
  and a write that rolls back sends none. It goes to every device whose worker can close, since the
  server cannot know what still shows on each. A newer notification of the thread cancels an older
  close not yet sent; when no device accepts that newer one, the sender's clearing of its mark
  closes it too, and its close covers the older one. (Amended by ADR 0020: a notification is newer
  by its pair, the thread's wake count then its message, and a close carries the pair of the
  notification it closes.)
- **The mark leaves** when the operator reads or archives the thread through the message that
  notified, by any means, the operator's own message and an API key included; when an agent's
  message leaves the thread kept by no notifying view; and when an agent's message settles it. A
  later message a view keeps then notifies again, as after a read. (Amended by ADR 0020: it also
  leaves when the operator snoozes the thread, and when the check finds the thread snoozed. Amended
  by ADR 0022: the operator's own message reads the thread only as far as it says they read.)
- **A settling message never notifies.** It closes the thread's notification everywhere, whatever
  the filters of the views that notify, so a thread its agent reports done never alerts, and the
  operator still finds it unread in the list.
- **Only a worker that says it can close is sent one.** The web UI asks the device's active worker
  as it turns the device on and on every refresh, and states the answer; a worker from before
  closing never answers, so its device is never sent a close.
- **The worker keeps its closes, and what it showed.** Push services keep no order, so a close can
  arrive before its notification, and an older notification after a newer one, which would replace
  the newer under the thread's tag and leave it to the older one's close. The worker keeps, for each
  thread, the highest message a close named and the highest it showed, for the push lifetime, after
  which nothing either covers can still arrive, and never shows a notification at or below either.
  It handles one push at a time. It keeps only thread numbers and sequences, on the operator's own
  device. (Amended by ADR 0020: the worker identifies, compares, and keeps each push by its pair,
  the thread's wake count then its message, a push naming none read at 0, so it keeps wake counts
  too.) The same lifetime bounds a restore from a backup, which rolls thread ids and messages back:
  a kept record can hide a new notification of a reused thread id for at most a day.
- **The last notification closes like any other.** By the operator's ruling, a close that leaves
  nothing showing shows nothing more, and the browser's allowance, or past it the browser's own
  quiet notice, covers it.
- **An API key that reads or archives closes the operator's notifications.** It is a crossing beside
  ADR 0008's: a key holding `threads:write` already reads and archives as the operator, and now also
  closes those threads' notifications on the operator's devices. It adds no route, and no key or
  agent can send a push, list devices, or close a notification of a thread it cannot read or
  archive.

## Alternatives considered

- **A quiet replacement in place of the closed notification.** A silent "No longer needs you" never
  spends the browser's allowance but always stays until swiped; the operator chose closing.
- **A record of where each notification was accepted.** The server cannot know what still shows, and
  a record written on acceptance races a read made while the request is in flight; the mark already
  promises one close per notification.
- **A shared `Topic` for a thread's pushes.** It would let a device offline for both receive only
  the close, but it is a value in clear that links a thread's pushes, which ADR 0008 rules out. The
  worker's kept closes handle the same case on the device, where nothing is in clear.
- **Holding a close back on the server until its notification is delivered.** Push services confirm
  acceptance, not delivery; only the device knows the order its pushes arrived in.
- **Urgency `normal` for closes.** It would cost a close less with some push services, but would
  tell the push service which pushes are closes.
- **Staying quiet after a thread falls out of the notifying views until the operator reads it.** A
  new blocking ask would then arrive silently; the operator chose notifying again.

## Consequences

- Reading, archiving, or settling a thread anywhere closes its notification within seconds on each
  of the operator's devices that is online and whose worker closes, and when one next comes online
  otherwise.
- An agent that posts and withdraws asks repeatedly alerts each time a new one matches a notifying
  view.
- A close where nothing shows, because the operator dismissed the notification, its send failed, or
  the page's own clearing closed it, spends the browser's allowance like a close that leaves nothing
  showing, and past it Chrome and Edge show their own quiet notice, while Firefox ends the device's
  notifications, its allowance refilled by visiting Agention.
- A device that never loads the web UI again keeps its old worker and its notifications as before.
- Stopping the server keeps the mark of a notification some device accepted, so a later read closes
  it; a close the server stops in the middle of is not sent again.
- A notification an older worker showed of a thread named by its session and its number within it
  cannot be matched by a close, and stays until opened or dismissed.
