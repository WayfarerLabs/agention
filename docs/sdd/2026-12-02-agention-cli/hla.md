# Agention CLI: High-Level Architecture

- Status: with the [FRD](frd.md)
- Date: 2026-12-02, rewritten 2026-12-22
- Builds on: the general API (`docs/operator-api.md`) and the bridge's client of it
  (`docs/architecture.md` "Agent bridge")

## Shape

```text
packages/client   the general API's client: transport, tunnel, credentials, session key files
  ^         ^
  |         |
apps/bridge  apps/cli
MCP tools    agention-cli
```

- **`packages/client`** is a new private workspace, extracted from `apps/bridge/src`: `GeneralApi`,
  the connect address, and the settings both read, and in P2 the session's key file. The bridge
  keeps the MCP tools, registration, answer fitting, and the status reminder. Each published package
  bundles it, as they bundle `packages/api`.
- **`apps/cli`** is the published `@wayfarerlabs/agention-cli`, a thin layer: parse arguments, call
  the client, render the answer.

## Credentials

`GeneralApi` takes a credential that gives the `Authorization` value for one request, instead of a
session's key. There are two: an API key, whose value never changes, and a session's key, which
signs a token for that request's method and path as the bridge does today.

The command line picks one before anything is sent. `--as` selects the session's key file and never
looks at the API key's variables; its absence selects the API key and never looks for a key file.
There is no path from one to the other (FRD K2).

`--as` takes the names the session registered with, which select its key file. The operator may have
granted others, so the client asks for the registration's state first, as the bridge does, and acts
in the names granted. That request registers a key the server does not know, as the bridge's own
check does; the client never creates or replaces a key.

A key file for an API key obeys the private-file rule of `packages/private-files`.

## Errors

The bridge words its failures for an agent whose operator must be told; the client is run by whoever
holds the credential. `packages/client` therefore raises failures that carry their kind, what went
wrong, and what fixes it, and each application words the sentence around them. The bridge's messages
keep their meaning.

## Commands

| Command                   | Does                                                               |
| ------------------------- | ------------------------------------------------------------------ |
| `sessions`                | Lists sessions                                                     |
| `threads`                 | Lists threads, by agent, session, status, unread, or search        |
| `thread <id>`             | Shows a thread, or its messages after one with `--after`           |
| `wait`                    | Delivers messages: `--ack`, `--thread`, `--timeout`                |
| `start <agent>/<session>` | Starts a thread, with `--attach` for files                         |
| `send <id>`               | Sends a message, with `--attach` for files                         |
| `answer <id>`             | Answers one ask, by suggested answers' numbers, own words, or both |
| `decline <id>`            | Declines one ask                                                   |
| `ack <thread>:<seq>...`   | Acknowledges what a wait delivered                                 |
| `read <id>`               | Marks a thread read, as the operator                               |
| `archive <id>`            | Archives a thread through a message                                |
| `download <id>`           | Saves a message's file                                             |
| `api <method> <path>`     | Calls any other JSON operation                                     |

Suggested answers keep the API's numbers, from 0, so text, JSON, and the command agree.

A write carries a request id, made for it or given with `--request-id`, and the client never sends
one again by itself. When the outcome is unknown it prints the id to repeat the command with. A
repeat that attaches files uploads them again, so the server sees a different write and refuses it
as `request_id_conflict`; the client then says the earlier one probably landed.

## Delivery and acknowledgment

Delivery is at least once. The server keeps, for each API key, how far it has acknowledged each
thread, and hands out a message on every wait until then. Nothing about it is kept by the client.

**Version 14 of the general API** adds:

- **`GET /api/deliveries`**, one long poll for a key and a session alike. It answers threads, each
  with its waiting messages and `ack`, the last message the answer holds of it, and `more` when
  others wait. Messages come oldest first across threads, up to a bound on their number and bytes.
  One request replaces one for each thread, and a crash cannot fall between them. `thread_id` waits
  on one thread.
- **Acknowledgments by key.** A key holds a starting position, the latest message when it was
  created or the server was upgraded, and a mark for each thread it has acknowledged. What waits for
  it is live messages from others past both, whatever the operator has read or archived. What waits
  for a session is what it has not read.
- **`POST /api/acks`**, for a key or a session: threads, each with the message acknowledged through.
  All or none are recorded, a mark only rises, and one past the thread's latest message is refused.
  For a session this raises its read mark. It takes `threads:read`, since for a key it changes only
  the key's own record, so a program that only watches needs no power to write.
- **Writes that acknowledge nothing.** From this version a write without `read_through` raises no
  read mark, beyond the asks it answers. The bridge states `read_through` to keep its tools as they
  are until P2.

`GET /api/wait` and a session's own wait stay as they are for the versions that have them. A key
stating version 14 is refused the first, which goes by the operator's read mark, and pointed at
deliveries.

**The client** prints beside each thread the argument that acknowledges it, `432:7`.
`ack 432:7 455:3` records several, and `wait --ack 432:7 --ack 455:3` records them and then waits,
so a loop is one command. The acknowledgment comes first, and its failure ends the command before it
waits, so nothing is taken as acknowledged that was not.

`seen_through` says what a writer has seen, to refuse a stale write, and never stands for having
handled it.

## Waiting

One loop over `GET /api/deliveries` serves both kinds of credential.

- Each request asks for the longest wait the server allows within the time left, and an empty answer
  is followed by the next, until something arrives or the time runs out.
- The first request asks for no wait, so a wrong address fails at once and a long poll is never the
  first contact. After one has succeeded, a failure to connect, a timeout, a `5xx` answer, and
  `rate_limited` are retried with a growing, bounded delay, saying so on standard error, and tried
  once more as the time runs out. An untrusted certificate and anything else ends the wait.
- There is no mode that prints each message once and moves on: it would count printing as handling.

## Output

Text output is a rendering, free to change; `--json` is the API's answer as received, versioned as
the API is.

## Agents

`register`'s answer names
`npx -y @wayfarerlabs/agention-cli@<the bridge's version> wait --as <agent>/<session>`. The bridge
knows its version and the names, so the agent composes nothing, and a plugin update moves both
together. The packages publish together, the client first, so no bridge names a client that is not
on npm.

The command carries a `--timeout` of 4 hours. Each signed request marks the session seen, so a wait
left behind by a host that crashed would otherwise keep a dead session looking alive for good. The
skill has the agent run it again, and fall back to `message_wait` where the command cannot run, such
as a shell without the bridge's `AGENTION_URL`.

`message_wait` stays for hosts whose shell cannot reach the server, such as Codex's default sandbox,
or cannot wake the agent.

## Security

- The client adds no way in: it holds credentials the machine already holds and reaches only
  `AGENTION_URL`.
- An API key in the environment is inherited by every process started there, agents included, which
  could then act as the operator. The guide says to give the key to the one program that needs it,
  in a key file or a variable set for that command, and that a key file is still readable by every
  program of the same user account.
- Text from the server is printed with control, bidirectional, and zero-width characters shown, and
  JSON escapes those a terminal could act on (FRD O2).
- `api` refuses a path outside the general API, so a key is sent nowhere else.
- Agents choose files' names, so `download` never replaces a file unless asked.

## Testing

- The bridge's own suite, unchanged in what it asserts, and a run of its built bundle prove the
  extraction.
- The CLI's suite drives the real server in process over TLS, as the bridge's harness does: each
  command, both credentials, the two never mixing, the wait across several polls, a server lost and
  back, a credential revoked during a wait, and a retried write landing once.
- The package check packs, installs, and runs the CLI as it does the others.
- Live: the FRD's definition of done.

## Decisions

- **A call of its own, not a new meaning for the old wait.** One path would have answered in four
  shapes by caller, version, and option.
- **Acknowledgments by thread, not one position.** One position would be simpler, but a client
  waiting on one thread could then not acknowledge it without skipping every other.
- **Acknowledgments by key, not the operator's read mark.** A shared mark loses a message to
  whichever reader is second, and tells agents the operator read what only a program saw.
- **No results directory.** The earlier draft saved every answer to a file. Shell redirection does
  that for a program, and Claude Code already keeps a background command's output in a file.
- **No generated wrapper on the agent's `PATH`.** The exact command from `register` works on every
  host and needs no per-host plugin output.
- **`api` rather than a command for each operation.** The API has more than 70; the everyday ones
  get commands.
- **Not on the server's `agention` command.** An agent's plugin should not install the server.
