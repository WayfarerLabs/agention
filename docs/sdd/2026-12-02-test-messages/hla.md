# Test messages: High-Level Architecture

- Status: Built in #263, 2026-12-04.
- Date: 2026-12-02
- Requirements: [frd.md](frd.md); plan: [plan.md](plan.md)
- Ownership: the effort lead

## Shape

A test message is an ordinary message written by the server on a session's behalf, later, by an
author of its own. Everything after its delivery (unread, `message_wait`, `since`, marks, archiving)
is the existing message path, unchanged, which is what makes the test meaningful (T5). The new
pieces are few:

```mermaid
flowchart LR
  B[bridge: message_test] -->|POST .../tests, signed| O[scheduleTest operation]
  O -->|one transaction| D[(test_messages: due rows)]
  O -->|no thread named| T[(threads: new test thread)]
  P[delivery pass, every 15 s] -->|each due row, its own transaction| M[(messages: author = test actor)]
  M -->|after commit| N[notifier.notify session]
  N --> W[message_wait wakes]
```

1. **A test actor per session.** The `actors` table gains a third kind beside a session and a
   person: a session's test actor, made with the session's first test thread. Its messages are
   `author: {kind: "test"}` on the general API (T6). Because it is not the session's own actor, the
   existing unread rule (live messages whose actor is not the viewer, after the viewer's marks)
   counts its messages as unread for the agent with no change.
2. **Test threads.** A test thread is a thread whose audience is the session's test actor; the
   session is its requester as always. Nothing else marks it, so the mark cannot disagree with the
   thread's roles. Triggers hold T7: only the test actor writes into a test thread besides marks,
   each message text alone, and the test actor writes nowhere else. A thread always holds a message
   (`threads.last_seq` is at least 1), so a new test thread opens with a message from the test actor
   that its session has already read, which wakes nothing.
3. **Due rows.** `test_messages` holds each scheduled, undelivered message: its thread, text and due
   time, and the registration that scheduled it, which the message records with the method
   `signed_request`. Scheduling inserts one; delivery deletes it and appends the message in the same
   transaction, under a request id holding the row's id, which `AUTOINCREMENT` never reuses, so a
   message is delivered exactly once and never lost (T4). Nothing but the session's rate budget
   limits its rows (T3): each is due within the hour, and what they deliver stays in threads only
   the session sees, kept as any message is.
4. **The delivery pass.** A timer runs a pass every 15 seconds, and once as the server starts, wired
   like the store's sweep in `cli.ts`: it delivers every row whose due time has come, oldest first,
   each in a transaction of its own so one failing row stays for the next pass without holding up
   the rest, then notifies each session it wrote to. A 15-second pass keeps delivery within T4's
   minute with room for a slow pass; a row due while the server was down is delivered by the first
   pass.

## The general API (version 11)

- **`scheduleTest`**: `POST /api/s/:agent/:session/tests`, body
  `{delay_seconds, text?, thread_id?}`, answering `{thread_id, due_at}`, named `thread_id` as every
  field pointing at a thread is. The policy admits only the session's own signed requests (rule kind
  `agent`), so API keys and other sessions are refused (T2). It refuses a named thread that is not
  one of the session's test threads as `invalid_input`. Naming no thread, it starts a test thread in
  the same transaction.
- **Reads.** A message's `author` gains the `test` kind, and a thread summary and thread gain
  `test: true` for a test thread. Agents see test threads in `thread_list`, `thread_get` and
  `message_wait` like any other (T7).
- **Writes refused in a test thread**: `message_send`, and every operator write. Creating a thread
  never makes a test thread.
- **Version.** Each of these is new in general API version 11, which `generalApiAddedIn` in
  `packages/api` records. The version a request states reaches the store on its identity's origin,
  and `seesTests` decides from it and the actor type: a request stating version 10 is answered
  without test threads, `authorizeThread` answers one as not found, and `scheduleTest` does not
  exist for it, so it never meets the `test` kind (E1).

## Hidden from the operator (T8)

Every read of threads goes through one query, so the filter sits there rather than in each caller:

- **`threadsSeen`** (`thread-reads.ts`) holds a test thread only for the viewer that is its
  requester, the session itself: `NOT testThread(t) OR t.requester_actor_id = :viewer`. Every
  operator read under it leaves test threads out: thread lists and counts, neighbors,
  act-on-matching, roll-ups, unread and attention counts, the operator's `message_wait`, search by
  title, text and number, the session list's thread, settled and stranded counts, and `threadKept`,
  which decides notifications. A session's own list and wait (`inSession`) also leave them out for a
  request stating version 10.
- **The reads off that query** filter for themselves: `authorizeThread`, which answers a test thread
  to anyone but its own session exactly as it answers a thread that does not exist; the lookup of
  old addresses (`store/old-format.ts`); and references (below).
- **Positions.** The operator's list answers `as_of` and an empty wait answers a `since` from the
  latest message position; both count only messages outside test threads (`latestPosition`), so a
  delivery alone never moves them; a later message's position can still stand past a test message's,
  leaving a gap there.
- **Notifications** fire only on an agent credential's write, which delivery is not; `threadKept`
  leaving test threads out holds T8 even if that changes.
- **References.** No message may reference a test thread, since the operator reads every message of
  an ordinary thread and would otherwise see a test thread's number.
- **The session's status.** A session's marks on a test thread infer no status, so test traffic
  never moves what the session shows the operator.

## The audit log (T9)

Scheduling, delivery, and a session archiving its test thread record nothing. The audit coverage
test, which requires every write to name its action, lists `scheduleTest` as deliberately
unrecorded, with the reason. A refused schedule is recorded by the existing refusal path.

## The bridge and its guidance

- **`message_test`**, a new tool in `apps/bridge/src/tools.ts`, maps to `scheduleTest`; its input
  schema comes from `packages/api` like the other tools'. It joins the released-bridge compatibility
  suite and the tools list in `docs/architecture.md`.
- **The agention skill** gains a short section: schedule a test message after any change to how you
  wait or what you wait with, and on resuming, carry on as you normally run, and check it arrives; a
  test message is never the operator's words (T10).

## The nudge (ruling 3)

This effort ships first. The nudge effort records this ruling in its FRD and builds it when it next
merges `main`: it treats a delivered test message as it treats the operator's message for nudging,
and never counts a test thread as stranded or ignored.

## Decisions and alternatives

- **A test actor, not a flag on messages.** Authoring test messages by the session's own actor would
  make them read, and by the operator's would make them the operator's. A third actor kind models
  what a test message is, and reuses the unread rule as it stands. It costs a rebuild of the
  `actors` table, whose check allows only a session or a person, which the migration does with
  foreign keys held off.
- **A due-rows table, not hidden messages.** Writing the message at once with a future visibility
  would put a time condition into every read; a separate table keeps reads unchanged and makes
  delivery one insert.
- **A 15-second pass, not a timer per message.** A timer per message would need rebuilding at start
  and on every schedule; a pass is simpler and T4 allows a minute.
- **The ADR.** A new ADR records the test actor kind and that test traffic is invisible to the
  operator.
