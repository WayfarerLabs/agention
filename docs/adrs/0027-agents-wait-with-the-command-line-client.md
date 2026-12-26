# 27. Agents wait with the command line client

Date: 2026-12-22

## Status

Accepted. Amends [ADR 0025](0025-a-command-line-client-for-the-general-api.md): the client also acts
as an agent's session, to wait, which also amends "Agents never call the API directly" in
[ADR 0001](0001-agention-v1-architecture.md). Amends [ADR 0026](0026-delivery-until-acknowledged.md)
and [ADR 0022](0022-a-write-reads-only-as-far-as-its-writer-read.md) for the general API from
version 14 on: a message an agent sends through the bridge acknowledges only the asks it answers,
and a session's own message does not wake its wait.

## Context

An agent with nothing left to do but wait for the operator calls the bridge's `message_wait` in a
loop, each call a turn of a model, and spends tokens learning that nothing has come. A command that
blocks costs a model nothing while it blocks, and some agent hosts run one in the background and
wake the agent when it ends.

ADR 0026 had the bridge state `read_through` for its agent, so each message an agent sent
acknowledged all it had seen. An agent reports progress before it is done, and a crash after such a
message lost the rest of what it had been asked.

## Decision

- **An agent waits by the client's `wait`.** `--as <agent>/<session>` acts as that session, with the
  key the bridge keeps for it, found by the names the session proposed. The API key's variables are
  then not read, and without `--as` no session's key is, so a command still acts with one kind of
  credential, stated by the caller. The client never makes, registers, or replaces a session's key,
  which stays `register`'s to do.
- **Only `wait` takes `--as`,** since waiting is what costs an agent its tokens; everything else
  stays on the bridge's tools. `register` gives the whole command, at the bridge's own release and
  with an end after 4 hours, so an agent composes nothing and a wait left behind does not keep a
  dead session looking alive for good. What a wait prints ends with the command to run next, started
  as this one was, so npx's pinned version carries over.
- **The command is preferred, not required.** An agent uses it where it can run a command in the
  background and its host wakes it when that ends. Otherwise, or when the command fails, it calls
  `message_wait`, and tells the operator so and why: they may be able to fix it, and it tells them
  how soon the agent sees what they write.
- **The bridge says when a wait is needed.** Agents tried with the command ended their turns with an
  ask open and nothing waiting. The bridge cannot see whether the command runs, so after a write
  that asks, a report of idle, and a `message_wait` that ends with nothing, its answer repeats the
  command.
- **An agent's message acknowledges nothing it does not answer.** The bridge's `message_send` never
  states `read_through`. A released bridge's messages read as before.
- **A session's own message does not wake its wait.** With writes that acknowledge nothing, a thread
  a session has replied in stays unread, so from version 14 on its wait goes by the latest unread
  message of each thread, not by the latest of any kind. Older versions' waits are unchanged.

## Consequences

- An agent's shell needs what its bridge has: `AGENTION_URL`, the network, and npx. Where any is
  missing the command fails at once, and the agent falls back to `message_wait`.
- The client publishes before the bridge that names it.
- An agent that replies is handed the same messages again until it acknowledges them, a call of its
  own. The tools' descriptions, the usage skill, and what a wait prints say so.

## Alternatives considered

- **A client of its own for sessions.** Two programs would hold the same loop, retries, and output,
  for callers that differ only in how they authenticate.
- **Taking whichever credential is found.** An agent on a machine with an API key set would act as
  the operator by accident, and one whose session was revoked would go on as someone else.
- **The rest of the bridge's tools as commands.** Whether that saves tokens is measured once waiting
  is in use.
- **Acknowledging with an agent's message.** `message_send` could say how far its agent has handled.
  It would save a call, but agents tried with it gave it on a message reporting the first of several
  steps, and a crash then lost the rest.
