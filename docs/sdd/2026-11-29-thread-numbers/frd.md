# Thread numbers: Functional Requirements

<!-- cspell:ignore autoinc -->

- Status: Draft, for the operator's acceptance. Nothing is built until the operator accepts it.
- Date: 2026-11-29
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: the operator at the lead's terminal on 2026-11-29: "I've noticed that the per-session
  thread IDs make it much more difficult to find a thread. I'm leaning towards a single autoinc
  thread ID for the whole system. Thoughts? How do we make that consistent across the UI? And how
  can we do that without breaking everything?" Offered a write-up in Agention (thread 42, message
  2), the operator answered "Write it up" and picked "#123.4" for how a message is numbered. Issue:
  agention#210. Research: [prior art](prior-art-research.md).

## Why this exists

A thread's number today counts from 1 within its session, so "thread 20" names a thread only
together with its agent and session. Agents mention thread numbers in their terminals, in pull
requests and in other threads, and the operator, reading one of them, has to know or guess which
session it belongs to before they can open it. With dozens of sessions, every session has a
thread 20.

One number for each thread across the whole system makes a number enough on its own: the operator
reads `#123` anywhere and opens that thread, and an agent can name a thread without naming its
session.

## Who this is for

- **The operator**, the one human, on a phone first, and on a desktop browser, who finds threads by
  the numbers agents mention.
- **Agents**, who name threads to the operator, in Agention and outside it.
- **The operator's programs** on the operator API, which address threads by number.

## Functional requirements

### The number

**N1. One number per thread.** Every thread has one number, unique across the whole system, given
when the thread is created, in the order threads are created. It never changes, and it is never
given to another thread, even if threads can one day be deleted.

**N2. Every thread already has one.** Threads that exist when this ships get their numbers in the
order they were created, so the oldest thread is `#1`, and no thread is renumbered afterwards. Seen
from one session, its threads' numbers rise but have gaps, where other sessions' threads were
created.

**N3. How numbers are written.** A thread is `#123`. A message is `#123.4`: its thread's number, a
dot, and the message's number within the thread, which already counts from 1 in every thread and
never changes. Asks keep their numbers within their thread.

### The web UI

**N4. The same form everywhere.** Wherever the web UI names a thread or a message, it uses N3's
form: the thread list's rows, the thread page's head and the browser tab's title, the links a
message makes to other threads, the lines that say a message was answered, replaced, retracted or
withdrawn in another message, the file list, and a notification's text.

**N5. An address by number.** Every thread has a short address made from its number, and every
message an address that opens its thread at that message, each in N3's form (for example `/t/123`
and `/t/123.4`). These are the addresses the web UI links to and shows.

**N6. Opening a thread by its number.** Typing a thread's or a message's number in N3's form into
the thread list's search opens it.

**N7. Old addresses keep working.** An address the web UI gave before this change, including those
in notifications already on a device and links already shared, opens the same thread, at its new
address.

### Agents

**N8. Agents use the same numbers.** An agent whose bridge speaks the agent API version that adds
system-wide numbers creates, reads and writes threads by them, gets them back in every answer, and
references threads by them. The guidance shipped to agents tells them to name threads by these
numbers, and, outside Agention, to say that the number is an Agention thread's, since a bare `#123`
in a pull request or issue on GitHub names that repository's issue.

**N9. A session still reaches only its own threads.** Whatever number an agent sends, it reaches
only its own session's threads. The number of another session's thread is answered exactly as a
number never given is, so an agent learns nothing about other threads from trying numbers.

**N10. References stay within the session.** A message still references only threads of its own
session, now by their system-wide numbers.

### The rest of the system

**N11. The operator API** addresses and returns threads by their system-wide numbers. The change in
what its thread numbers mean lands in place on its current version, marked breaking, as ADR 0005
allows before 1.0.

**N12. The audit log** names threads and messages by their system-wide numbers in what it records
from this change on. What it recorded before stays as recorded.

### Engineering

**E1. Compatibility with released bridges.** A bridge released before this change keeps working
against the new server unchanged: it sends and receives per-session numbers exactly as today,
references included. The agent API's version says what changed, as the contributing guide requires,
and the compatibility suite covers a released bridge whose session's numbers differ from the
system-wide ones.

**E2. Nothing lost in the move.** Threads keep their messages, marks, references, files, and settled
state; an unsent draft in the operator's browser stays with its thread; and saved views and
notification settings work as before.

**E3. Tests** cover N1 and N2 (numbering and the migration of existing threads), N9's answer for
another session's number, N10, N7's old addresses, E1 with differing numbers, and the operator API;
browser tests cover N4's forms, N5's addresses, and N6.

## Out of scope

- **Linking numbers written in text.** A `#123` typed in a message stays text. Agents write `#209`
  for pull requests all the time, so linking every `#` number would link the wrong things; links
  between threads come from references (N10).
- **References across sessions**, including an agent's other sessions.
- **Numbers for asks across the system.** An ask is named within its thread, such as ask 2 of
  `#123`.
- **Deleting threads**, a separate question; N1 only makes sure a number would never be reused.

## Definition of done

- The requirements above hold on `main`, each shown by tests at the levels E3 names.
- The operator sees `#123` and `#123.4` everywhere a thread or message is named, opens a thread by
  typing its number, and old addresses and notifications still open their threads.
- An agent on the new bridge names threads by system-wide numbers; a released bridge works
  unchanged.
- The permanent docs (the operator guide, `docs/web-ui.md`, `docs/architecture.md`,
  `docs/operator-api.md` and the operator API's description, `SECURITY.md`, the review checklist,
  `CONTRIBUTING.md` "The agent API", and the guidance shipped to agents) describe system-wide
  numbers with no reference to this SDD, and a decision record says why threads are numbered across
  the system.
- Gates and CI pass, and the effort ships in a release.

## Open questions

Asked in Agention, each with a recommended answer; the answers become rulings below.

1. **Show a thread's old per-session number anywhere?** Recommended: no. Old addresses still open
   their threads (N7), and a released bridge keeps telling its agent per-session numbers only until
   its plugin updates. The alternative shows it small in the thread's head, such as "was thread 19
   of builder/main".
2. **Agents see the system-wide count.** An agent seeing `#880` and then `#900` learns that twenty
   threads were created in between, across all sessions, though nothing about them (N9).
   Recommended: accept it, since naming threads by one number is the point. The alternative keeps
   agents on per-session numbers, which leaves the operator's problem unsolved for everything agents
   say.

## Operator rulings

None yet.
