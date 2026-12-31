# 10. Threads are numbered across the system

Date: 2026-11-29

## Status

Accepted. Narrows "The version is in the path" in the Decision of
[ADR 0003](0003-operator-api-keys.md): a new version of the operator API may take the old one's
place, rather than be served beside it, by a maintainer's decision. The operator API is no longer
served ([ADR 0011](0011-actors-and-the-general-api.md)), so what this ADR says of its versions no
longer applies; the numbering stands on the general API. The 30 days of "Old things keep working"
are over: the web UI reads no per-session address, draft, or notification, and a push carries none
of the fields older service workers read, and the usage skill no longer tells agents to list their
threads again after an update.

## Context

A thread's number counted from 1 within its session, so "thread 20" named a thread only together
with its agent and session. Agents mention thread numbers in their terminals, in pull requests, and
in other threads, and the operator, reading one, had to know or guess which session it belonged to
before opening it. With dozens of sessions, every session had a thread 20.

Every thread already had a number unique across the system: its id, which SQLite gives as one more
than the largest, so in the order threads are created, and which never changes. Threads cannot be
deleted, since each is created with its first message and messages are append-only, so no id is ever
given to another thread.

Released bridges and the operator's programs named threads by their per-session numbers. A number
from before the change read as a system-wide one would reach a different thread, silently.

## Decision

- **The number is the thread's id.** A thread is `#123` and a message `#123.4`: its thread's number,
  a dot, and its own number within the thread. Existing threads keep the numbers their ids already
  were; nothing is renumbered and no column is added.
- **Names of their own.** A thread object carries its number as `id`; a field pointing at a thread,
  a reference's or a write result's, is `thread_id`; a thread's routes are `/t/:id`, on every mount
  and in the web UI, where `/t/123.4` opens the thread at that message.
- **One step resolves and authorizes.** The store reads a thread by its id with its session and
  authorizes that session before reading any of its content, so another session's number answers
  exactly as a number never given does. Agents can tell from the numbers they see how many threads
  were created between them, across all sessions, which `SECURITY.md` records.
- **The per-session number stays inside the database.** New threads still get one, since removing
  the column would rebuild the table. Stored references and write digests keep recording it, so one
  stored form serves old and new messages and a write retried across the upgrade with its request id
  keeps its original answer; the store translates at one write site and one read site. The web UI's
  lookup of an old address, and the push payload for older service workers, are the only places it
  appears outside the store.
- **One switch, through the supported versions.** Version 9 of the agent API names threads by
  number, and is also its oldest served, so a released bridge is refused on its first call with the
  answer to update its plugin and never reaches a thread. The operator API serves version 2 alone,
  and version 1 answers `not_found`; retiring version 1 in the same release, rather than serving it
  beside version 2 for a while, is the maintainer's decision, which narrows ADR 0003 as Status says.
- **Old things keep working where they cannot be refused, for 30 days.** Addresses the web UI gave
  before open their thread through a lookup on the web mount; a notification an older service worker
  shows still opens its thread; and drafts kept in the browser under per-session keys move to their
  thread's id. The first release more than 30 days after this one removes every reader of the old
  format, so the server does not accept it indefinitely: an old address is then not found, and a
  draft not yet moved is gone. The code keeps those readers in modules removed whole.

## Consequences

- The operator finds any thread from its number alone, and the operator's search for `#123` keeps
  that thread beside those mentioning it.
- Every agent host must update its plugin with the server; an older bridge is refused until it does.
  Operator API programs need the new version's names. Web UI pages left open across the upgrade
  reach no thread until reloaded.
- A bare `#123` outside Agention names an issue on GitHub, so agents write "Agention thread #123"
  there.
- An agent whose plugin updates mid-conversation may still send a per-session number it remembers;
  it reaches only its own session's threads, and the usage skill tells agents to list their threads
  again after an update.

## Alternatives considered

- **A new system-wide column, renumbering every thread.** It would change numbers the operator has
  already seen and add a column for what the id already is.
- **System-wide numbers beside per-session ones in one version** of each API, which the operator
  first chose for the operator API. Two kinds of address in one version keep the risk that a number
  is read as the other kind, and keep the compatibility machinery; with two known users, the
  operator chose the one switch instead.
- **Showing the old per-session number beside the new one.** It would keep two numbers in front of
  the operator; old addresses redirect instead, and the old number is shown nowhere.
