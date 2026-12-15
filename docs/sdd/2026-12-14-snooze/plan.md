# Snooze: Plan

- Requirements: [FRD](frd.md); architecture: [HLA](hla.md)
- The operator asked for snooze in Agention on 2026-12-14 (thread 593), answered the three asks on
  the lead's proposal (rulings 1 to 3), and accepted the FRD on 2026-12-15 (ruling 4).
- Vehicle: this SDD's own pull request for review, then one pull request for the feature, since the
  server, the general API, the service worker, the bridge's text, and the web UI only make a usable
  snooze together. The development contract lists no `sdd:` label, so the pull requests cite this
  directory by path.
- LLD: none up front; the HLA carries the design at the level the build needs. If the build finds
  the derivation reaching reads the HLA does not list, the HLA is updated with them before the code.
- Numbering at 92b35a2e: migration 24, ADR 0020 (0019 is taken in the open thread export PR), and
  general API version 12, unreleased (v0.10.0 served 11). Each is checked again when the feature's
  pull request is opened, and moves if another effort took it or a release served 12.

## Design

- [x] Requirements drafted, with the operator's request quoted, the lead's proposal summarized, and
      the answers to its three asks recorded as rulings (thread 593, #345).
- [x] HLA and plan drafted, and the lead's rulings on them applied (#345).
- [x] Reviewed in the private review loop (project review and complexity pass), findings disposed
      (#345).
- [x] The operator accepts the FRD in Agention, its "Beyond the rulings" list included; the
      acceptance and any changes recorded verbatim in its rulings (ruling 4, #345).
- [x] On acceptance, the development contract names this effort as active (#345).

## P1: snooze

Each box lands in the feature's pull request, with the docs its change makes true.

### Server and data

- [x] Migration 24: `thread_marks.snooze_seq` and `snooze_until`, checked together, the partial
      index on `snooze_until`, and `thread_marks.wakes`; its hash frozen in `migrations.test.ts`
      (#348).
- [x] Store: `threadsSeen` deriving `snoozed` and `snoozed_until` from the viewer's mark against the
      latest message, reading no clock; `participantsOf` answering `snoozed_until` (#348).
- [x] Store: `snoozeThread` (`seen_through` refused as `stale` with `missed` when the thread has a
      later message, and as invalid beyond the latest; `until` in the future and at most 365 days
      ahead; replacing a snooze already there; closing the notifications of what it has seen through
      `clearsNotified`) and `unsnoozeThread`; both recorded in the audit log on every call, as
      archiving is (#348).
- [x] Store: the list's `not_snoozed` part, off for `snoozed: "only"` and `draft: "only"`, the
      `snoozed` part and `not_archived` off for `only`, and the `snoozed: {hide, only}` counts; a
      notifying saved view refusing the `snoozed` filter (#348).
- [x] Store: the sessions view's thread counts and open and blocking ask counts leaving snoozed
      threads out, and the comment above them (`sessions.ts:390-397`) corrected (#348).

Done when: a snoozed thread is absent from the default list, its counts, the unread count, every
saved view without the Snoozed filter or the Drafts filter's only, and the sessions view's counts,
and present under `only` in the chosen order; the drafts filter still finds its draft; and a later
message, the operator's or the agent's, ends the snooze with no write to the mark.

### The general API and the bridge

- [x] `packages/api`: `snoozed_until` on `threadSummary` and `participant`; the snooze input; the
      `snoozed` filter and its counts; `wake` on `pushPayload` and `pushClose`; `generalApiAddedIn`
      for snooze, at 12 or 13 per the numbering note (#348).
- [x] HTTP: `snoozeThread` and `unsnoozeThread` under the `browser` rule and `snoozes:write`, a
      scope of their own that no API key may hold, an API key and an agent refused; an older version
      answered as the HLA's "Versions" lists, surface by surface, and refused the new inputs; the
      API reference regenerated (#348).
- [x] Bridge: `thread_get`'s description says what `snoozed_until` means (R13); the released-bridge
      compatibility suite still passes against the new server (#348).
- [x] Agents' guidance (R13): the agention skill in `apps/agent-plugin/skills/` says what a snoozed
      thread means for the agent, to carry on or report idle while waiting as usual, and never to
      write just to bring the thread back; the generated plugins in `out/` and the marketplaces
      regenerated (`scripts/generate-plugins.sh`, checked by the "Plugin drift" gate); the operator
      guide's account of what agents see updated to match (#348).

Done when: an agent's `thread_get` shows the operator's `snoozed_until` while a snooze is in effect
and not after; an API key's or an agent's request to snooze is refused; a request stating version 11
meets each surface as the HLA's "Versions" lists.

### Notifications, the wake pass, and the service worker

- [x] `checkNotification` returning nothing, and closing any mark, for a thread snoozed for the
      operator; its trigger generalized to the thread at its latest message, its body runnable
      inside a caller's transaction (#348).
- [x] The spent mark: a notified mark the read or archive mark has reached is closed and the thread
      judged afresh, before the check for devices, so a wake of a thread already read leaves nothing
      that silences the agent's next message (#348).
- [x] The wake count: raised by one when the wake pass ends a snooze still in effect; carried on
      every notification and close, through `Notification`, `Close`, `ClearedNotified`, and
      `closeOf`; the notified mark matched as the pair `(wakes, notified_seq)` in `closeNotified`,
      `stillWanted`, `closeStillWanted`, and `clearNotified`, a mark naming no message never newer
      than a close; tests that a close carries the pair of the notification it closes, and that a
      `(0, N)` send still retrying after a wake set `(1, N)` is not wanted and its failure leaves
      the wake's mark (#348).
- [x] The wake pass: every 15 seconds and once at start, wired in `cli.ts` once the server listens,
      stopped before the push sender's shutdown; each due mark in its own transaction, cleared, and
      for a snooze still in effect the notification check; what it finds handed to a new
      `PushSender.afterWake`, which sends in the background and logs failures (#348).
- [x] Service worker: the pair `(wake, seq)`, absent `wake` read as 0, everywhere it identifies a
      notification: the `Notified` and `Closing` types and their readers, a shown notification's
      data, `closeCovered`, `covers`, and the record, whose `keep` replaces a row only on an equal
      or higher pair; unit tests for a close at `(0, N)` followed within the push lifetime by a
      wake's notification at `(1, N)`, which shows, and for the reverse order, the wake's `(1, N)`
      arriving before the snooze's delayed close `(0, N)`, which stays shown and leaves the kept
      pair at `(1, N)` (#348).

Done when: snoozing closes the thread's notification on every device able to close; at the wake time
a thread a notifying view keeps notifies once, with the reason any notification of it gives, within
a minute, read or not, and shows on a device that closed the thread at the same message; one no view
keeps, or whose snooze a message already ended, sends nothing; a snooze due while the server was
down is woken within a minute of its start.

### The web UI

- [x] Snooze in the thread bar, with the four choices of R1 and their edges computed in the
      browser's time zone, each showing the date and time it means; Pick a date and time, refusing
      past 365 days; finishing after snoozing as **Archive all** does; a stale refusal showing the
      missed messages (#348).
- [x] The **Snoozed until** bar with **Unsnooze** on a snoozed thread's page; ask cards still
      answerable (#348).
- [x] The **Snoozed** filter in the filter sheet, with its count, kept in the address and saved
      views; rows under it with their wake time and **Unsnooze**, which takes the row out on a phone
      too and keeps focus in the list (#348).
- [x] The snooze stating the newest message shown when **Snooze** was pressed; the page's
      notification clearing treating a snoozed thread as not needing the operator (#348).
- [x] The `n` and `N` help text saying how they treat snoozed threads under the filter (#348).
- [x] Browser tests: snoozing from the thread page, the presets' times, the bar, the filter, and
      unsnoozing (#348).

Done when: the operator snoozes and unsnoozes from a phone-width and a desktop page, and finds every
snoozed thread under the filter.

### Decision record and collateral

- [x] ADR 0020, "Snoozing a thread", with the content the HLA sets out: amending ADR 0008 (the wake
      notifies, possibly naming the operator's own message) and ADR 0016 (the worker orders by wake
      count, then message), stating that ADR 0001's "No server action on deadlines" concerns
      `answer_by` and is untouched, and naming its exceptions to A6, A7, and A21 (#348).
- [x] ADR 0001's Status notes that ADR 0020 adds the snooze mark, the one mark refused as stale
      (#348).
- [x] ADRs 0008 and 0016: their Status notes that ADR 0020 amends them, and the clauses it amends
      carry the note inline, as ADR 0008's amendment by ADR 0016 does: in ADR 0016, "The notified
      mark carries the promise", "The mark leaves", and "The worker keeps its closes, and what it
      showed" (#348).
- [x] `docs/architecture.md`: the snooze mark and its derivation in "Database" and "Store", the wake
      pass beside the delivery pass, the notification check's second trigger and the wake count in
      "Notifications" and "Closing notifications", the service worker's record, and the bridge's
      `thread_get` (#348).
- [x] `docs/operator-guide.md`: snoozing, what it does and does not change, the wake notification,
      and a device whose worker has not updated (#348).
- [x] `docs/web-ui.md`: Snooze on the thread page, the bar, the filter, its rows, and the keyboard
      table's `n` and `N` (#348).
- [x] `docs/operator-api.md` and the generated `docs/api/openapi.json`: the operations, the filter,
      the fields, the stale refusal, and the version (#348).
- [x] `SECURITY.md`: "Notifications" (the wake pass may notify, only for a snooze the operator set,
      and pushes carry a wake count) and what an agent sees of the operator's marks (the read mark
      and now the wake time, never the archive mark) (#348).
- [x] `docs/review-checklist.md`: A6 and A21 naming the wake pass as the second timer and what
      bounds it, A21's payload and close carrying the wake count, and A7 naming the snooze as the
      one mark refused as stale (#348).
- [x] `docs/live-testing.md`: the snooze and wake surfaces, and a device's wake notification after a
      close at the same message (#348).
- [x] `apps/server/README.md`, the server package's page, where it describes what the server does on
      its own or what notifies (#348).
- [x] `README.md` and the screenshots in `docs/images/` checked; retaken only if a view they show
      changed (#348).

### Verification

- [x] Tests at every level E2 names; gates and CI pass (#348).
- [ ] Live run: on the operator's phone, a blocking ask opened from its notification and snoozed for
      a few minutes leaves the list, the **Blocking asks** view, and the sessions view's blocked
      counts, its notification closes on every device, and it returns with a notification at the
      wake time; an agent's message ends a snooze at once; an agent on Claude Code sees
      `snoozed_until` in `thread_get`.

Done when: the definition of done in the FRD holds.

## Closeout

- [ ] Permanent docs describe snoozing with no reference to this SDD; `locked.md` written; the
      development contract no longer lists this effort as active.
