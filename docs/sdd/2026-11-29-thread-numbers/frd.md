# Thread numbers: Functional Requirements

<!-- cspell:ignore autoinc cutover -->

- Status: Accepted by the operator on 2026-11-29, with the rulings recorded under
  [Operator rulings](#operator-rulings-2026-11-29-onward).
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
change reaches its own thread or is refused, never a different thread. Under ruling 4, a released
bridge and an operator API program written before the change are refused outright.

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
`/t/123`, and every message one that opens its thread at that message, such as `/t/123.4`; these are
the addresses the web UI links to and shows. Each message offers a way to copy its address (ruling
1).

**N7. Finding a thread by its number.** The operator's search, in the thread list and on the
operator API, matches a thread's number as it matches words: searching `#123`, or `#123.4`, includes
thread `#123` beside the threads whose messages mention it. A saved view that searches for a number
includes that thread from then on, as intended. Agents' search of their threads' titles is
unchanged.

**N8. Old addresses keep working for 30 days.** An address the web UI gave before this change,
including links already shared, opens the same thread at its new address. A notification already on
a device opens its thread, and on a device whose notification handler predates the change, a
notification sent after it still shows and opens its thread. A draft the browser kept under an old
key moves to its thread. All of it holds until the first release more than 30 days after this one,
which removes every reader of the old format (ruling 8); after it, an old address shows the web UI's
Not found page, and a draft not yet moved is gone.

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

**N12. The operator API** addresses and returns threads by their system-wide numbers in a new
version, served alone: the server no longer serves the version that carries per-session numbers, so
a program written for it fails loudly rather than reaching a different thread (N4, rulings 4 and 6).
The system-wide numbers come under names of their own.

**N13. The audit log** names threads and messages in N3's form in what it records from this change
on, so its records show which kind of number they carry. What it recorded before stays as recorded.

### Engineering

**E1. Released bridges are refused plainly.** The server serves only the agent API version that adds
system-wide numbers, as its oldest too, so a bridge released before this change is refused on its
first call with the answer that tells its agent to update its plugin, and never reaches a thread
(ruling 4). The agent API's version says what changed, as the contributing guide requires. The
release notes tell operators to update the plugin on every agent host along with the server. The
per-session number stays only inside the database (ruling 5): it is still given to each new thread,
since removing it would rebuild the threads table, and the database uses it to resolve old addresses
until the cleanup release (N8, ruling 8) and where stored references and write digests have always
recorded a thread. Nothing either API answers or accepts carries it, apart from the web UI's lookup
of an old address and what older service workers read in a notification, both until that release.

**E2. Nothing lost in the move.** Threads keep their messages, marks, references, files, and settled
state; an unsent draft in the operator's browser stays with its thread, once moved (N8); saved views
and notification settings work as before; and a write retried across the upgrade with its request id
gets its original answer.

**E3. Tests** cover N1, N4's refusals and old meanings at each surface its first paragraph names,
N10's answer for another session's number, N11, N8's old addresses and old notifications, E1's
refusal of a released bridge, E2's drafts and retried writes, and the operator API; browser tests
cover N5's forms, N6's addresses and copying them, and N7.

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
  searching its number, opens and copies a message's address, and old addresses and notifications
  still open their threads.
- An agent on the new bridge names threads by system-wide numbers; a released bridge is refused with
  the answer to update its plugin; no per-session number reaches a different thread.
- The permanent docs (the operator guide, `docs/web-ui.md`, `docs/architecture.md`,
  `docs/operator-api.md` and the operator API's description, `SECURITY.md`, the review checklist,
  `CONTRIBUTING.md` "The agent API", and the guidance shipped to agents) describe system-wide
  numbers with no reference to this SDD, and a decision record says why threads are numbered across
  the system.
- Gates and CI pass, and the effort ships in a release.

## Operator rulings, 2026-11-29 onward

Answered in Agention on 2026-11-29 (thread 42 of `agention-claude/agention-claude`, message 6,
2026-11-29T19:05Z). The operator answered "Accept" to "Accept the system-wide thread numbers
requirements (PR #211), with the answers you give below?", and answered the three questions the
draft asked:

1. "Q1: should a message's number open the thread at that message?": "Open at the message",
   described as "/t/123.4 opens the thread at it, with a copy-link control on each message. New page
   behavior." (N6)
2. "Q2: show a thread's old per-session number anywhere?": "No (Recommended)", described as "Old
   addresses still redirect. Agents on old bridges keep saying old numbers until their plugins
   update." The old per-session number is shown nowhere.
3. "Q3: how should the operator API take system-wide numbers?": "Add to version 1", described as
   "New names beside the old ones in v1: two kinds of address in one version." Replaced by ruling 4.

Answered in Agention on 2026-11-29 (thread 42 of `agention-claude/agention-claude`). After the
acceptance, the operator wrote (message 8, 2026-11-29T19:06Z): "And honestly, if it's much easier to
just do a hard cutover on the API question, we should consider that. There are only two users that I
know of (myself included)." Told that a cutover pays off only if it includes the agent API, the
operator answered (message 10, 2026-11-29T20:20Z):

**4.** "Cut over hard to system-wide numbers?": "Both APIs (Recommended)", described as "Server
accepts only the new agent API version; old plugins are refused until updated; operator API changes
in place. Drops the compatibility machinery." This replaces ruling 3. (N12, E1)

Answered in Agention on 2026-11-29 (thread 42 of `agention-claude/agention-claude`, message 15,
2026-11-29T21:07Z), after review of the HLA:

**5.** "Confirm the requirements as rewritten for the hard cutover (N4, N8, N12, E1, E3, done), with
E1's clarification?": "Confirmed", described as "They reflect ruling 4." The clarification: the
per-session number stays only inside the database. (E1)

**6.** "Operator API cutover: serve only a new version 2, or change version 1 in place?": "Only
version 2 (Recommended)", described as "Existing versions mechanism; v1 no longer served; no rule
exception." The operator added: "Yeah, we about to get rid of the entire agents API, so let's just
go with v2 for this release to leverage the existing mechanism." This replaces ruling 4's "operator
API changes in place". (N12)

Answered in Agention on 2026-11-30 (thread 42 of `agention-claude/agention-claude`, message 20,
2026-11-30T00:00Z), after the operator pointed at the actor API design (agention#213), which also
starts an API at version 9:

**7.** "Thread numbers and the actor API (PR 213): ship thread numbers first, combine, or same
release?": "Thread numbers first (Recommended)", described as "Build #211 now; actor API starts at
version 10 on system-wide numbers." This effort ships on its own, before the actor API.

Asked at the session's terminal on 2026-11-30, after a message from the actor API's lead on #211
relayed the operator's answer in that effort's thread ("Remove after 30 days"), the operator said:

**8.** "I really don't want to be stuck accepting the old resource format indefinitely. Can we do it
in such a way that it can be cleanly removed in 30 days?" Every reader of the old format (the
old-address lookup and route, the draft move and old draft keys, and the old notification and
window-message shapes) goes in the first release more than 30 days after this one, and the code is
shaped so that removing it is mostly deleting it. This replaces N8's open-ended old addresses, and
limits E1's old-address lookup and E2's draft move to the same 30 days. (N8, E1, E2)
