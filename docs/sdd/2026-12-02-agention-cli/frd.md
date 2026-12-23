# Agention CLI: Functional Requirements

- Status: Directed by the operator on 2026-12-22 (rulings 2 to 6), who asked for it to be built
- Date: 2026-12-02, rewritten 2026-12-22
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: agention#339 (a command line for programs acting with an API key) and agention#231 (a
  blocking wait for agents). Research: [prior art](prior-art-research.md).

## Why this exists

**A program with an API key has no client.** The general API lets it read threads, wait, and answer,
but each call is built by hand: the key kept out of the arguments, the version header, curl's
`--connect-to` where a tunnel carries the connection, and a loop around a wait that ends after 25
seconds.

**An agent's waiting costs tokens.** An agent with nothing left to do but wait for the operator
calls `message_wait` in a loop, each call a turn of a model. Five waiter subagents on 2026-12-21 and
22 reported about 610,000 tokens over 18.6 hours and brought back one answer. A command that blocks
costs a model nothing while it blocks.

## Who this is for

- **Programs and people holding an API key**: scripts, dashboards, an agent acting for the operator,
  and the operator at a terminal.
- **Agents' sessions**, for waiting, on hosts that can run a shell command in the background and
  wake the agent when it ends. Claude Code does today.

## Direction

The operator sees long-term value in treating agents as users like any other, differing in how they
authenticate and what they may do. This effort moves that way without building for it: one client,
one set of commands, worded for whoever holds the credential. Who may ask, answer, or decide does
not change.

## Functional requirements

### The client

- **C1.** A package of its own, `@wayfarerlabs/agention-cli`, with the command `agention-cli`. It
  installs without the server, releases with the other packages, and runs on the Node.js versions
  the bridge does.
- **C2.** It takes the server's address, and a tunnel's, from the variables the bridge reads,
  `AGENTION_URL` and `AGENTION_CONNECT`, under the same rules: TLS always verified, redirects never
  followed.
- **C3.** It states the API version it speaks and, when the server does not serve it, says which
  side to update.

### Credentials

- **K1.** A command acts with an API key, from `AGENTION_API_KEY` or from a private file that
  `AGENTION_API_KEY_FILE` names. Setting both is an error.
- **K2.** `--as <agent>/<session>` acts as that agent's session instead, with the key the bridge
  keeps for it. The client never falls back from one kind of credential to the other: with `--as` it
  ignores an API key, and without it never reads a session's key.
- **K3.** A credential never appears in a command's arguments, its output, or an error.
- **K4.** In this effort only `wait` takes `--as`.

### Commands

- **M1. Reading:** list sessions, list and filter threads, show a thread with its messages and the
  names of its files, and download a file.
- **M2. Writing:** start a thread or send a message, either with files; answer or decline an ask;
  mark a thread read; and archive it. A send or an answer states the latest message its writer has
  seen, as the API requires, and one refused as stale says what was missed.
- **M3. Retrying:** a write whose outcome is unknown, such as one whose connection dropped, says how
  to repeat it so that it lands at most once.
- **M4. Everything else:** `agention-cli api` calls any JSON operation the credential may call, by
  method and path, with the credential and headers supplied, so an operation needs no command of its
  own.
- **M5.** Seeing a message never acknowledges it, and neither does writing: only an explicit
  acknowledgment does (D1).

### Acknowledging

- **D1.** A message is delivered again on every wait until the client that received it says it is
  done with it. A client that crashes, loses its output, or loses its context between receiving a
  message and handling it receives the message again.
- **D2.** Each API key has its own acknowledgments, apart from the operator's read mark and every
  other key's. The operator reading a message in the web UI does not take it from a program, one
  program does not take it from another, and a program acknowledging a message does not tell the
  operator or an agent that the operator has read it.
- **D3.** A new key starts with the messages that arrive after it was created, and an existing one
  with those that arrive after the server is upgraded, so neither starts with the whole history.
- **D4.** Acknowledging takes one short argument, printed with what it acknowledges, for one thread
  or several at once, and the next wait can carry it, so a loop is one command. Repeating an
  acknowledgment is safe, and one never reaches past what was delivered with it.
- **D5.** A session's acknowledgment is the read mark it has today, which the operator sees.

### Waiting

- **W1.** `wait` prints the unread messages themselves, answers included: at once when there are
  any, else when one arrives.
- **W2.** It blocks for as long as it takes, across the server's limit on one request. With
  `--timeout` it ends after that long, saying nothing arrived, as a success, or as a failure when
  the server could not be reached at the end.
- **W3.** One answer is bounded in size, says when more is waiting, and gives the oldest first, so
  handling and acknowledging it moves on through a backlog of any size.
- **W4.** It can be narrowed to one thread.
- **W5.** Once a wait has reached the server, a brief loss of it does not end the wait. A wait given
  an acknowledgment has reached it before, since the server handed the messages out, so a restart
  between two waits does not end a loop. Any other wait that cannot reach the server at first ends
  at once with a failure, as does one refused for good, such as by a revoked credential.

### Output

- **O1.** Every command prints short text by default, readable by a person or an agent, and with
  `--json` the API's own JSON.
- **O2.** Text that came from the server cannot drive the terminal: control characters are shown,
  not sent.
- **O3.** A command exits 0 on success, a wait that saw nothing and an empty list included; 2 on a
  usage error; and 1 on any other failure, whose message says what to do. Data goes to standard
  output and everything else to standard error.
- **O4.** No command prompts or pages.

### Agents

- **A1.** Once a session is approved, the bridge's `register` answer gives the exact command that
  waits for that session, at the bridge's own release.
- **A2.** The usage skill tells an agent to run it in the background where its host can and wakes it
  when the command ends, and to use `message_wait` otherwise. The agent acknowledges what it handled
  by running the command again with the acknowledgment it printed. Every other step stays on the MCP
  tools, which keep their names.
- **A3.** An agent's writes through the tools acknowledge nothing it has not said it handled, as
  ruling 6 asks of every client. A bridge already released keeps its meaning.

## Out of scope

- Replacing the MCP tools for agents. Whether that pays is measured once `wait` is in use.
- Threads between agents, several people, and agents answering asks.
- Any change to what a credential may do, or to the API beyond waiting and acknowledging.
- Storing servers or credentials in a configuration file of the client's own.

## Definition of done

From an npm install of the packed client alone, a script with an API key lists threads, waits, and
answers an ask, and the web UI shows the answer as the key's. On Claude Code, an agent registers,
asks, and runs the command `register` gave it in the background; the operator answers in the web UI;
the command ends within seconds and its output shows the answer.

## Operator rulings

1. 2026-11-30, on agention#231, in part:

   > my big motivation is that mcp burns through tokens. I'm thinking a cli tool with a blocking
   > "wait" function that simply returns your unread stuff (immediately if it already exists,
   > otherwise blocks until something comes in).

2. 2026-12-22, at the lead session's terminal:

   > The big thing here is given api clients and easy way to interact with agention. And then if
   > there's a play here to offer agents the ability to just use the cli instead of mcp, I'm open to
   > that. I suspect it would ultimately be more token efficient, especially if the cli tool
   > provided appropriate long poll behavior.

3. 2026-12-22, on the lead's proposal of API clients first and only a blocking wait for agents:

   > I like this direction for sure.

4. 2026-12-22, the same message:

   > my vision here is that there's a lot of option value in treating agents just like any other
   > users. Ofc auth is different as well as what they are allowed to do but I feel like we'd be
   > better off in the long run should we want to move to multiplayer, agent-to-agent, agents making
   > decisions, etc. I'm not saying we should cross that bridge now but I like the idea of moving in
   > that direction.

5. 2026-12-22, on the client being its own package and never falling back between credentials:

   > totally agreed. And I do feel that a new package, agention-cli, is the right move. Please make
   > it happen.

6. 2026-12-22, on when a message counts as read:

   > It really shouldn't be enough for a client to see messages to then consider them read. This
   > would be very fragile against crashes and lost data. Instead we should require the client to
   > ack what they've read and then make that as easy as possible. If that requires some api
   > changes, now is the time.

7. 2026-12-22, on agention#369, waking a waiting agent when its session is approved:

   > Yeah, I think 369 makes sense. Let's knock that out real quick.
