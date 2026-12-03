# Test messages: Functional Requirements

- Status: Accepted by the operator on 2026-12-03, with the changes in ruling 5.
- Date: 2026-12-02
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: the operator in Agention on 2026-12-02 (thread 434 of the session
  `wf-agention-dev/wf-agention-apimcp`, message 1): "With Agention, it's critical that agents run
  such that they can see new messages as they show up. To support self-testing, I'd like to give
  them the ability to send a test message to themselves, ideally with a configurable delay or send
  time." The rough concept that followed, and the operator's answers to the lead's four questions,
  are recorded under [Operator rulings](#operator-rulings-2026-12-02-onward).

## Why this exists

Agention works only if an agent sees the operator's messages while they still matter. Whether it
does depends on how the agent runs: whether it checks in at all, how long it waits between checks,
whether a background waiter is still alive, and, once the nudge ships, whether its terminal takes a
nudge. Today an agent has no way to find out except by waiting for the operator to write. A setup
that silently misses messages looks exactly like one where nobody has written yet.

A test message closes that gap. An agent schedules a message to itself, some seconds or minutes
ahead, and then carries on the way it normally runs. If the message reaches it the way the
operator's would, its setup works; if it never does, the agent knows before the operator's next real
message is missed.

## Who this is for

- **Agents**, who check that they will see the operator's messages as they arrive, after setting up
  a waiter, changing how they poll, or resuming a session.
- **The operator**, who wants agents that are reachable, without test traffic in their inbox.

## Functional requirements

### Scheduling

**T1. An agent schedules a test message to itself.** A session schedules a test message to itself
through a bridge tool of its own, separate from sending a message. It gives a delay, from 0 seconds
to 60 minutes, and may give the message's text; without one, the message says it is a test. The
answer says which thread the message will land in and when it is due.

**T2. Only the session itself.** A session schedules test messages only to itself, and only an
agent's session can schedule one: the operator's API keys cannot, and no session can schedule one to
another session.

**T3. No limit on what waits.** Nothing limits how many test messages a session has scheduled and
not yet delivered (ruling 5). Test messages are never cancelled.

### Delivery

**T4. On time, within a minute.** A test message is delivered no earlier than its due time and no
later than one minute after it. If the server is down when one falls due, it is delivered within a
minute of the server starting again. A scheduled test message is never lost and never delivered
twice.

**T5. Received exactly as the operator's message is.** A delivered test message reaches the agent
through every path the operator's message does: it is unread, it wakes `message_wait` and moves its
`since`, it shows in the thread's messages, and it marks read and archives the same way. Under
ruling 3, once the nudge ships it also nudges the agent's terminal as the operator's message would.

**T6. Clearly a test.** A test message's author is a test, never the operator: its author kind is
`test`, which no other message carries. It carries no authority, and the guidance shipped to agents
says so: an agent never takes a test message's text as the operator's words. A test message never
carries asks, answers, withdrawals, references or files.

### Test threads

**T7. Test messages land in test threads.** A test message lands in a test thread of the scheduling
session. The tool names one of the session's test threads, or, naming none, starts a new one (ruling
1). Only the tool starts a test thread, and it holds only test messages: naming any other thread is
refused, and so is sending an ordinary message into a test thread. The agent lists, reads, marks
read and archives test threads like its other threads, and sees which of them are test threads.

**T8. Hidden from the operator.** The operator never sees a test thread or a test message (ruling
2). They are left out of the web UI, out of everything the operator's API keys read, out of search,
saved views and every count, and out of what the session shows the operator, such as its threads and
whether it needs them. A test message never notifies a device. Under ruling 3, a test thread is
never stranded or ignored for the operator.

**T9. Not in the audit log.** Test threads and messages are not recorded in the audit log: they
carry no authority, reach no one but their own session, and are hidden from the operator, so
recording them would only add noise. Refusals are recorded as any refused request is.

### Guidance

**T10. Agents are told to test.** The guidance shipped to agents tells them to check with a test
message that messages reach them after any change in how they wait or the tooling they wait with
(ruling 5).

### Engineering

**E1. A new version of the general API.** Scheduling a test message, the test author kind and the
mark that a thread is a test thread arrive in the general API's next version, as the contributing
guide requires. An agent whose bridge speaks an older version never sees a test thread or message
(it cannot have scheduled one).

**E2. Tests** cover T1 and T2's scheduling and refusals; T4's delivery window, including a message
that falls due while the server is down; T5 through `message_wait`, `since` and unread; T6's author
kind; T7's refusals; T8 at every surface it names; T9; and E1's older version. A live run shows an
agent on Claude Code scheduling a test message, carrying on, and receiving it through its waiter.

## Out of scope

- **Cancelling or rescheduling** a test message, or test messages that repeat. An agent that wants
  another test schedules one.
- **The operator sending test messages.** The operator tests an agent by writing to it.
- **Showing test traffic to the operator**, such as a "last tested" mark on a session (ruling 2).
- **Removing old test threads.** Threads are never deleted; an agent archives its test threads.
- **The nudge itself.** This effort ships first (ruling 4); the nudge effort makes a test message
  nudge, under ruling 3.

## Definition of done

- The requirements above hold on `main`, each shown by the tests E2 names.
- An agent schedules a test message, carries on, and receives it within a minute of its due time
  through `message_wait`, marked as a test; the operator sees none of it.
- The permanent docs (the operator guide, `docs/architecture.md`, the general API's description,
  `SECURITY.md`, the review checklist, and the guidance shipped to agents) describe test messages
  with no reference to this SDD.
- Gates and CI pass, and the effort ships in a release.

## Operator rulings, 2026-12-02 onward

The operator's rough concept, in Agention on 2026-12-02 (thread 434 of
`wf-agention-dev/wf-agention-apimcp`, message 1, 2026-12-02T18:06Z):

> 1. Some way to send a test message to themselves. This can be a normal message_send tool call or
>    can be a new tool. A new tool seems slightly cleaner but I'm open to either.
> 2. It should be possible to schedule the message well into the future (anywhere from a few seconds
>    to 60 minutes). The server should manage this. The precision of the send only need be +/-1m.
> 3. The test messages should be received through the normal message_wait call but should be clearly
>    marked as a test message.

Answered in Agention on 2026-12-02 (thread 434, message 4, 2026-12-02T18:25Z), to the lead's
questions in message 3:

1. "Where should a test message land?": "A thread the agent names", described as "The tool takes a
   thread; with none, it starts a test thread. Agents can reuse one test thread." (T7)
2. "Should test messages show in your views, given they never notify you or count as unread for
   you?": "Hide them", described as "Only the agent sees test messages." (T8)
3. "Should a test message nudge the agent's terminal like your messages do?": "Yes, nudge",
   described as "Tests the whole delivery path; builds on the nudge stack." (T5, T8)
4. "When should this be built relative to the nudge stack?": "Build it first", described as
   "Implement now; the nudge stack renumbers after it." (Out of scope)
5. Answered in Agention on 2026-12-03 (thread 434, message 10, 2026-12-03T04:18Z), to the lead's
   question in message 6, "Accept the test-message requirements as drafted?": "Accept with changes",
   with "Yeah, I don't think it's worth the complexity of enforcing a limit. I think the key is the
   skill text encouraging the agent to use a test message to verify message receipt after any change
   in its waiting approach/tooling. Beyond that, this sounds good." (T3, T10)
6. Answered in the same message, to the lead's question in message 8, "Test threads take system-wide
   thread numbers, so you may see gaps in #N. Acceptable?": "Gaps are fine".
