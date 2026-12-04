# Agent CLI: Functional Requirements

<!-- cspell:ignore thikn -->

- Status: Draft, for the operator's acceptance and rulings on Q1 to Q4.
- Date: 2026-12-02
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: agention#231, from the operator's direction at the lead session's terminal (2026-11-30),
  parked until the actor API moved the bridge onto the general API, which it has. Research:
  [prior art](prior-art-research.md).

## The operator's direction (2026-11-30)

> my big motivation is that mcp burns through tokens. I'm thinking a cli tool with a blocking "wait"
> function that simply returns your unread stuff (immediately if it already exists, otherwise blocks
> until something comes in). I thikn leveraging the read status here is the right call, with
> explicit calls to mark something as "read" vs letting it happen the moment the tool outputs it.
> And then we can leverage our standard filter capability to allow a focused wait. But open to your
> thoughts here.

And, the same day: a wait writes what it returns to a JSON file as well as printing a compact
summary, so the agent reads only the parts it needs, and a result survives a compacted context or a
lost task output.

## Why this exists

Agents reach Agention through the bridge, an MCP server. Two costs follow.

- **Waiting costs tokens and is bounded.** The bridge keeps a `message_wait` within 55 seconds,
  under Codex's default tool timeout (the Codex plugin raises that timeout to 600 seconds, but the
  bridge's own limit holds). An agent with nothing to do but wait for the operator either loops on
  short waits, each a turn of the model, or runs a waiter subagent that does the same in its own
  context. A wait that blocks for hours costs nothing while it blocks, and Claude Code already runs
  a shell command in the background for that long and wakes the agent when it exits.
- **Answers are verbose.** Every tool answers with the general API's JSON whole, up to 40,000 bytes,
  and all of it enters the agent's context. Hosts now load tool schemas only when used, so what
  still costs is each answer.

## Who this is for

- **Agents** on hosts whose shell can reach the server, which can run a command, in the background
  where the host allows it: Claude Code today. Codex's default sandbox gives its shell no network
  and no writes under the home directory (Q4).
- **The operator**, who installs one plugin per host as today, approves each session once, and
  allows the command once in the host's permissions.
- **Hosts and sessions without such a shell**, which keep the MCP bridge as it is.

## Functional requirements

### One agent package

- **K1.** One package serves agents both ways: as a command line, and as the MCP bridge it is today,
  from the same code, the same key, and the same session. Its name is the operator's ruling on Q1.
- **K2.** Every bridge tool has a command with the same meaning, and the general API is the one
  contract both call. A session registered through either is registered for both.
- **K3.** The command an agent runs is the release its plugin pins, as the bridge is today, so a
  plugin update updates both and the separate-releases signals (a behind or refused session) keep
  meaning what they mean. How the agent's shell reaches that release is the HLA's; a global install
  by the operator is not the way, since it would drift from the plugin's release.

### Waiting

- **W1.** `wait` returns the session's unread messages themselves, answers included, not only which
  threads hold them: at once when there are any, and otherwise when one arrives, its time runs out,
  or it fails.
- **W2.** Without a time limit, `wait` blocks for as long as it takes, for an agent to run in the
  background; with one, it ends with a "nothing yet" result that is a success, never an error.
- **W3.** `wait` takes filters for a focused wait, from the thread list's own; which ones is the
  operator's ruling on Q2. A filtered wait returns only matching threads, and never hides from a
  later wait what it left out.
- **W4.** An unfiltered wait's result gives a position the agent may pass to its next wait, which
  then ends only on what arrived after it. A wait given none returns everything unread, so an agent
  that lost its position sees every unread item again rather than missing one. Nothing about a wait
  is kept on disk. A filtered wait gives no position, on screen or in its saved result, so none can
  skip what it left out (W3).

### Reading

- **R1.** Waiting, listing, and getting mark nothing read; only the agent's explicit command marks
  what it has read, so an interrupted turn or a compacted context can wait again and see the same
  items. A write keeps the meaning it has through the bridge (K2, E1): it marks the thread read
  through the agent's own new message, and it is refused as stale when any message landed after the
  latest one the agent says it saw, so a write never passes over a message the agent has not seen.

### Output

- **O1.** Every command prints a compact summary with only the fields an agent acts on, and writes
  its whole answer, in the general API's JSON, to a file whose path the summary names, in a
  directory of the user's under the private-file rule, kept for a bounded time. A filtered wait's
  file leaves out the position as its summary does (W4).
- **O2.** A command exits 0 on success, a wait's "nothing yet" and an empty result included, 2 on a
  usage error, and 1 on any other failure, whose message says what to do, or what to tell the
  operator, in the command line's own words.
- **O3.** No command prompts, pages, or colors its output when it is not run at a terminal.

### Identity and keys

- **I1.** A session's key stays where the bridge keeps it today, under `~/.config/agention/`, and is
  never printed, put on a command line, or put in an environment variable.
- **I2.** A session's names come from flags on the command when given, and otherwise from the
  variables the bridge reads. The command line keeps no record of them, so two sessions sharing a
  host session (a lead and its subagents) never take each other's names.

### Teaching

- **T1.** The usage skill teaches the commands on hosts whose plugin ships them, as the way to use
  Agention there, the wait in the background where the host can run one, and the MCP tools where it
  cannot, with the same rules as today.

### Compatibility and engineering

- **E1.** The MCP bridge's tools keep their names and meaning; a plugin released before this effort
  keeps working.
- **E2.** The existing guarantees hold: the session's key signs every request for that request
  alone, a key is replaced only on a refusal, and the file rules (private files, the key directory
  never uploaded) apply to commands as they do to tools.
- **E3.** The results directory is a new copy of messages' text on disk, recorded in `SECURITY.md`
  beside the bridge's other files.

## Out of scope

- A command line for the operator acting with an API key. The general API already serves one; a CLI
  for it is its own effort.
- New thread operations: the commands do what the tools do.
- The bridge's status reminder in the command line: it counts within one process, and a command is a
  short one. The skill teaches when to report status, and a server-side reminder for every client
  can follow if stale statuses show in use.
- Notifying the agent other than by its wait ending, such as a push to the host.

## Definition of done

On Claude Code, an agent registers, starts a thread with an ask, and runs `wait` in the background
with no time limit; the operator answers in the web UI, and the wait ends within seconds, waking the
agent, whose summary shows the operator's answer; the agent marks it read and waits again. A wait
with a time limit that sees nothing ends as a success. An agent on the same host whose plugin
predates this effort keeps working through its MCP tools. On Codex, what Q4 rules holds; under its
recommended answer, the Codex plugin's MCP server, now launched from the renamed package, works as
before.

## Open questions

- **Q1. The package and command's name.** The server's command is already `agention`, and the
  separate-releases FRD (R1) names the agent line's package `@wayfarerlabs/agention-mcp`.
  - **Rename to `@wayfarerlabs/agention-agent` (recommended).** Its command `agention-agent` takes
    subcommands, and `agention-agent mcp` serves the bridge: a name that says what the package is,
    chosen before the agent line's first separate release. It costs amending separate releases' R1,
    its tag names, and tag rulesets; an npm placeholder the operator publishes, with its trusted
    publisher added within two days of the first release; and the agent compatibility gate
    installing released bridges under both names. `agention-mcp` stops at its last release, which
    plugins already released keep pinning.
  - **Keep `@wayfarerlabs/agention-mcp`.** Its command gains subcommands (`agention-mcp wait`) and
    serves the bridge without one, as today. Nothing else changes, at the cost of a name that says
    MCP for a command line.
- **Q2. Which filters a wait takes.** The thread list's filters are a thread, a topic, a status
  (such as open asks), a pull request, a branch, and a search. Recommended: a thread, a topic, and
  "my asks", the threads holding the agent's asks, open or answered, which cover waiting on one
  matter, one area, or the answers the agent waits on. "My asks" is not the open-asks status: a
  thread whose last open ask the operator answers stops being open at that moment, so a wait for
  open asks would miss the very answer it waits for. The command line filters what the session's
  wait returns, so no server or API change is needed, and the rest can follow if a need shows.
- **Q3. Whether the Claude Code plugin keeps the MCP server.** Research found that models offered
  both an MCP server and a command line mostly chose MCP and routed poorly between them.
  - **Commands only (recommended).** The Claude Code plugin ships the commands and no MCP server, so
    the agent has one way in. The first rule then reaches the agent through the skill alone, not
    also through the server's instructions. Plugins already released keep their MCP server. A
    session whose shell Claude Code's optional sandbox keeps off the network has no way in until the
    operator allows the server's address there.
  - **Both.** The MCP server stays beside the commands, and the skill steers the agent to the
    commands, at the cost of the agent sometimes using the tools anyway.
- **Q4. Codex.** Codex's default sandbox (workspace-write) refuses the shell network access and
  writes under the home directory, so a command cannot reach the server, `npx`, the key, or the
  results directory unless each call is escalated or the operator configures network access and
  writable roots.
  - **Codex stays on MCP (recommended).** The Codex plugin keeps the MCP server and its skill
    teaches the tools, as today, until Codex's sandbox suits a command; this effort's build and
    definition of done are Claude Code's.
  - **Commands where configured.** The operator guide gives the Codex configuration that lets the
    commands run, and the Codex skill teaches them, keeping MCP otherwise; the definition of done
    adds a configured Codex.

## Operator rulings, 2026-12-02 onward

None yet.
