# 26. Delivery until acknowledged

Date: 2026-12-22

## Status

Accepted. Adds version 14 of the general API under
[ADR 0013](0013-general-api-versions-change-only-between-releases.md), and gives API keys
([ADR 0003](0003-operator-api-keys.md)) deliveries of their own. Amends
[ADR 0022](0022-a-write-reads-only-as-far-as-its-writer-read.md): from version 14 on, a message
without `read_through` reads only the asks it answers, and the bridge states the field.

Amended by [ADR 0027](0027-agents-wait-with-the-command-line-client.md): the bridge no longer states
the field, and a session's own message does not wake its wait.

## Context

A program waiting with an API key was told of the threads the operator had not read, past a position
the program kept. It lost messages in two ways. The operator reading a thread in the web UI took its
messages from every program that had not asked yet. And a program that passed the position back,
then crashed before it handled what it was sent, was never told of it again. Marking a thread read,
the only way to say a message was handled, told the operator and the agent that the operator had
read what only a program had, and two programs shared that one mark. Writing raised it too, so
replying to one message marked every message before the reply read.

The operator ruled that a client seeing a message must never count as having handled it: the client
acknowledges what it has handled, and that must be easy.

## Decision

- **Deliveries are an operation of their own,** `GET /api/deliveries`, one for a key and a session.
  It answers the messages themselves, each time until the client acknowledges them. Delivering
  writes nothing. Delivery is at least once.
- **Each API key acknowledges for itself,** by thread, apart from the operator's read mark and every
  other key's. A key starts at the latest message when it is created, and one from before at the
  latest when the server is upgraded, so none starts with the whole history.
- **A session's acknowledgment is its read mark,** which already is its own and which the operator
  already sees. So whatever raises that mark acknowledges: marking read, archiving, which counts as
  reading, and a message stating `read_through`.
- **Writing acknowledges nothing by itself.** From version 14 on, a message without `read_through`
  raises its writer's read mark only for the asks it answers. One stating its `seen_through` as
  `read_through` has read everything, since a stale write is refused, and reads through itself too;
  the bridge states that for its agent, so its tools work as they did. An older version's, and the
  web UI's, read as before. Two writes still read: starting a thread reads its own first message,
  and declining, reading, and archiving a thread does what its name says.
- **Acknowledging needs only `threads:read`.** A key's changes that key's own record of delivery and
  nothing anyone else sees, and a program that only watches must not need the power to write as the
  operator. A session raises only its own mark by it.
- **Acknowledging records no audit event,** as marking read records none: it changes no content and
  nobody's access, and a program does it for every message it handles.
- **It leaves an idle session idle,** unlike marking read, since a session acknowledges as it goes
  on waiting.
- **A key stating version 14 is refused `GET /api/wait`,** which goes by the operator's read mark
  and would lose it messages, and is told of deliveries. Older versions, sessions and the web UI
  keep their waits.

## Consequences

- A program moves to version 14 by waiting at deliveries and acknowledging what it handles; one that
  does not is answered the same messages at once on every call.
- A program that leaves a message unacknowledged gets it first in every answer, at once, so it
  cannot put one aside and block for the next. It records what it puts aside itself, then
  acknowledges it.
- A key created before the upgrade that holds `threads:read` can acknowledge too: the scope grants
  one thing more than it did, which reaches nothing but the key's own record.
- The server keeps a row for each thread a key has acknowledged, until the key is deleted.

## Alternatives considered

- **Options on the two waits.** Each would have answered in two ways, with a position or until
  acknowledged, by its caller, version and query, and a position passed to the wrong one would skip
  messages.
- **One position for each key.** Simpler, but a program waiting on one thread could acknowledge it
  only by skipping every other.
- **Delivery that marks messages handled, or a lease that returns them after a time.** The first
  loses what a crash interrupts. The second needs a time to guess, and hides messages from a program
  that restarted at once.
- **The operator's read mark, shared.** It loses a message to whichever reader comes second, and
  tells agents the operator read what a program did.
- **Acknowledging under `threads:write`, as marking read.** It would keep every read scope free of
  writes, but a program could wait in a loop only by holding the scope that answers asks and directs
  agents as the operator.
