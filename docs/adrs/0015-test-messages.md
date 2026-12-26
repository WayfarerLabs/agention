# 15. Test messages, written by a session's test actor and hidden from the operator

Date: 2026-12-02

## Status

Accepted. Qualifies two points of [ADR 0001](0001-agention-v1-architecture.md), each with one
bounded exception, set out under [Bounded exceptions](#bounded-exceptions) below: in "Roles follow
the direction of attention", that the operator is always a thread's audience; and in "Read and
archive marks, and optimistic concurrency", that the operator's declines are the one write whose
request id the server makes. It also makes the first exception to the review checklist's rule that
no timer or job changes a thread (A6); [ADR 0020](0020-snoozing-a-thread.md) makes a second, its
wake pass.

## Context

Agention works only if an agent sees the operator's messages while they still matter, and whether it
does depends on how the agent runs: whether it checks at all, how long it goes between checks,
whether a waiter of its own is still alive. An agent had no way to find out except by waiting for
the operator to write, and a setup that silently misses messages looks exactly like one nobody has
written to. The operator asked for agents to be able to send themselves a test message, ideally
scheduled ahead, and ruled that test messages land in a thread the agent names or a new test thread,
that only the agent sees them, and that this ships before the nudge, which then nudges for a test
message as for the operator's.

A test is worth running only if the test message reaches the agent through every path the operator's
message does: unread, waking `message_wait`, moving its `since`, read, marked and archived as any
other message. It must also never pass for the operator's words.

## Decision

- **A third kind of actor.** Beside a session and a person, the `actors` table holds a session's
  test actor, made with its first test thread. Test messages are its messages, and the general API
  names their author `{ "kind": "test" }`, which no other message carries. Being neither the
  session's actor nor the operator's, its messages are unread for the session under the unread rule
  as it stands, and carry no one's authority.
- **Test threads by their roles.** A test thread is a thread whose audience is a session's test
  actor, with the session its requester; nothing else marks it, so the mark cannot disagree with the
  roles. Triggers hold that only the test actor writes into a test thread, each message text alone,
  and that it writes nowhere else. A test thread opens with a message from the test actor that its
  session has already read, since a thread always holds a message.
- **Scheduled rows, delivered by a pass.** `scheduleTest` stores a due row; a pass every 15 seconds,
  and once as the server starts, deletes each due row and appends its message in one transaction,
  then wakes the session's waits. A message is delivered within a minute of its due time, once, and
  one that fell due while the server was down is delivered as it starts. Nothing but the session's
  rate budget limits how many wait: each is due within the hour, and what they deliver stays in
  threads only the session sees, kept as any message is.
- **Invisible to the operator.** Only the session sees its test threads. The operator's reads, every
  count and the session's status leave them out, reads by thread number answer them as not found, no
  message may reference one, and nothing about them notifies. The audit log records neither
  scheduling nor delivery, since a test message carries no authority and reaches no one but its own
  session; refusals are recorded as any refusal is.
- **The credential that asked, recorded.** A delivered test message records the method
  `signed_request` and the registration that scheduled it. No credential wrote it at delivery, and
  that registration is the honest record of the credential that asked for it, as every other message
  records the credential behind it. Only the session that scheduled it reads these messages, so the
  record reaches no one else.
- **A new general API version.** Scheduling, the `test` author kind and a thread's `test` mark are
  version 11 of the general API. A request stating version 10 is answered without test threads, so a
  bridge from before them never meets one.

### Bounded exceptions

Each exception is the only one of its kind, and each is bounded by what a session asked for itself:

- **A thread whose audience is not the operator.** ADR 0001 makes the operator the audience of every
  thread. A session's own test thread is the only thread whose audience is not the operator: its
  session's test actor. Only that session sees it, and it holds only test messages.
- **A timer that writes messages.** The server acts on nothing of its own accord (ADR 0001 "Not
  doing"), and the review checklist flags timers or jobs that change threads. The delivery pass is
  the only timer that writes messages, and it delivers only what a session scheduled to itself, at
  the time it asked, into its own test thread. It changes no other thread, and no status.
- **A request id the server makes.** ADR 0001 has every message carry its writer's request id, with
  the operator's declines on many threads the one exception. A delivered test message carries a
  request id the server makes too, `test-<row id>`, from its scheduled row, whose id is never
  reused, so it is never written twice. It states no latest message seen, since the session's
  scheduling request stands in for it, and nothing else writes to a test thread.

## Consequences

- An agent checks its own setup end to end, on its own schedule, without involving the operator.
- `actors` was rebuilt to allow the third kind, inside the migration's transaction, with foreign
  keys deferred rather than off, so the commit fails if any row naming an actor lost it.
- Every read of threads through the store's one query of them leaves out a test thread for every
  viewer but its own session, so a new operator read is covered as long as it uses that query; the
  review checklist names this.
- Test threads take their numbers from the one sequence every thread's number comes from, so the
  thread numbers the operator sees, `#123`, can skip the numbers of agents' test threads.
- Test threads are never deleted, as no thread is; an agent archives its own.

## Alternatives considered

- **A flag on messages, authored by the session or the operator.** Authored by the session's own
  actor, a test message would read as read; authored by the operator's, it would be the operator's
  words. Either would break the test or the trust the author carries.
- **Writing the message at once, visible from its due time.** Every read would need a time
  condition, and nothing would wake a waiter when the time came.
- **A timer per message.** It would have to be rebuilt at every start and on every schedule; a pass
  every 15 seconds is simpler and well within the minute.
- **Showing test traffic to the operator,** such as a "last tested" mark on a session. The operator
  ruled it out: only the agent sees test messages.
