# 12. Recording the version of a bridge the server refuses

Date: 2026-11-30

## Status

Accepted. Supersedes, in [ADR 0011](0011-actors-and-the-general-api.md) "One line of versions, one
rule", that a request stating a version the server does not serve "is refused before anything it
sent is read or recorded": the refusal stands as it was, but the server may first read the request's
headers to record the stated version on the session whose approved key signed it. The rest of that
clause stands.

## Context

The server tells the operator when a session's bridge speaks an older version of the general API
than its own, in the sessions view and to the agent at `register`. A bridge whose version the server
does not serve at all, older than its oldest or newer than its own, and every bridge from before the
general API, which calls the agent API the server no longer serves, is refused on every call. Its
agent relays the refusal at its terminal, but nothing on the server showed it, so an operator who
upgraded the server past a plugin, or a session that came back on an old plugin, saw a session that
merely stopped calling. The operator directed that a session whose bridge the server refuses be
evident in the sessions view, apart from one that is behind, since it cannot work at all.

ADR 0011 refused such a request before anything it sent was read or recorded, so nothing could tell
whose bridge it was.

## Decision

- **The refusal does not change.** A request stating a version the general API does not serve, and
  every request to the agent API's place, is refused with the same status, body and headers as
  before, and before its body is read.
- **Before refusing, the server may read the request's headers to check its token.** It looks up the
  key the token names, and only for a key of an approved registration checks the signature, as the
  general API checks a signed request's token, or, at the agent API's place, as every bridge from
  before the general API made one: `aud` the server's origin exactly and `exp` within the token
  lifetime. A token that is not such a key's, that does not verify, or a request with none, records
  nothing.
- **It records the stated version on that session, and nothing else.** The general API's stated
  version, or the agent API's `Agention-Agent-API`, a missing header read as 1, as those bridges
  meant it; the two APIs' versions are one line. It records where in the session's status log that
  happened, so a stopped session whose refused bridge calls again is marked, but no last seen, no
  audit event and no failure, since the call did nothing on the session.
- **It spends no shared budget.** Bridges of an old release calling with keys the server does not
  know must not lock out other agents, so the lookup is the only cost of an unknown key. An approved
  key's refused calls spend a budget of their own, at the key's own rate and kept apart from it, so
  a token forged to name the key cannot spend its agent's budget; once it is spent, the server skips
  the check and the recording and refuses as ever.
- **The sessions view reads how each live session's bridge stands**: current, behind, too old or too
  new, and counts the sessions it refuses on the Sessions tab.

## Consequences

- An operator sees, after upgrading the server past a plugin, which running sessions it refuses and
  what fixes each, without reading an agent's terminal.
- A refused request now costs an indexed lookup, and for an approved key's token a signature check
  and a write when its version changes or a status entry has arrived since, bounded per key. A
  refusal reads no more than the request's headers.
- The per-key budget is spent before the signature check, so anyone who knows an approved key's
  public key can spend it with forged tokens and keep that session's refused version unrecorded, its
  mark hidden while they keep it up. The agent's own calls, its budget and the refusal are
  unaffected.
- Review checks the refusal paths for what they read and record, rather than for reading nothing:
  anything beyond the token check and the version recorded, or a refusal that changes with them, is
  a finding.

## Alternatives considered

- **Leave the refusal reading nothing.** The operator would learn only from each agent's terminal
  that its bridge is refused, which is what the operator asked to change.
- **Record a refused call as the session seen.** It would make a session that does nothing look
  active, and quiet would never tell the operator it stopped working.
- **Spend the failed-authentication budget on refused calls.** It is shared, so a fleet of old
  bridges could exhaust it and refuse good agents' calls.
