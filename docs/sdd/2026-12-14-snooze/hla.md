# Snooze: High-Level Architecture

- Status: Accepted with the FRD, which the operator accepted on 2026-12-15 (ruling 4).
- Date: 2026-12-14
- Requirements: [frd.md](frd.md); plan: [plan.md](plan.md)
- Ownership: the effort lead
- Line references are to `main` at 22e557ce.

## Shape

A snooze is a mark the operator keeps on a thread, beside their read and archive marks: through
which message, and until when. Like the archive mark, what it does is derived: a thread is snoozed
for the operator while the mark reaches its latest message, so any new message, the agent's or the
operator's own, ends it with no write of its own (R10.1, R10.2). Unsnoozing clears the mark (R10.3),
and a server pass clears it at the wake time and runs the notification check an agent's message
would (R10.4, R11). The default thread list leaves snoozed threads out, and everything built on the
list follows; the sessions view's counts, which read threads directly, leave them out too.

```mermaid
flowchart LR
  W[thread page: Snooze] -->|snoozeThread| M[(thread_marks: snooze_seq, snooze_until)]
  M -->|closeNotified| C[close on every device]
  S[threadsSeen: snoozed] --> L[list, counts, saved views, sessions view]
  P[wake pass, every 15 s] -->|due marks, each its own transaction| M
  P -->|still in effect: wakes + 1, check| N[notification at the next wake]
  N -->|PushSender, after commit| D[devices]
  G[participants: snoozed_until] --> A[agent]
```

## Decisions at a glance

| Decision                | Choice                                                                                      | Why                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| What is snoozed         | A whole thread, through a watermark, from its page                                          | Ruling 1; R1                                              |
| Stored state            | Two columns on the operator's `thread_marks` row, and a wake count                          | A mark beside read and archive (R2); the worker (below)   |
| Whether it is in effect | The mark reaches the thread's latest message; nothing reads the clock                       | Derived as archived is; no time-derived value in any read |
| The watermark           | `seen_through`, refused as `stale` with `missed` when the thread has a later message        | R3; every write's pattern                                 |
| Ending                  | A new message (derived), Unsnooze (clears), the wake pass (clears and checks)               | R10                                                       |
| The list                | Snoozed threads left out by default; `snoozed: "only"` lists them alone                     | R5, R8                                                    |
| Ask properties          | Unchanged: a snoozed thread's asks keep their impact, priority, and answer-by               | R5; the ask filters stay truthful about the asks          |
| Notifications           | Snoozing closes; a snoozed thread never notifies; the wake re-runs the check                | R7, R11, ruling 2; ADR 0016                               |
| The wake's identity     | Pushes ordered by (wake count, message), so the wake's shows past the snooze's close        | R11; ADR 0016's worker record                             |
| Agents                  | `snoozed_until` on the operator's entry in `participants`                                   | R12, ruling 3                                             |
| Version                 | General API 12 while unreleased (v0.10.0 served 11), else 13                                | E1; ADR 0013                                              |
| Rules                   | ADR 0020: one timer may end a snooze and restore the notification it held back, and no more | ADR 0008 "Nothing runs on a timer", A6, A21               |

## Data

One migration, numbered as the plan's numbering note says, adds three columns to `thread_marks`
(`migrations.ts:325-331`, with `notified_seq` added at `:878`), checked together as the settling
migration checks `settles` against other columns (`:899-900`):

```sql
-- The operator's snooze on a thread: through which message (the latest they
-- had seen when snoozing) and until when, in milliseconds since the epoch.
-- The thread is snoozed while snooze_seq reaches its latest message; the
-- store derives that, so a later message ends the snooze with no write. The
-- wake pass and unsnoozing clear both.
ALTER TABLE thread_marks ADD COLUMN snooze_seq INTEGER CHECK (snooze_seq >= 1);
ALTER TABLE thread_marks ADD COLUMN snooze_until INTEGER
  CHECK ((snooze_until IS NULL) = (snooze_seq IS NULL));
CREATE INDEX thread_marks_snoozes ON thread_marks (snooze_until)
  WHERE snooze_until IS NOT NULL;
-- How many of the operator's snoozes of the thread ended at their wake time
-- while still in effect, which every notification and close of the thread
-- carries, so a device orders a wake's notification after the close of the
-- same message (ADR 0020).
ALTER TABLE thread_marks ADD COLUMN wakes INTEGER NOT NULL DEFAULT 0 CHECK (wakes >= 0);
```

Only the operator holds a snooze, which the policy keeps so (below); no trigger repeats it. The
partial index keeps the wake pass's search to the snoozes that exist.

**Derived, not timed.** `threadsSeen` (`apps/server/src/store/thread-reads.ts:146-289`) already
joins the viewer's mark (`:180`). Its `base` gains:

```sql
COALESCE(:sees_snoozes AND mark.snooze_seq >= t.last_seq, 0) AS snoozed,
IIF(:sees_snoozes AND mark.snooze_seq >= t.last_seq, mark.snooze_until, NULL) AS snoozed_until
```

`:sees_snoozes` is bound beside the viewer and the quiet cut-off (`viewerAndCutoff`), 0 for a
request stating a version from before snooze (below, "Versions"); the sessions view's ask counts and
`participantsOf` read the same condition (`snoozedBy` in `thread-reads.ts`).

Nothing here reads the clock: the wake time ends a snooze only when the wake pass clears the mark, a
write. So `snoozed` changes only on writes, as `archived` does, and the list and the push agree on
the moment a thread wakes. The cost is that a snooze lasts up to one pass interval past its wake
time, within R11's minute. A mark left behind by a message that ended its snooze is inert, as an
archive mark is once a later message arrives, and the wake pass clears it at its wake time without
notifying.

## Snoozing and unsnoozing

- **`snoozeThread`**: `POST /api/t/:id/snooze`, body `{seen_through, until}`, answering
  `participantsResult` as `markRead` does. `seen_through` names the latest message the caller saw,
  as every write states it. A thread with any later message refuses the snooze as `stale` (409,
  `packages/api/src/errors.ts:28`) carrying `missed`, the live messages after `seen_through`, as a
  stale write's refusal does (`:62-82`), so the page shows what arrived (R3); a `seen_through`
  beyond the latest message is `invalid_input` (`checkThrough`, `apps/server/src/store/marks.ts`).
  `until` is an instant, written as `answer_by` is, in the future and at most 365 days ahead (R1).
  Snoozing writes both columns, replacing a snooze already there (R4), and closes the thread's
  notification (below).
- **`unsnoozeThread`**: `POST /api/t/:id/unsnooze`, no body, answering `participantsResult`; it
  clears both columns, and succeeds doing nothing on a thread that is not snoozed, recorded all the
  same, as archiving is. It sends no notification (R11).
- **Policy.** Both take the `browser` rule (`apps/server/src/policy.ts:50`), the operator through a
  passkey's sign-in with no recent sign-in required, as `listApiKeys` does (`:135`), under a scope
  of their own, `snoozes:write`, which no API key may hold, as the drafts' scopes are kept; an API
  key and an agent's signed request are refused with `insufficient_scope` (R2, ADR 0018). A snooze
  set by a key could set off a notification at the wake, and review check A18, `SECURITY.md`'s
  account of API keys, and ADR 0016 bound what a key's `threads:write` does to notifications to
  closing them, with existing grants never expanding; keeping snoozing to the browser leaves that
  crossing as it is.
- **The audit log** records `snoozeThread` and `unsnoozeThread` with the thread, `seen_through`, and
  `until`, as `archiveThread` records its mark (`marks.ts:203-232`) (R14). ADR 0006 leaves only read
  marks unrecorded among a credential's writes (`docs/adrs/0006-audit-log.md:22-27`), which is why
  `markRead` and `markUnread` record nothing and archiving does; a snooze is no read mark. The wake
  pass records nothing: it has no actor (`apps/server/src/audit/record.ts:34-39`), and ADR 0006
  leaves the server's own housekeeping unrecorded.
- **A stale mark.** ADR 0001 says marking never conflicts with a write, and review check A7 that
  marks never conflict with a write. A snooze is the one mark refused as stale, since its watermark
  is a statement about what the operator saw; ADR 0020 records the exception and A7 names it.

## The list and every count built on it

**The filter.** `listFilters` (`packages/api/src/thread-lists.ts:253-272`) gains `snoozed: "only"`,
after `draft`. Absent, the list leaves snoozed threads out, as it leaves out archived ones; `only`
lists them alone, archived ones included, in the order chosen for the list, with no rule of its own
(R8). In `listParts` (`apps/server/src/store/thread-filters.ts:103-190`) a `not_snoozed` part keeps
`NOT th.snoozed` and is on unless `snoozed` is `only` or `draft` is `only`, so the drafts filter
still finds every draft, as `not_archived` is off for it (`:112-115`, with the drafts it reads at
`:98-101`); a `snoozed` part keeps `th.snoozed` for `only`, and `not_archived` is off for `only`. A
session's own list (`sessionParts`) needs nothing of its own: an agent has no snoozes, so
`not_snoozed` keeps every thread for it. `threadCounts` (`packages/api/src/thread-lists.ts:399-439`)
gains `snoozed: {hide, only}`. The draft counts (`apps/server/src/store/thread-counts.ts:207-209`)
go through the same parts, so a draft's `only` counts snoozed threads as it lists them.

This deviates from `include_archived`, a boolean defaulting to false
(`packages/api/src/thread-lists.ts:49-52`) with counts `{hide, show}`
(`apps/server/src/store/thread-counts.ts:215-217`): the operator's Snoozed filter lists every
snoozed thread with its wake time, which a boolean adding them to the rest cannot do.

**What follows from the default.** Every read that defines itself as the list does inherits R5 with
no code of its own: the unread count (`thread-counts.ts:249-251`, through `countAttention`),
neighbors, act-on-matching, and every saved view, including the starting **Blocking asks**
(`migrations.ts:833-849`), whose stored list has no `snoozed` and so leaves snoozed threads out.
Adding an optional field refuses no stored view under ADR 0007's strict read
(`apps/server/src/store/saved-views.ts:40-42`), so no migration rewrites the stored views. Group
headers, the row's tags, `n` and `N`, and the priority order need no change: a snoozed thread is not
in a default list, and under `only`, where the operator asked for snoozed threads, they describe its
asks as they are, its group headers' blocked mark and priority included.

The filters on asks (impact, priority, overdue, effort) are properties of the asks and treat a
snoozed thread by its asks like any other; with the default leaving snoozed threads out, **Blocking
asks** stops showing them without a special case.

**The sessions view** reads threads directly. Its thread counts already leave out archived threads
(`apps/server/src/store/sessions.ts:413-428`) and leave out snoozed ones too; its counts of open and
blocking asks, read from `open_asks` directly (`:429-441`), leave out the asks of threads the
operator has snoozed (R6). The comment above it (`:390-397`), which says the thread list shows every
thread those asks are in, becomes untrue and changes with it.

**The operator's waits** are unchanged: `pollEverySession` reads `threadsSeen` with no list parts
(`apps/server/src/store/wait.ts:158-165`), so a wait reports a snoozed thread as it reports any:
while it is unread (`:163`) and its latest message is past the wait's `since`. A wait is about
messages, not attention, and any message past the watermark ends the snooze anyway.

**Notifying views** refuse `snoozed` (`refusedFiltersOn`, `packages/api/src/notifications.ts`), as
they refuse search: a thread notifies only once its snooze has ended, when such a view no longer
keeps it, so the view could never notify.

## Notifications

- **Snoozing closes.** Snoozing clears the operator's notified mark on the thread through
  `closeNotified` (`apps/server/src/store/notified.ts:10-25`), the one path a close leaves by, so
  the notification closes on every device once the write commits, as reading does (ADR 0016, R7).
- **A snoozed thread never notifies.** `checkNotification`
  (`apps/server/src/store/notifications.ts:461-557`) runs after an agent's message commits, and that
  message has ended any snooze by then. One write can still slip between: the operator snoozing
  through the message before its check runs. The check therefore returns nothing, and closes any
  mark, for a thread snoozed for the operator, rather than relying on each view's filters.
- **Unsnoozing and the operator's own writes** run no check: the operator is at the web UI.
- **A spent mark.** A wake notifies of a thread the operator may already have read; opening it then
  reads nothing new, so no read clears the wake's notified mark. The check therefore treats a
  notified mark at or below the operator's read or archive mark as spent: it closes it and judges
  the thread afresh, so the agent's next message notifies.

## The wake's identity on a device

The service worker keeps, per thread and for the push lifetime of 86,400 seconds
(`packages/api/src/push-lifetime.ts`), the highest message a close named and the highest it showed,
and never shows a notification at or below either (`apps/web/src/service-worker/closes.ts:56-57`,
`:131-139`; ADR 0016 "The worker keeps its closes, and what it showed"). Snoozing closes at the
notified message N; the wake notifies at the thread's latest message, which is N when the snooze was
set from a notification. Identified by message alone, the wake's notification would never show
within a day of the snooze.

So every notification and every close is identified by a pair, `(wake, seq)`: the thread's wake
count, then the message, compared in that order. The pair replaces the message alone wherever either
side identifies a notification; a field naming no `wake` reads as 0, so a server from before snooze
and the records a worker already keeps read as before.

**The server.**

- `thread_marks.wakes` counts the operator's snoozes of the thread that ended at their wake time
  while still in effect; the wake pass raises it by one as it clears such a snooze, before its
  check, and nothing else changes it. The check carries it into the notification it sets.
- `pushPayload` and `pushClose` (`packages/api/src/notifications.ts:108-123`) gain `wake`, a whole
  number from 0, and `Notification`, `Close`, and `ClearedNotified`
  (`apps/server/src/store/store.ts:37-41`) carry it beside `seq`. A few digits more fit inside the
  one padded size every push has (`apps/server/src/push/encryption.ts:13`).
- The notified mark is the pair `(wakes, notified_seq)`, and every match on it matches the pair:
  `closeNotified` clears the mark only while it names the pair given
  (`apps/server/src/store/notified.ts:17-21`); `stillWanted` wants a notification's send only while
  the mark still names its pair, and `closeStillWanted` wants a close's only while no newer pair has
  replaced it, a mark naming no message, as a wake that notified nothing leaves, being no newer pair
  (`apps/server/src/store/notifications.ts:590-618`); `clearNotified`, after no device accepted a
  notification, clears the mark only while it names that notification's pair (`:641-651`). So a send
  of `(0, N)` still retrying after a wake set `(1, N)` is no longer wanted, and its failure cannot
  clear the wake's mark.
- A close carries the pair of the notification it closes: `closeNotified` takes the pair from the
  mark it clears, and `closeOf` (`:559-561`) sends that pair. A clearing that finds the mark naming
  another pair clears nothing and sends nothing.

**The worker.**

- The `Notified` and `Closing` types (`apps/web/src/service-worker/push-data.ts:101-112`), and
  `payloadOf` and `closingOf` (`:131-151`), read `wake` beside `seq`.
- A shown notification's data keeps the pair (`apps/web/src/service-worker/service-worker.ts:58`),
  and `notifiedSeqOf` (`push-data.ts:73`) becomes a reader of the pair, which `closeCovered`
  (`closes.ts:62`) compares, so a close of `(0, N)` closes a showing `(0, N)` and leaves a showing
  `(1, N)`.
- The record (`apps/web/src/service-worker/push-record.ts`, keyed by thread at `:42`) keeps the
  pair, and `keep` (`:83-95`), which today replaces the row on an equal or higher message, replaces
  it only on an equal or higher pair, so a late `(0, N)` never lowers a kept `(1, N)`.
- `covers` (`closes.ts:56-57`) compares pairs: a kept `(0, N)` covers `(0, N)` but not `(1, N)`.

In order, the wake's notification `(1, N)` shows past the snooze's close `(0, N)`; its own close
`(1, N)` covers it; a later agent message `(1, N + 5)` shows. Out of order, the wake's notification
arriving before the snooze's delayed close shows and stays shown, since the close `(0, N)` covers
nothing at `(1, N)` and does not lower what the record keeps.

**An older worker**, on a device that has not loaded the web UI since this shipped, ignores `wake`
and identifies by message alone: it shows every other notification and close as before, but drops a
wake's notification of a thread whose notification it closed or showed at the same message within
the past day. The thread is back in the list on every device all the same, and the worker updates
the next time the web UI opens there.

**The page's clearing** (`apps/web/src/push/clearing.ts:21-22`) closes a notification of a thread
that has nothing unread, is Settled, or is snoozed: a snoozed thread does not need the operator, and
a device whose worker cannot close never receives the snooze's close. It never closes a wake's
notification for the snooze: a state asked for before the wake was asked before that notification
showed, so the page leaves it, and one asked for after carries no snooze. A wake's notification
closes, as any does, once a device's web UI shows the thread with nothing unread.

## The wake pass

A pass runs every 15 seconds and once as the server starts. It lives in the store beside the
test-message delivery pass (`apps/server/src/store/test-messages.ts:33`, `:174-212`) and is wired in
`apps/server/src/cli.ts` once the server listens, after the push sender exists (`:447`), so its
first pass at start can send and a start that fails before serving ends no snooze; it stops before
the sender, and so before the database closes. It takes the marks whose `snooze_until` has come,
oldest first, each in a transaction of its own so one failing mark stays for the next pass:

```text
for each mark with snooze_until <= now, oldest first:
  in one transaction:
    in_effect = mark.snooze_seq >= thread.last_seq
    clear snooze_seq and snooze_until, raising wakes by one if in_effect
    if in_effect: notification = the notification check for the thread at thread.last_seq
  after commit: hand the notification to the push sender
```

The check is `checkNotification` with its trigger generalized from "an agent's message at seq" to
"the thread at its latest message", its body taken out of its own transaction so the pass runs it in
the transaction that clears the mark, since `Database.transaction` does not nest
(`apps/server/src/database/database.ts:110-129`). Today it runs only from
`PushSender.afterAgentMessage` (`apps/server/src/push/sender.ts:152-171`), the store's hook wired at
`cli.ts:429-432`, which checks and then sends in the background. The pass hands what it found to a
new `PushSender.afterWake`, which sends in the background and logs a failure as `afterAgentMessage`
does; the pass runs only once the sender exists, so no wake is checked with nothing to send it.
`afterWake` inherits the sender's behavior: when no device accepts the notification, its mark is
cleared (`clearNotified`) and nothing sends the wake again. The pass stops before the sender as the
server stops, so no wake commits a notified mark the sender would then not send. The snooze has
ended either way, and the thread is back in the list and its views, as R11 requires.

The check reads the notifying views exactly as an agent's message would: the thread's latest message
settling it closes and sends nothing; a view keeping the thread sets the notified mark to the latest
message and sends with `reasonOf` (`notifications.ts:450-459`), the reason any notification of the
thread gives; no view keeping it sends nothing (R11). The operator's read mark plays no part, as it
plays none for an agent's message: snoozing from the thread page usually reads the thread, and the
reminder is still wanted. The latest message can be the operator's own, when they wrote and then
snoozed, so a wake can notify naming the operator's message, the one notification not named by an
agent's message. With no open ask, `reasonOf` gives such a notification "New message", which is
accepted rather than adding a reason for it: no existing reason fits better, and the notification
still names the thread. The notified mark was cleared when the snooze began and nothing set it
since, so the thread notifies at most once, and a read or archive through the latest message closes
it as usual; of a thread already read, the next check finds it spent (above). A mark whose snooze a
message already ended is cleared and checks nothing, since that message ran its own check. A snooze
due while the server was down is woken by the first pass after it starts.

The pass changes the operator's snooze, notified, and wake marks and nothing else: no message, no
ask, no read or archive mark, no session status. The list sees the thread again on its next refresh:
every view refreshes every 10 seconds while visible (`docs/web-ui.md:9-10`), so no client timer is
needed.

## Agents

- **`participants`** (`packages/api/src/threads.ts:635-646`; `participantsOf`,
  `apps/server/src/store/thread-reads.ts:465-490`) gains `snoozed_until` on a party with the thread
  snoozed, which only the operator can be (R12). `thread_get` answers it to the agent; so do
  `markRead` and the other operations answering participants. Nothing else of the operator's marks
  shows: the archive mark stays the operator's alone (ADR 0001 "Read and archive marks").
- **The summary** (`threads.ts:586-628`) gains `snoozed_until`, present while the viewer has the
  thread snoozed, which only the operator's reads can carry: the thread page's bar and the rows
  under `only` read it.
- **The bridge.** `thread_get`'s description (`apps/bridge/src/tools.ts:334-345`) says what
  `snoozed_until` means, as R13 states it. The agention skill in `apps/agent-plugin/skills/` gains
  the same guidance, and the generated plugins are regenerated.

## Versions

`generalApi.version` is 12 at HEAD and v0.10.0 served 11 (`packages/api/src/general-api.ts:12-15`),
so snooze joins 12 unless a release serves 12 first, in which case it bumps to 13 (ADR 0013). For a
request stating an older version, each surface answers as before snooze existed, by an entry in
`generalApiAddedIn` (`:28-34`) the store reads or by `olderAnswer`
(`apps/server/src/http/operations.ts:120-133`). The store reads it once, as the viewer's
`:sees_snoozes` (above): 0 reads every thread as not snoozed, so the default list keeps snoozed
threads, no summary or participant carries `snoozed_until`, and the sessions view counts them, with
no part of its own per surface; `countThreads` leaves out `snoozed` by `olderAnswer`, and the
`snoozed` filter is refused by the store (`checkFiltersVersion`):

- **The thread list, its counts, neighbors, act-on-matching, and the unread count**: with
  `:sees_snoozes` 0, `not_snoozed` keeps every thread, so snoozed threads are listed and counted as
  before; `threadCounts` has no `snoozed`; no summary carries `snoozed_until`. Group headers and the
  orders need nothing, since neither changes for snooze at any version.
- **The sessions view** (`listSessions`, `getSession`; `sessions.ts:413-441`): its thread and ask
  counts include snoozed threads, as before.
- **Participants**, wherever answered: no `snoozed_until`.
- **Saved views**: `listSavedViews` answers each view as stored, so a view the operator gave
  `snoozed: "only"` still carries it; this is the one difference E1 names. Such a view used to list
  threads by a client stating the older version is refused, as the filter is from that version.
  Creating or replacing a view with `snoozed` from an older version is refused likewise.
- **The operator's waits**: unchanged at every version, but for the summaries' `snoozed_until`.
- **Snoozing and unsnoozing** do not exist for an older version.

A released bridge speaks 11 and never meets any of it.

## The web UI

- **Where Snooze lives.** On the thread page, in the thread bar beside **Archive all**
  (`apps/web/src/views/thread/ThreadBar.tsx`). It opens the four choices of R1, each showing the
  date and time it means, computed in the browser's time zone and sent as an instant; **Pick a date
  and time** refuses a time past 365 days. It snoozes through the newest message the page showed as
  Snooze was pressed, so a message the page loads beneath the open choices, unseen, makes it stale.
  Snoozing then goes where finishing a thread goes, as **Archive all** does. A stale refusal shows
  the missed messages and leaves the thread unsnoozed.
- **The bar.** A snoozed thread's page shows **Snoozed until** its wake time with **Unsnooze** above
  the messages. Ask cards stay answerable; sending ends the snooze, and the bar leaves on the next
  load.
- **The filter.** The filter sheet (`apps/web/src/views/list/FilterSheet.tsx`) gains **Snoozed**, on
  or off, with its count. Each row under it shows its wake time and **Unsnooze** beside its usual
  tags.
- **No keyboard shortcut**, and no Snooze in the selection controls.
- **Help text that goes stale.** `n` and `N` say they move to a thread "unread or blocked on you"
  (`apps/web/src/keyboard.tsx:163-172`; `docs/web-ui.md:1155`); under `only` they treat snoozed
  threads by their asks, and the help and the page say so.

## The new decision record

ADR 0020, "Snoozing a thread", accepted with the build (0017 to 0019 are taken in the open merge
stack):

- **Status.** Amends [ADR 0008](../../adrs/0008-web-push-to-the-operator.md) "Only an agent's
  message notifies" and its "Nothing runs on a timer": the wake pass also notifies, and its
  notification can name the operator's own message, the thread's latest. Amends
  [ADR 0016](../../adrs/0016-closing-notifications-on-every-device.md), clause by clause: "The
  notified mark carries the promise", where a notification is newer by its pair `(wake, seq)` and a
  close carries the pair of the notification it closes; "The mark leaves", which gains snoozing and
  the check closing for a snoozed thread; "The worker keeps its closes, and what it showed", which
  identifies and keeps by the pair, and whose "keeps only thread numbers and sequences" now keeps
  wake counts too; and the page's clearing, which closes a snoozed thread's notification, never a
  wake's for the snooze. Makes the second exception, after ADR 0015's delivery pass, to the review
  checklist's rule that no timer or job changes a thread (A6) and that no notification is set off by
  a timer (A21), and adds the wake count to A21's account of a payload and a close. Adds a third
  mark to ADR 0001 "Read and archive marks", one the other party sees and the one mark refused as
  stale (A7). States that ADR 0001 "No server action on deadlines" concerns an ask's `answer_by` and
  is untouched: a wake time is the operator's instruction about their own attention, and the server
  still never acts on an answer-by or a fallback.
- **Decision.** The operator snoozes a thread until a time, through the latest message they saw; the
  snooze is derived from the mark reaching the latest message, so any message ends it; a snoozed
  thread is left out of the default list and the sessions view's counts, while its asks are
  unchanged; snoozing closes its notification on every device. One pass, every 15 seconds, ends due
  snoozes, and for a snooze still in effect runs the notification check an agent's message would,
  and does nothing else. Pushes carry a wake count so a wake's notification shows past the close of
  the same message. Agents see the operator's wake time.
- **Bounded exception.** The pass writes only the operator's own snooze, notified, and wake marks,
  only at a time the operator chose, and notifies only as the operator's notifying views would for
  an agent's message at that moment.
- **Alternatives**, as below.

## Decisions and alternatives

- **A whole thread, not one ask.** Snoozing an ask would leave the thread's other asks loud and need
  per-ask marks beside per-thread ones; the operator ruled for the thread (ruling 1). The agent-side
  "not before" on an ask (issue #32) is a different statement, by the requester, and stays parked.
- **Derived from the mark, not from the clock.** Reading `snooze_until > now` in `threadsSeen` would
  end a snooze to the second, but would make `snoozed` time-derived and split "snoozed" between the
  list and the push (the list showing a thread before its push is sent). Clearing at the pass keeps
  one moment for both.
- **A new message ends it by derivation, not by a write.** Clearing the mark in `appendMessage`
  would add a write to every message for a rare case; reading the mark against `last_seq`, as
  `archived` is read, needs none.
- **The watermark as `seen_through`, refused as stale.** A snooze stored through an earlier message
  than the latest would be ended by that message at once, by derivation, while looking accepted.
  Refusing it as every stale write is refused, with the missed messages, follows the existing
  pattern rather than carrying the mark over messages as archiving does.
- **A push at the wake time, not a quiet return.** The operator chose the push (ruling 2).
  Re-running the agent-message check, rather than a reminder of its own, means the push returns only
  when the operator's own views say the thread needs them, with the reason they would give.
- **The wake check re-run exactly, the read mark not consulted.** A condition on the read mark would
  drop the reminder in the common case, since snoozing from the thread page reads the thread; a view
  with Unread on gives the stricter behavior to an operator who wants it.
- **A wake count, not a later message number or a forgetting close.** Naming the wake by a message
  past the latest would leave a notified mark no read could reach; having the snooze's close keep
  nothing on the device would still leave the record of what the device showed at the same message,
  and would let a close that arrives before its notification lose its effect. A per-thread count
  compared before the message is the smallest change that orders a wake after everything before it
  and keeps every other push's order as it is.
- **Telling the agent.** Hiding the snooze would leave the agent waiting on an answer it will not
  get before the wake time; the operator ruled to show it (ruling 3). It goes in `participants`,
  beside the read mark the agent already sees.
- **The ask filters stay truthful about the asks.** Dropping snoozed threads from the impact filter
  and its counts would make the filter disagree with the asks it describes under `only`; the default
  already keeps snoozed threads out of **Blocking asks**.
- **`snoozed: "only"`, not a boolean like `include_archived`.** Mirroring the archived filter would
  read alike in the API and the filter sheet, but could only add snoozed threads to the rest; the
  Snoozed filter lists them alone with their wake times.

## Open questions

None. The operator accepted the FRD, including its "Beyond the rulings" list, on 2026-12-15 (ruling
4).
