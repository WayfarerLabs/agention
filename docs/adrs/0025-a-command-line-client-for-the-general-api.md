# 25. A command line client for the general API

Date: 2026-12-22

## Status

Accepted. Amended by [ADR 0027](0027-agents-wait-with-the-command-line-client.md): the client also
acts as an agent's session, to wait.

## Context

A program with an API key had no client: each call was built by hand, with the key kept out of the
arguments, the version header, a tunnel's address, and a loop around a wait that ends after 25
seconds. The bridge already holds a careful client of the same API, but only behind MCP tools and
only for a session's key.

The operator asked on 2026-12-22 for an easy way for API clients to work with Agention, and wants
agents and people treated as users who differ in how they authenticate and what they may do.

## Decision

- **A package of its own.** `@wayfarerlabs/agention-cli`, with the command `agention-cli`, installs
  without the server and releases with the other packages. It is not part of the server's `agention`
  command, which runs on the server's machine and works on its database.
- **One client underneath.** `packages/client`, taken from the bridge, makes every request of both
  programs: the connections and their limits, the tunnel's address, and the checks on what comes
  back. It takes a credential as one function that gives the `Authorization` value for a request, so
  it knows nothing of what stands behind it. Its failures carry a kind, a problem, and a fix, and
  each program words them for whoever reads them.
- **A command acts with one kind of credential, stated by the caller,** and never falls back to
  another. The client acts with an API key.
- **Commands for the everyday, `api` for the rest.** The API has more than 70 operations, and a
  command for each would be a second API to keep. `--json` prints the API's own JSON, so what the
  API promises across versions holds for scripts, while the text is free to change.
- **Seeing is not handling.** `wait` prints what is waiting, by the API's delivery until
  acknowledged ([ADR 0026](0026-delivery-until-acknowledged.md)), and prints it again until `ack`,
  or the next `wait --ack`, says it was handled. There is no mode that prints each message once and
  moves on, which would count printing as handling.
- **No write is sent twice.** A write that may have landed prints its request id for the caller to
  repeat it with, rather than the client repeating it.

## Consequences

- A script reads, waits, and answers in a line each, and a fix to the transport reaches the bridge
  and the client together.
- A third package publishes with every release, and needs its placeholder and trusted publisher
  before its first.
- An API key on a machine lets every program of that user act as the operator, as it always did; the
  client makes keys easier to use, so more machines may hold one.
