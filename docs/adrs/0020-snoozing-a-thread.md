# 20. Snoozing a thread

Date: 2026-12-15

## Status

Accepted. Amends [ADR 0008](0008-web-push-to-the-operator.md) "Only an agent's message notifies" and
its "Nothing runs on a timer": the wake pass, below, also notifies, and its notification can name
the operator's own message, the thread's latest. Amends
[ADR 0016](0016-closing-notifications-on-every-device.md), clause by clause: in "The notified mark
carries the promise", a notification is newer by its pair, the thread's wake count then its message,
and a close carries the pair of the notification it closes; "The mark leaves" also when the operator
snoozes the thread, and when the check finds the thread snoozed; "The worker keeps its closes, and
what it showed" identifies and keeps them by the pair, so it keeps wake counts beside thread numbers
and sequences. The page's clearing closes a snoozed thread's notification too, and never a wake's
for its snooze.

Makes the second exception, after [ADR 0015](0015-test-messages.md)'s delivery pass, to the review
checklist's rules that no timer or job changes a thread (A6) and that no notification is set off by
a timer (A21), and adds the wake count to A21's account of a payload and a close. Adds a third mark
to [ADR 0001](0001-agention-v1-architecture.md) "Read and archive marks, and optimistic
concurrency", one the other party sees, and the one mark refused as stale (A7). ADR 0001's "No
server action on deadlines" concerns an ask's answer-by time and its fallback and is untouched: a
wake time is the operator's instruction about their own attention, and the server still never acts
on an answer-by time or a fallback.

## Context

An open ask stays loud until it is answered: its thread leads the list, says Blocked on you, counts
in the sessions view, and stays in the starting Blocking asks view. The operator often decides to
answer one later, and the ask they chose to leave then crowds out the ones they have not looked at
yet. Archiving cannot help: it is refused while an ask is open to the operator, and an archived
thread comes back only when the other party writes.

The operator asked for a snooze and ruled on 2026-12-14: a snooze applies to a whole thread, through
the latest message the operator saw, and any new message ends it; at its wake time the thread comes
back exactly as it would have been, with a push notification when it still needs them; and the agent
sees the snooze and its wake time.

A device's service worker keeps, for each thread and for a day, the highest message a close named
and the highest it showed, and never shows a notification at or below either (ADR 0016). Snoozing
closes the thread's notification at the message it named; a wake notifies at the thread's latest
message, often the same one, so a worker identifying pushes by message alone would never show it.

## Decision

- **A mark beside read and archive.** The operator snoozes a thread from the web UI until a time, in
  the future and at most 365 days ahead, through the latest message they saw, which must be the
  thread's latest: a thread with a later message refuses the snooze as stale, with the missed
  messages, so a snooze never hides a message its operator has not seen. Snoozing again replaces the
  wake time and the watermark. It changes no read or archive mark, no message, and no ask.
- **Derived, not timed.** A thread is snoozed for the operator while the mark reaches its latest
  message, so any later message, the agent's or the operator's own, ends the snooze with no write of
  its own, and nothing in a read compares a time: the list and the push agree on the moment a thread
  wakes.
- **Out of the way while it holds.** A snoozed thread is left out of the thread list, as an archived
  one is, and so out of every count and saved view built on it, but for a Snoozed filter that lists
  snoozed threads alone and the Drafts filter's only; the sessions view's counts leave it and its
  asks out. Its asks keep their impact, priority, and answer-by, and stay answerable. A notifying
  view refuses the Snoozed filter, since a thread notifies only once its snooze has ended, when that
  filter no longer keeps it.
- **Snoozing closes, and a snoozed thread never notifies.** Snoozing clears the thread's notified
  mark, which closes its notification on every device that can close, and the notification check
  closes any mark, and sends nothing, for a thread the operator has snoozed. A page's clearing
  counts a snoozed thread as not needing the operator, so a device whose worker cannot close closes
  it while the web UI is open there; a wake's notification shows after any state that carried the
  snooze, so that clearing never closes it.
- **One pass ends due snoozes.** Every 15 seconds, and once as the server starts, the wake pass
  clears each snooze whose wake time has come, in a transaction of its own, and for one still in
  effect runs the check an agent's message at the thread's latest message would: when a notifying
  view keeps the thread, it notifies with the reason any notification of it gives, read or not, and
  otherwise sends nothing. A snooze a message already ended is cleared and checks nothing. A snooze
  due while the server was down ends within a minute of its start. Unsnoozing sends nothing. The
  pass stops before the sender as the server stops, so no wake commits a notification it would not
  send.
- **Pushes carry a wake count.** Each thread counts the operator's snoozes of it that ended at their
  wake time while still in effect, which the pass raises as it clears such a snooze, before its
  check. Every notification and close carries it, and the server, the sender, and the worker
  identify and order a thread's pushes by the pair, wake count then message, a push naming no wake
  count read as 0.
- **A read notification is spent.** A wake can notify of a message the operator had already read,
  and opening the thread then reads nothing new, so no read clears its notified mark. The check
  treats a notified mark at or below the operator's read or archive mark as spent: it closes it and
  judges the thread afresh, so the agent's next message notifies.
- **Agents see the wake time.** The operator's entry among a thread's participants carries
  `snoozed_until` while the snooze holds; nothing else of the operator's marks shows to the agent,
  the archive mark staying the operator's alone. The guidance shipped to agents says what it means.
- **The browser alone snoozes.** Snoozing and unsnoozing are under `snoozes:write`, a scope no API
  key may hold, and the authorization policy keeps them to a passkey's sign-in: a key's snooze could
  set off a notification at its wake time, which no key may. The audit log records both, each call,
  as it records archiving.
- **A new general API version.** Snoozing, the Snoozed filter, and the snoozed fields are version 12
  of the general API. A request stating an older version reads every thread as not snoozed, as
  before.

### Bounded exceptions

- **A timer that notifies, and the second that changes a thread.** The wake pass writes only the
  operator's own snooze, notified, and wake marks on a thread, only at a time the operator chose,
  and notifies only as the operator's notifying views would for an agent's message at that moment.
  It writes no message, no ask, no read or archive mark, and no session status, and the audit log
  records nothing of it, since it has no actor.
- **A notification naming the operator's own message.** When the operator wrote and then snoozed,
  the thread's latest message is theirs, and the wake names it; with no open ask, its reason is the
  one a new message gives.
- **A mark refused as stale.** Marks never conflict with a write, but for the snooze, whose
  watermark states what the operator saw.

## Consequences

- The operator sets an ask aside until a time and gets it back, with a reminder, without archiving
  or answering it, and the agent can plan around it.
- A snooze lasts up to one pass interval past its wake time.
- A wake that no device accepts, or that the server stops before sending, is not sent again; the
  thread is back in the list all the same.
- A device whose web UI has not loaded since this shipped keeps a worker that identifies pushes by
  message alone, so it may not show a wake's notification of a thread it closed or showed at the
  same message within the past day, until it next loads the web UI.
- Every read of threads reads the viewer's snoozes through the store's one query of them, bound by
  the version the request states.

## Alternatives considered

- **Snoozing one ask.** The thread's other asks would stay loud, and per-ask marks would sit beside
  the per-thread ones; the operator ruled for the thread.
- **Deriving the snooze from the clock.** Reading the wake time against now in every read would end
  a snooze to the second, but split it between the list and the push, the list showing a thread
  before its push is sent.
- **Ending a snooze by a write on each message.** Clearing the mark in every append adds a write for
  a rare case; reading the mark against the latest message, as the archive mark is read, needs none.
- **Carrying the watermark over later messages, as archiving does.** A snooze through an earlier
  message would end at once by derivation while looking accepted; refusing it as stale follows every
  other write.
- **A quiet return.** The operator chose a push, and re-running the check an agent's message runs
  returns it only when their own views say the thread needs them.
- **Naming a wake by a message past the latest, or a close that keeps nothing.** The first would
  leave a notified mark no read could reach; the second would still leave the record of what a
  device showed at the same message, and would let a close arriving before its notification lose its
  effect. A count compared before the message orders a wake after everything before it and keeps
  every other push's order.
- **Snoozing through API keys, or under `threads:write`.** A key's snooze would need an exception to
  the bound on what a key's `threads:write` may do to notifications, which is closing them; and
  under that scope only the policy would keep keys out, where a scope of its own, which no key may
  hold, keeps them out as every other operation kept to a passkey is kept.
