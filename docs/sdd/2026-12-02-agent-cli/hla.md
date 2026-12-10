# Agent CLI: High-Level Architecture

- Status: Draft, with the [FRD](frd.md).
- Date: 2026-12-02
- Builds on: the bridge on the general API (`docs/architecture.md` "Agent bridge"), the session's
  long poll ("HTTP API"), and the agent line of the separate-releases effort.

Names below assume the FRD's recommended answers: `agention-agent` (Q1), a Claude Code plugin with
commands only (Q3), and Codex on MCP (Q4). Under the other answers they read `agention-mcp`, the MCP
server kept beside the commands, and Codex's skill naming the `npx` command.

## Decisions at a glance

| Decision                 | Choice                                                                   |
| ------------------------ | ------------------------------------------------------------------------ |
| One package              | The bridge's package gains subcommands; `mcp` serves the bridge          |
| One core                 | The tools' work extracted from MCP, called by both faces                 |
| Reaching the pinned code | The Claude Code plugin's `bin/` script, a stable command name            |
| The wait                 | The session's long poll as it is, held open by the CLI across its cap    |
| A focused wait           | Filtered in the CLI from what the long poll returns; no server change    |
| Position                 | Printed by an unfiltered wait, passed back by the agent; nothing on disk |
| Output                   | A short text summary on stdout; the whole JSON in a file it names        |
| Exit codes               | 0, 1, and 2, as the bridge's command already uses                        |
| Names                    | Flags, then the bridge's variables; no record kept                       |
| The MCP bridge           | Served as today, by `agention-agent mcp` and the old `agention-mcp`      |

## One package, one core

Today each tool's work lives inside its MCP registration: `registerTools` in
`apps/bridge/src/tools.ts` defines every tool against `McpServer`, with `message_wait`'s time budget
and answer paging in its closure, and `file-tools.ts` takes its `DefineTool`. The build first
extracts that work into functions that take parsed input and return the general API's answer or a
bridge error, with MCP's answer cap (`fit.ts`) and result shape staying in the MCP face. The CLI is
the second face: each command parses its flags into the input its tool parses, calls the same
function, and renders the answer for a terminal.

Messages that name a next step name it per face: the bridge's say `message_wait`, the command line's
say `agention-agent wait` (`session.ts` and `errors.ts` word both).

`agention-agent` with no subcommand prints its help; `agention-agent mcp` serves stdio MCP as
`agention-mcp` does today, which the Codex plugin launches. Under Q1's recommended answer,
`@wayfarerlabs/agention-mcp` is not released again; plugins already released pin its last release,
which keeps working (FRD E1).

## Reaching the pinned release

The command an agent runs is the release its plugin pins (FRD K3). Claude Code puts a plugin's
`bin/` on the Bash tool's `PATH`, after the user's own entries. The generated Claude Code plugin
ships `bin/agention-agent`, a script that runs `npx -y @wayfarerlabs/agention-agent@<pinned> "$@"`,
the same pin and `npx` its MCP server uses today. A stable command name matters beyond tokens:
Claude Code asks permission per command prefix, and one allow rule, `Bash(agention-agent *)`, then
outlasts every plugin update, where a versioned `npx` command would need a new one each release. The
operator guide gives that rule, and notes that a global install of the package would shadow the
plugin's release, since `bin/` comes last.

The variables the bridge reads (`AGENTION_URL` and the rest) come from the host's environment, which
Claude Code's Bash commands inherit as its MCP server does, so the commands need no new setup.

## Waiting

The session's long poll answers at once while a thread has unread messages newer than `since`, or
for any unread message without one, and otherwise when one commits, when the credential is revoked,
or when its wait runs out at the server's cap of 25 seconds ("HTTP API").

- **No time limit.** The CLI with no `--timeout` polls again when one ends with nothing, passing the
  position it returned, so the process blocks for as long as it takes (FRD W2). Each request is a
  fresh signed token. An error ends it, after the same delay a failed `message_wait` keeps, so a
  background wait whose server is down exits with that error rather than spinning.
- **With a time limit,** it stops at the limit and prints "nothing yet", exit 0. The skill teaches a
  limit where the host caps background commands, as Claude Code does in unattended sessions (30
  minutes by default).
- **Position (FRD W4).** An unfiltered wait's summary ends with the position its answer covers, and
  `wait --since <position>` passes it back. Without one, every unread thread returns at once.
- **Filters (FRD W3, Q2).** The answer's thread summaries carry each thread's number, topic, and
  status, so the CLI filters them itself, "my asks" matching a status of `open` or `answered`, since
  answering a thread's last open ask makes it `answered`: matching threads return; when none match,
  it polls again from the answer's position. A filtered wait prints no position and leaves `since`
  out of its saved result, so no position it gave, on screen or on disk, can make an unfiltered wait
  skip a thread it left out.
- **The messages (FRD W1).** The long poll answers with thread summaries, which say where unread
  messages are but not what they say: two opposite answers to one ask look the same there. Before it
  prints, the CLI gets each returned thread's messages after its `read_through`, as `thread_get`
  does, a page at most, marking nothing. That page is the thread's history after the mark, so it can
  hold the agent's own, replaced, or archived messages beside the unread ones; where its last
  sequence falls short of the thread's last, the summary says more follow and names the `get` that
  shows them.

The skill teaches running `agention-agent wait` in the background (Claude Code's
`run_in_background`, which has no time limit in an interactive session and wakes the agent when the
command exits), so the agent needs no waiter of its own.

## Reading and output

Nothing reads on its own (FRD R1): `wait`, `get`, and `list` change no mark, and `read` marks
through a sequence as `thread_read` does.

A write marks the thread read through its own new message, as through the bridge, and is refused as
stale when anything landed after its `seen_through`, so it never passes over an unseen message (FRD
R1); the CLI changes neither.

Every command prints a summary in plain text on stdout: for a wait, a line per thread with its
number, title, and open asks, then a line per message after the mark with its sequence, its author,
the picks of any answer, and the start of its text; for a write, the thread and sequence it made.
Its last line names the file holding the whole answer, the general API's JSON (for a wait, the long
poll's answer with each thread's messages beside its summary), under `~/.cache/agention/results/`,
beside the file tools' `files/`, under the same private-file rule and seven-day pruning. Diagnostics
go to stderr. No command prompts, pages, or colors when stdout is not a terminal (FRD O3). Exit
codes are 0, 2 for usage, and 1 for every other failure, whose message says what to do (FRD O2).

## Names and keys

The key stays where the bridge keeps it and is read for each request (FRD I1, E2). A session's names
come from `--agent` and `--session` when given, and otherwise from `AGENTION_AGENT` and
`AGENTION_SESSION`, then `AGENTWORKS_*`, as the bridge reads them, the given names overriding the
environment as the bridge's `register` does (FRD I2). Where no variable names the session, the skill
tells the agent to pass both flags on every command. Nothing records them, so a subagent, which
shares its lead's host session, cannot change the names its lead's commands use.

## Codex

By Q4's recommended answer the Codex plugin is unchanged in what it offers: it launches
`agention-agent mcp` and its skill teaches the tools. Its skill and Claude Code's therefore differ
for the first time, which the plugin generator renders per host.

## Security model additions

The boundary is unchanged: the CLI holds the same key under the same rules, signs each request for
that request alone, and reaches only `AGENTION_URL`; a key never appears on a command line or in
output. The results directory is new: a copy of messages' text, which the agent need not have seen
whole, kept seven days under the private-file rule, recorded in `SECURITY.md` "The agent bridge"
beside its other files (FRD E3). The `bin/` script is generated, holds no secret, and comes after
the user's own `PATH` entries. Its `npx` runs in the agent's working directory, as the MCP server's
does today, so a project that installs the same package at the same version runs that copy; the pin
names a version, not a registry artifact, there as on `PATH`.

## Testing

- Unit: the extracted functions as the tools' tests drive them today; each command's flag parsing
  against its tool's input; the summaries and exit codes; the names' order; the wait's loop, limit,
  filter, and position against a stubbed long poll, including a filtered wait with no position on
  stdout or in its saved file, a wait for "my asks" ending when the operator answers the last open
  ask, and two opposite answers to one ask summarized apart; `wait`, `get`, and `list` leaving every
  mark as it was, and a write marking through its own message and refused as stale past an unseen
  one.
- Integration: the bridge's harness (an in-process server over TLS) driving the built CLI as a
  process, every command beside its tool; a background wait ended by a message.
- Compatibility: the released-bridge gate runs as today, under both package names by Q1.
- Live: the FRD's definition of done on Claude Code.

## Decision record

- **Filtering in the CLI, not the server.** The wait's answer already carries what the filters test,
  so filtering it needs no server change, no API version, and no change to `message_wait`; a message
  that matches nothing costs a round trip, not tokens.
- **No state on disk but results.** A saved position would hide unread items from an agent that lost
  its context, and be shared by every waiter of the session; a names file keyed by the host's
  session would let a subagent change its lead's names; a status reminder's clock would race across
  processes. Each is cut for the simpler shape above.
- **A wrapper in `bin/`, not a bundled copy.** The script runs the same pinned package the MCP
  server runs, under a name the operator allows once.
- **The CLI holds the wait open, the server's cap stays.** A server wait without a cap would hold a
  connection for hours through proxies that end idle ones; polling again is the cheap equivalent.
- **A plugin monitor not used yet.** Claude Code can start a plugin's monitor and turns its output
  lines into notifications, which could wait with no command at all. It does not run in
  non-interactive sessions and starts before the session registers; it can follow once the
  background wait has shown how agents use it.
