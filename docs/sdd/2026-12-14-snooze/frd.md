# Snooze: Functional Requirements

- Status: Accepted by the operator on 2026-12-15 (ruling 4).
- Date: 2026-12-14
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: the operator in Agention on 2026-12-14 (thread 593): "So I've noticed that I tend to just
  ignore some blocking asks because I'm just not ready to work on them at the moment, and it really
  clutters up the experience. I'm thinking it would be cool to have a snooze feature. I have no
  thought through exactly how that should work, but at least put some thought into it and come back
  with a proposal." The lead's proposal and the operator's answers to its three asks are recorded
  under [Operator rulings](#operator-rulings-2026-12-14-onward); what these requirements add beyond
  those answers is listed under [Beyond the rulings](#beyond-the-rulings-for-acceptance).

## Why this exists

An open ask stays loud until it is answered: its thread leads the list, carries **Blocked on you**,
counts in the sessions view, and stays in the starting **Blocking asks** view. That is right while
the operator means to answer soon. It is wrong when the operator has already decided to answer
later: the ask they chose to leave crowds out the ones they have not looked at yet, and the operator
learns to ignore the signal that is meant to reach them.

Archiving does not help. It is refused while an ask is open to the operator, so a thread holding one
can never leave the list (ADR 0001 "Read and archive marks, and optimistic concurrency"), and it has
no way to come back on its own.

Snoozing says "not now, but at this time". The operator sets a thread aside until a time they
choose. Until then it is out of the way; at that time it comes back exactly as it would have been,
with a notification if it still needs them. Anything new in the thread brings it back at once.
Nothing about the thread itself changes: its asks stay open and answerable, and the agent can see
that the operator snoozed it and until when.

## Who this is for

- **The operator**, the one human, on a phone first and on a desktop browser, who wants the list to
  show what they mean to act on now.
- **Agents**, whose asks the operator snoozes, and who need to know the operator will not answer
  before a given time so they can plan their work or report idle.

## Functional requirements

### Snoozing

**R1. Snooze a thread until a time.** On a thread's page, the operator snoozes the thread until a
time, choosing one of these, each shown with the date and time it means in the operator's local time
zone:

- **Later today**: 3 hours from now, even when that is past midnight.
- **Tomorrow morning**: 9:00 on the next calendar day; from midnight until 5:00, 9:00 the same day,
  the morning the operator has not yet had.
- **Next week**: 9:00 on the next Monday after today: on a Sunday, the next day; on a Monday, even
  before 9:00, the Monday a week later.
- **Pick a date and time**.

Every snooze has a wake time in the future and at most 365 days ahead; there is no snooze without
one (ruling 1).

**R2. The operator's own mark.** A snooze is the operator's, kept beside their read and archive
marks on the thread. It changes no read or archive mark, no message, and no ask. Only the operator
snoozes, and only through the web UI, signed in with a passkey: neither their API keys nor agents
can snooze or unsnooze.

**R3. Snoozed through what the operator has seen.** A snooze names the latest message the operator
saw (its watermark). If the thread has a later message, the snooze is refused as stale, as a write
that missed messages is, and the refusal carries the messages missed, so a snooze never hides a
message the operator never saw.

**R4. Snoozing again moves the wake time.** Snoozing a snoozed thread replaces its wake time and
watermark with the new ones.

### While a thread is snoozed

**R5. Out of the way.** A snoozed thread is left out of the thread list, as an archived thread is,
and so out of every saved view and count built on the list: the starting **Blocking asks** view, the
unread count the web UI shows, and every other view without the Snoozed filter (R8), but for the
Drafts filter's only, which still finds a draft of a snoozed thread, as it finds an archived one's.
Its asks stay what they are: open, with their impact, priority, and answer-by, shown as such on the
thread page.

**R6. Out of the sessions view's counts.** The sessions view's counts of a session's threads leave a
snoozed thread out, as they leave out an archived one, and its counts of open and blocking asks
leave out the asks of snoozed threads.

**R7. No notification.** Snoozing a thread closes its notification on every device, as reading it
does (ADR 0016), and a snoozed thread never notifies.

**R8. The Snoozed filter.** A list filter lists snoozed threads alone, in the order chosen for the
list, archived ones included. Each shows its wake time and **Unsnooze**. The filter has counts like
the other filters and is kept in the list's address and in saved views.

**R9. The thread page.** A snoozed thread's page shows **Snoozed until** its wake time, with
**Unsnooze**. Its asks stay open and answerable, and the operator can write in it as in any thread.

### Ending a snooze

**R10. What ends a snooze.** A snooze ends, and the thread is as it would have been unsnoozed, when
any of these happens first:

1. A message past the watermark arrives from the other party. An agent's message notifies by the
   operator's notifying views as any agent message does (ruling 1).
2. The operator writes in the thread: a message, an answer, or a decline.
3. The operator unsnoozes it.
4. The wake time passes.

**R11. At the wake time.** Within a minute after the wake time, the snooze ends and the thread is
exactly as it would have been unsnoozed (ruling 2): unread stays unread, an open blocking ask is
blocked on the operator again, and the thread returns to the list and the views that keep it. The
thread then notifies exactly as an agent's new message in it would: if a notifying view keeps it,
the operator's devices show a notification with the reason any notification of the thread gives,
even on a device that closed or showed the thread's notification before the snooze; if none does,
nothing is sent. If the server is down at the wake time, this happens within a minute of its next
start. Unsnoozing and writing in the thread send nothing. The wake's notification closes as any
does, including once a device's web UI shows the thread with nothing unread, since the operator is
then present and the thread is back in their list. A device whose web UI has not loaded since this
shipped may not show the wake's notification of a thread it closed or showed at the same message
within the past day; the thread is back in its list all the same.

### Agents

**R12. Agents see the snooze.** An agent reading its thread sees that the operator snoozed it and
until when, automatically (ruling 3). The answer says nothing else about the operator's marks.

**R13. Agents are told what it means.** The guidance shipped to agents says that the operator will
not answer a snoozed thread before its wake time unless they come back early; that the agent carries
on with other work, or reports idle when nothing else is left, waiting for messages as usual; and
that its own message ends the snooze, so it writes in a snoozed thread only when it has something
new to say, never just to bring the thread back.

### Records

**R14. The audit log** records the operator's snoozing and unsnoozing, as it records archiving,
since only read marks among a credential's writes go unrecorded (ADR 0006). The end of a snooze at
its wake time is the server's own and records nothing.

### Engineering

**E1. A version of the general API.** Snoozing, unsnoozing, the Snoozed filter, and the snoozed
fields of a thread's summary and its participants arrive in general API version 12 if no release has
served 12 by the time this merges, and 13 otherwise, as the contributing guide requires. A client
stating an older version lists, counts, and summarizes threads and sessions as it did before snooze
existed, snoozed threads included, and meets no new field, with one difference: a saved view the
operator gave the Snoozed filter still carries it when listed.

**E2. Tests** cover R1's and R3's refusals; R2's: API keys and agents refused, no other mark
changed; R4; R5 and R6 at every surface they name; R7's close; R8's filter, counts, and saved views,
and that the drafts filter still finds a snoozed thread's draft; each way R10 ends a snooze; R11's
notification rule, including a snooze due while the server is down, and a device that closed the
thread's notification at the same message showing the wake's; R12; R14; and E1's older version at
each surface it names. Browser tests cover snoozing from the thread page, the bar, the filter, and
unsnoozing. A live run on the operator's phone shows a snoozed blocking ask leaving the list and its
notification closing, and its notification returning at the wake time.

## Out of scope

- **Snoozing one ask.** Snooze applies to a whole thread (ruling 1). The agent-side twin, an ask
  that becomes answerable only later (issue #32), stays parked; if it is built, it may reuse how
  this effort shows a later time.
- **Snoozing until the agent writes**, with no wake time, which could hide an ask forever (R1).
- **Snoozing a selection** of threads from the list; the operator snoozes from a thread's page.
- **Snoozing a session**, a group, or a tag, and snoozes that repeat.
- **Agents snoozing** threads, for themselves or for the operator.
- **Snoozing through API keys.** A key's later snooze could set off a notification at the wake,
  which would need an explicit exception to review check A18 and ADR 0016, which bound what a key's
  `threads:write` may do to notifications to closing them.
- **Snoozing from a notification's own buttons.** The operator snoozes from the web UI.
- **A keyboard shortcut** for snoozing.
- **Changing what archiving refuses.** Archiving stays refused while an ask is open to the operator;
  snoozing is how to quiet such a thread for a while.

## Definition of done

- The requirements above hold on `main`, each shown by the tests E2 names.
- The operator snoozes a blocking ask from the phone; it leaves the list, the **Blocking asks**
  view, the sessions view's blocked counts, and their devices' notifications, and it returns with a
  notification at the wake time; a new agent message brings it back at once; the agent sees the
  snooze and its wake time.
- A decision record allows the one timer that ends a snooze and restores the notification it held
  back, and the permanent docs (the operator guide, `docs/web-ui.md`, `docs/architecture.md`, the
  general API's description, `SECURITY.md`, the review checklist, `docs/live-testing.md`,
  `apps/server/README.md`, and the guidance shipped to agents) describe snoozing with no reference
  to this SDD.
- Gates and CI pass, and the effort ships in a release.

## Beyond the rulings, for acceptance

The operator's three answers settled what a snooze applies to, how a thread comes back, and whether
the agent sees it. These requirements go further, and the operator's acceptance covers them:

- The four choices and their edges, and the 365-day limit (R1).
- A snooze is refused as stale when the thread has a message the operator has not seen (R3).
- The unread count the web UI shows leaves snoozed threads out (R5).
- The sessions view's counts leave snoozed threads and their asks out (R6).
- Snoozing closes the thread's notification on every device (R7).
- The operator's own message, answer, or decline in the thread ends the snooze (R10).
- The wake notifies whether or not the operator read the thread while it was snoozed, and unsnoozing
  sends nothing (R11).
- The wake's notification closes once a device's web UI shows the thread with nothing unread, as any
  notification does (R11).
- A device not yet updated may miss the wake's notification of a thread whose notification it closed
  or showed at the same message within the past day (R11).
- A wake that no device accepts, or that the server stops before sending, is not sent again; the
  thread is back in the list all the same (R11).
- The guidance shipped to agents, including never writing just to bring a thread back (R13).
- The audit log records snoozing and unsnoozing (R14).
- Everything listed under [Out of scope](#out-of-scope).

## Operator rulings, 2026-12-14 onward

The operator answered three asks on the lead's proposal message in Agention (thread 593, message 3,
2026-12-14). The proposal, which gave the asks their context: snooze a whole thread until a time,
from **Later today**, **Tomorrow morning**, **Next week**, or a picked date and time, always with a
wake time; keep the snooze as the operator's mark beside read and archive; while snoozed, leave the
thread out of the list and every count of what blocks the operator, close its notification, keep its
asks answerable, and list it under a Snoozed filter with its wake time and **Unsnooze**; end the
snooze on any new message, on the operator's own message, on **Unsnooze**, or at the wake time; at
the wake time, have a server pass restore the thread and run the notification check an agent's
message would, which needs a new ADR, since no timer may notify today; and show the agent the
operator's wake time.

The operator answered each ask by passkey on 2026-12-14:

1. "What should snooze apply to?": "A whole thread (Recommended)", with the notes "Up to a
   watermark. As you say, if a new message arrives, that resets the snooze." (R1, R3, R10)
2. "When a snooze's time passes, how should the thread come back?": "With a push notification", the
   option described as "A reminder at the wake time; needs a server pass and an ADR amendment.",
   with the notes "My thinking is that the notification status is simply restored to whatever it
   should be. Is that doable and consistent?" The lead answered in the thread: yes; a snooze is a
   filter on the operator's attention that changes nothing else, so at the wake time the thread is
   exactly as it would have been unsnoozed. (R7, R11)
3. "Should the agent see that you snoozed its thread, and until when?": "Yes, automatically
   (Recommended)". (R12, R13)
4. **The requirements are accepted.** Asked in Agention (thread 593, message 6) "Accept the snooze
   design (#345), including what it lists beyond your three answers?", after the lead's message 7
   moved snoozing through API keys out of scope, the operator picked "Accept", described as "Build
   starts; PRs follow its plan." Answered by passkey on 2026-12-15 (message 8).
