# Agention CLI: Locked

- Locked: 2026-12-23
- Shipped in: agention#366, agention#367, agention#368, and agention#371, released in 0.13.0 as
  general API version 14

## What shipped

- **`@wayfarerlabs/agention-cli`**, a package of its own with the command `agention-cli`. With an
  API key it lists, reads, writes, answers, waits, acknowledges, and downloads, and its `api`
  command calls any other JSON operation. It shares `packages/client` with the bridge.
- **Delivery until acknowledged.** `GET /api/deliveries` hands out a message on every wait until
  `POST /api/acks` says it was handled. Each API key keeps its own acknowledgments, apart from the
  operator's read mark, and a session's acknowledgment is its read mark. Seeing a message or writing
  one acknowledges nothing beyond the asks a message answers.
- **An agent's wait.** `register` gives an agent the exact command, `wait --as`, which blocks
  without costing a model tokens and ends when the operator writes. It is preferred where a host can
  run it in the background and wake the agent; `message_wait` stays for the rest.
- **An agent woken by its approval.** While a session is pending, the command carries `--approval`
  and ends on the operator's decision. The refusal of a key that is not approved states its
  registration's status, to a request that key signed. An agent the command tells of a rejection
  registers again only when asked.

## Acceptance

The operator directed the effort in rulings 2 to 6 and added the wait for approval in ruling 7. The
definition of done holds, with one difference in how it was shown: in the runs on Claude Code whose
record says, the operator's answers were written with the client and an API key, not in the web UI.
On two builds before the merge, the packed client, installed alone, listed threads, waited, and
answered an ask against a disposable server; on the first, the web UI showed the answer as written
by the operator's program. The client's `answer` changed after those runs, and was driven again only
against the tests' in-process server. On Claude Code, an agent ran the command `register` gave it in
the background, and it ended with the operator's answer. On approval, five of five agents waiting
for it woke within about 4 seconds, and one approved before its command's first request woke too. On
the merged build, two of two rejected agents did not register again.

Not tested live, among others: waits longer than about 6 minutes, the rule that lets Claude Code run
the command without asking, Claude Code's interactive terminal, other models and hosts, macOS and
Windows, and a registration left pending until it expired. The pull requests list the rest.

## Where it lives now

ADR 0025 records the client and what it shares with the bridge, ADR 0026 delivery until
acknowledged, and ADR 0027 agents waiting with the client. `docs/architecture.md` "Deliveries" and
"Command line client" carry the design; `docs/operator-api.md` the commands and the API's
operations; `docs/operator-guide.md` "Agents waiting for your messages" what the operator sees;
`SECURITY.md` "The command line client" its credentials; `CONTRIBUTING.md` the release order and a
new package's setup; and the agention skill the agents' guidance. Nothing here is needed to
understand or work on the system.

## What follows

Nothing is planned. The FRD leaves open whether more of the bridge's tools should become commands,
to be measured with the wait in use.
