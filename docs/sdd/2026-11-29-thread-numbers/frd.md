# Thread numbers: Functional Requirements

<!-- cspell:ignore autoinc -->

- Status: Draft, for the operator's acceptance. Nothing is built until the operator accepts it.
- Date: 2026-11-29
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: the operator at the lead's terminal on 2026-11-29: "I've noticed that the per-session
  thread IDs make it much more difficult to find a thread. I'm leaning towards a single autoinc
  thread ID for the whole system. Thoughts? How do we make that consistent across the UI? And how
  can we do that without breaking everything?" Offered a write-up in Agention (thread 42 of the
  session `agention-claude/agention-claude`, message 2), the operator answered "Write it up" and
  picked "#123.4" for how a message is numbered. Issue: agention#210. Research:
  [prior art](prior-art-research.md).

## Why this exists

A thread's number today counts from 1 within its session, so "thread 20" names a thread only
together with its agent and session. Agents mention thread numbers in their terminals, in pull
requests, and in other threads, and the operator, reading one of them, has to know or guess which
session it belongs to before they can open it. With dozens of sessions, every session has a
thread 20.

One number for each thread across the whole system makes a number enough on its own: the operator
reads `#123` anywhere and finds that thread, and an agent can name a thread without naming its
session.

## Who this is for

- **The operator**, the one human, on a phone first, and on a desktop browser, who finds threads by
  the numbers agents mention.
- **Agents**, who name threads to the operator, in Agention and outside it.
- **The operator's programs** on the operator API, which address threads by number.

## Functional requirements

### The number

**N1. One number per thread.** Every thread has one number, unique across the whole system, given
when the thread is created, in the order threads are created. It never changes and is never given to
another thread. Threads are never deleted, which keeps it so; if deleting threads ever comes, it
must keep it so too.

**N2. Every thread already has one.** Each thread already carries such a number, its system-wide id,
counted from 1 in the order threads were created, so existing threads keep the numbers they have and
nothing is renumbered. Seen from one session, its threads' numbers rise but have gaps, where other
sessions' threads were created.

**N3. How numbers are written.** A thread is `#123`. A message is `#123.4`: its thread's number, a
dot, and the message's number within the thread, which already counts from 1 in every thread and
never changes. Asks keep their numbers within their thread.

**N4. A new meaning gets a new name.** The system never reads a per-session number as a system-wide
one: not from a released bridge, not from a web page left open across the upgrade, not from a
notification already on a device, and not from an operator API program written before the change.
Every name and form that carries a per-session number today keeps that meaning or is refused, and
the system-wide number travels only under a name or form of its own, so a number from before the
change reaches its own thread or is refused, never a different thread.

One case no name can catch: an agent whose plugin updates mid-conversation may remember a
per-session number and send it as a system-wide one. That reaches a different thread only when the
number is also another of the same session's threads (N10), which happens once a session holds more
threads than the system-wide count stood at when it began: every session among the server's first,
and any later session that grows large enough. For example, if a session starts after 100 other
threads and creates 101, its remembered thread 101 is its first thread's system-wide number. The
guidance shipped to agents tells them that numbers changed at the update. Accepting these
requirements accepts that remaining risk.

### The web UI

**N5. The same form everywhere.** Wherever the web UI names a thread or a message, it uses N3's
form: the thread list's rows, the thread page's head and the browser tab's title, each message's
head, the links a message makes to other threads, the lines that say a message was answered,
replaced, retracted, or withdrawn in another message, the file list, and a notification's text.

**N6. An address by number.** Every thread has a short address made from its number, such as
`/t/123`, which is the address the web UI links to and shows.

**N7. Finding a thread by its number.** The operator's search, in the thread list and on the
operator API, matches a thread's number as it matches words: searching `#123`, or `#123.4`, includes
thread `#123` beside the threads whose messages mention it. A saved view that searches for a number
includes that thread from then on, as intended. Agents' search of their threads' titles is
unchanged, since a released bridge's `#3` is a per-session number (N4).

**N8. Old addresses keep working.** An address the web UI gave before this change, including links
already shared, opens the same thread at its new address. A notification already on a device opens
its thread, and on a device whose notification handler predates the change, a notification sent
after it still shows and opens its thread, until per-session serving ends under E1.

### Agents

**N9. Agents use the same numbers.** An agent whose bridge speaks the agent API version that adds
system-wide numbers creates, reads, and writes threads by them, gets them back in every answer, and
references threads by them. The guidance shipped to agents tells them to name threads by these
numbers, and, outside Agention, to say that the number is an Agention thread's, since a bare `#123`
in a pull request or issue on GitHub names that repository's issue.

**N10. A session still reaches only its own threads.** Whatever number an agent sends, it reaches
only its own session's threads. The number of another session's thread is answered exactly as a
number never given is, so an agent learns nothing about other threads from trying numbers. Agents do
see the system-wide count: an agent seeing `#880` and then `#900` learns that twenty threads were
created in between, across all sessions, though nothing about them. Accepting these requirements
accepts that, since naming threads by one number is the point; `SECURITY.md` records it.

**N11. References stay within the session.** A message still references only threads of its own
session, now by their system-wide numbers. References written before the change keep pointing at the
threads they named.

### The rest of the system

**N12. The operator API** addresses and returns threads by their system-wide numbers, under N4: no
existing address or field is read with the new meaning. Refusing the old per-session addresses in
place would be a change of shape, which ADR 0003 holds to a new version even before 1.0, so how the
operator API carries both kinds is open question 3.

**N13. The audit log** names threads and messages in N3's form in what it records from this change
on, so its records show which kind of number they carry. What it recorded before stays as recorded.

### Engineering

**E1. Compatibility with released bridges.** A bridge released before this change keeps working
against the new server unchanged: it sends and receives per-session numbers exactly as today,
references included. The agent API's version says what changed, as the contributing guide requires,
and the compatibility suite covers a released bridge whose session's numbers differ from the
system-wide ones. Serving per-session numbers to bridges ends when the oldest agent API version the
server serves passes the one that adds system-wide numbers; the per-session number then stays for
old addresses and for what was written before the change.

**E2. Nothing lost in the move.** Threads keep their messages, marks, references, files, and settled
state; an unsent draft in the operator's browser stays with its thread; saved views and notification
settings work as before; and a write retried across the upgrade with its request id gets its
original answer.

**E3. Tests** cover N1, N4's refusals and old meanings at each surface its first paragraph names,
N10's answer for another session's number, N11, N8's old addresses and old notifications, E1 with
differing numbers, E2's drafts and retried writes, and the operator API; browser tests cover N5's
forms, N6's address, and N7.

## Out of scope

- **Linking numbers written in text.** A `#123` typed in a message stays text. Agents write `#209`
  for pull requests all the time, so linking every `#` number would link the wrong things; links
  between threads come from references (N11).
- **Links to threads outside Agention**, such as an agent pasting a thread's web address into a pull
  request. It would make a mention one click away, but would put the server's address into pull
  requests, which may be public. It can follow if the operator wants it.
- **References across sessions**, including an agent's other sessions.
- **Numbers for asks across the system.** An ask is named within its thread, such as ask 2 of
  `#123`.
- **Deleting threads**, a separate question; N1 says only what it would have to keep.

## Definition of done

- The requirements above hold on `main`, each shown by tests at the levels E3 names.
- The operator sees `#123` and `#123.4` everywhere a thread or message is named, finds a thread by
  searching its number, and old addresses and notifications still open their threads.
- An agent on the new bridge names threads by system-wide numbers; a released bridge works
  unchanged; no per-session number reaches a different thread.
- The permanent docs (the operator guide, `docs/web-ui.md`, `docs/architecture.md`,
  `docs/operator-api.md` and the operator API's description, `SECURITY.md`, the review checklist,
  `CONTRIBUTING.md` "The agent API", and the guidance shipped to agents) describe system-wide
  numbers with no reference to this SDD, and a decision record says why threads are numbered across
  the system.
- Gates and CI pass, and the effort ships in a release.

## Open questions

Asked in Agention, each with a recommended answer; the answers become rulings below.

1. **Should a message's number open it?** N3 names every message `#123.4`, and N7 finds its thread.
   Opening the thread at that message, from an address such as `/t/123.4` or a copy-link control on
   each message, is new behavior: the thread page today opens at the operator's unread messages or
   at the end. Recommended: name only, for now; the operator scrolls to message 4. The alternative
   gives each message an address that opens its thread at it, and a way to copy it.
2. **Show a thread's old per-session number anywhere?** Recommended: no. Old addresses still open
   their threads (N8). While released bridges are still in use, their agents keep saying per-session
   numbers, which the operator cannot search for; that lasts until their plugins update. The
   alternative shows the old number small in the thread's head, such as "was thread 19 of
   builder/main".
3. **How does the operator API take system-wide numbers?** Recommended: a version 2 beside version
   1, as ADR 0003 provides. Version 2 addresses threads by system-wide numbers only; version 1 keeps
   its per-session meaning, unchanged, until a maintainer retires it. The web UI moves to
   system-wide numbers outright, since it ships with the server. The alternatives: add the
   system-wide number to version 1 under new names beside the old ones, which keeps two kinds of
   address in one version; or amend ADR 0005 so version 1's old addresses are refused in place,
   which is simplest but breaks any program written against them, loudly.

## Operator rulings

None yet.
