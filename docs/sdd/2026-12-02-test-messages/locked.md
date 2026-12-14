# Test messages: Locked

- Locked: 2026-12-08
- Shipped in: agention#263 (the design and the build), released in 0.10.0 as general API version 11

## What shipped

- **`message_test`**, a bridge tool through which an agent's session schedules a test message to
  itself, 0 seconds to 60 minutes ahead, with text of its own or a default saying it is a test. It
  names one of the session's test threads or starts a new one. Only an agent's session schedules,
  and only to itself; nothing but the session's rate budget limits how many wait (ruling 5), and
  none is ever cancelled.
- **Delivery** by a pass every 15 seconds, no earlier than the due time and within a minute of it,
  across a restart, never lost or doubled. A delivered test message is unread, wakes `message_wait`,
  moves its `since`, and reads, marks read and archives as the operator's message does.
- **A test actor**, a third author kind beside sessions and people, so a test message is plainly a
  test and never the operator's words. It carries no asks, answers, withdrawals, references or
  files, and test threads hold only test messages.
- **Hidden from the operator:** test threads and messages stay out of the web UI, the operator's API
  keys, search, saved views, counts, what the session shows the operator, notifications and the
  audit log, and a general API version 10 bridge never sees them.
- **Guidance:** the agention skill and the `message_test` description tell agents to test after any
  change to how they wait or what they wait with, and on resuming (T10).

## Acceptance

The operator accepted the requirements on 2026-12-03 with the changes in ruling 5, and accepted gaps
in thread numbers in ruling 6. The definition of done holds: the tests E2 names run in the server
and bridge suites, a live run on Claude Code received a scheduled test message through its waiter
within a minute while the operator's web UI showed none of it, and the effort shipped in 0.10.0.

## Where it lives now

ADR 0015 records the test actor and why test traffic is invisible to the operator.
`docs/architecture.md` "Test messages" carries the design (the actor kind, the due rows, the
delivery pass, the filter that hides test threads); `docs/operator-api.md` the general API's
operation; `SECURITY.md` that a test message carries no authority; `docs/operator-guide.md` "Agents
testing that your messages reach them"; `docs/review-checklist.md` and `docs/live-testing.md` the
checks and surfaces; and the agention skill the agents' guidance. Nothing here is needed to
understand or work on the system.

## What follows

Ruling 3, that a delivered test message nudges its session's terminal as the operator's message does
and that a test thread is never stranded or ignored for the operator, is recorded in ADR 0015 and
built by the nudge effort, which is still open. The plan's numbering for the nudge stack no longer
holds: 0.10.0 released version 11, and `main` has since taken migration 20 and ADR 0016, so the
nudge stack numbers its own.
