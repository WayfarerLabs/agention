# Separate releases: the bridge version signal LLD

- Status: Built in delivery 2
- Date: 2026-11-30
- Requirements: [FRD](frd.md) U2 and U3 as amended by rulings 5 to 8; [HLA](hla.md) "The bridge
  version signal"; [plan](plan.md) delivery 2
- Code cited at the delivery's base, `main` at 325588a, unless a path is the delivery's own

This settles what the HLA leaves to delivery 2: the session column and when it is written, including
on a call the server refuses for its version; the sessions read's new field and the attention count;
the web UI's notices and badge; and the bridge's register sentence. It lands on its own, before the
release lines and without the server-only contract split (ruling 6), so it uses the packages as
`main` has them.

## What is compared

The bridge speaks the general API (`packages/api/src/general-api.ts:11-13`): every request states
its version in `Agention-API`, and `requireGeneralApi`
(`apps/server/src/http/general-api-version.ts:50-92`) refuses, before any route reads it, a request
stating none or one outside `oldest` to `version`. Bridges released before the general API call the
agent API at `/api/agent`, stating `Agention-Agent-API` 1 to 9 or, before 0.3.0, nothing, which they
meant as 1; the server refuses every such call (`apps/server/src/http/agent-api-retired.ts`). The
general API's versions continue the agent API's line, so one integer places every bridge against the
server:

| The bridge's last stated version         | Status    | Impact                                            |
| ---------------------------------------- | --------- | ------------------------------------------------- |
| The server's `version`                   | `current` | none                                              |
| From `oldest` to below `version`         | `behind`  | works, but cannot use what the server added since |
| Below `oldest`, or any agent API version | `too_old` | every call refused                                |
| Above `version`                          | `too_new` | every call refused                                |

Behind and refused differ in impact as much as anything the sessions view shows, so they are marked
differently (ruling 7).

## The version

The sessions read's new field and the attention count's are a change to the general API's contract,
made to version 10 in place: no release has the general API yet (v0.8.0's bridge speaks agent API
8), and the contract changes in place between releases, a released version never changing (ruling
8). `generalApi` stays `{ version: 10, oldest: 10 }`, so the server needs no answer that leaves the
fields out for an older version.

Until a released bridge speaks a version below a newer server's, nothing is marked behind on a real
installation. Too old is real at once: every plugin through 0.8.0, against a server from this
delivery on.

## The column

Migration 16 adds `sessions.api_version INTEGER CHECK (api_version >= 1)`: the API version the
session's bridge stated on its latest call that the server could tie to the session, served or
refused, null until its first one; `sessions.refused_at_seq`, the sequence of the session's latest
status entry when a refused call last recorded, 0 with none, cleared by a served call (see "How a
session stands"); and `registrations_approved`, an index of approved registrations by session,
without which the attention count scans every registration for every session on each poll (about
half a second at 10,000 sessions, about 2 ms with it), and which the stranded test in `threadsSeen`
and the registrations read use too. It is appended to `migrations`
(`apps/server/src/database/migrations.ts`), and its hash frozen with the others. An `ADD COLUMN`
gives every existing row null, so a session is unmarked until it calls again. The upgrade tests'
`laterColumns` lists it, so earlier migrations' rows still compare whole.

## When it is written

### A served call

Every approved call on the general API passes through `markSeen`
(`apps/server/src/store/presence.ts:18-29`), through `seenMarker`
(`apps/server/src/http/registration.ts:23-39`): the registration route for a known key
(`registration.ts:63-64`) and `signedRequestVerifier` for a registration's credential
(`apps/server/src/http/verifiers.ts:123-125`). Its one `UPDATE` stamps `last_seen_at` only when that
moves it a minute or more, or when it is after now, and only while the registration is approved.

`markSeen` takes the stated version, and its statement writes the version whenever it differs and
the stamp only when it is due:

```sql
UPDATE sessions SET
  last_seen_at = CASE WHEN <due> THEN :now ELSE last_seen_at END,
  api_version = :version
WHERE <approved session> AND (<due> OR api_version IS NOT :version)
```

A call that changes neither matches no row and writes nothing, as a call within the minute does
today. The version matters within the minute: after an update the new bridge's `register` often
lands within a minute of the old bridge's last call, and must clear the mark then.

The version is the one `requireGeneralApi` checked: it sets `generalApiVersion` on the request's
context (`GeneralApiEnv`), and both callers of `seen` read it there. `signedRequestVerifier` is
generic over an environment carrying it, and `bearerVerifier` takes its environment from it, so the
type checker refuses the verifier on a mount the check does not cover; the web mount's verifiers are
unchanged.

### A refused call

A refused call is recorded only when the server can tie it to a session, by a token an approved
registration's key signed, or anyone could mark any session. `refusedVersions`
(`apps/server/src/http/refused-versions.ts`) does it from the request's headers alone, before the
refusal, which never changes: the same status and body, before the body is read.

- **The general API** (`requireGeneralApi`, now a factory given it): a request stating a version the
  server does not serve, with a signed-request or registration token, which share one binding
  (`bindingOf`), records the stated version for the approved registration whose key signed it
  (`approvedSigner`). A version above any a number holds is recorded as the highest, which is too
  new all the same. A missing header, an API key, or no token records nothing.
- **The agent API** (`agentApiRetired`, given it): every bridge from 0.1.0 to 0.8.0 signs its token
  alike, an EdDSA compact JWS naming its key as `kid`, for `aud` the server's origin exactly, with
  `exp` at most `maxTokenLifetime` ahead and naming no request
  (`git show v0.8.0:apps/server/src/auth/agent-tokens.ts`). `approvedRetiredSigner` checks that
  form. The stated `Agention-Agent-API`, 1 when missing, is recorded only within the agent API's
  versions, 1 to 9; anything else there records nothing, since no bridge on the agent API states it.

Both look the token's key up first and check the signature only for an approved registration's key,
so a token naming any other key costs one indexed lookup. A token naming an approved key then spends
a token of that key's budget for refused calls (`trySpendForRefusedKey`), at the key's own rate but
apart from it, which never throws: once it is spent, the key's refused calls are neither verified
nor recorded until it refills, which bounds both the signature checks and the writes. The key's own
budget is left alone, since anyone holding the public key could name it and spend that agent's
working calls, and so is the shared failed-authentication budget, which would let old bridges with
unknown keys lock out good agents. `recordRefusedVersion` writes when the version differs or a
status entry has arrived since it last recorded: status entries come only from served calls, and
changes of version only as often as each key's budget for refused calls allows, so no time bound is
needed; never `last_seen_at`: a refused call did nothing on the session, so it does not make it seem
active. A failure to record is logged at most once a minute (`failureLogger`, shared with
`seenMarker`) and the refusal goes out as ever.

A session two bridges share records whichever called last, which is the session's state.

## How a session stands

`bridgeVersionOf` (`apps/server/src/store/presence.ts`) is one SQL expression, used by the sessions
read and the attention count alike, so the rule exists once:

- **Not marked** while the session is not live, holding no approved registration or stopped by its
  latest status (ruling 5): restarting is no fix for one that is not running or cannot call. One
  started again or approved afresh is marked again while its version still stands. Nor before it has
  stated a version.
- **A stopped session whose refused bridge calls again** is live: its version is too old or too new
  and `refused_at_seq` is at least its latest status entry's sequence, so the stop was already the
  latest entry when the refusal recorded. The order comes from the status log, never the clock: a
  stop and a refusal in the same millisecond keep the order they happened in. A refused bridge can
  never report that it started again, so without this the after-upgrade case ruling 7 is about would
  stay hidden for any session that had stopped, against ruling 5's "a resumed session is marked
  again". A version recorded while served, which a later upgrade leaves refused, does not count: a
  served call clears `refused_at_seq`.
- Otherwise **`too_new`** above `generalApi.version`, **`too_old`** below `generalApi.oldest`,
  **`behind`** below `generalApi.version`, and **`current`**.

The server's versions are read there, never stored, so after an upgrade that moves them every live
session recorded at an old version stands as it now does, before it calls again: the reason for a
column rather than a value in memory. Quiet stays out: a running session that has not called for a
while is still one whose fix applies.

## The reads

- **Sessions read**: `sessionSummary` (`packages/api/src/sessions.ts:205-219`) gains
  `bridge_version`, one of `current`, `behind`, `too_old` and `too_new`, left out while the session
  is not marked. The web mount and the general API serve one declaration
  (`apps/server/src/http/general-operations.ts:325-332`).
- **Attention**: `GET /attention`'s counts gain `refused_bridges`, the live sessions whose bridge is
  too old or too new, read with `sessions:read` as the registrations waiting are; it feeds the
  Sessions tab's badge.

`docs/api/openapi.json` is regenerated.

Why this shape:

- **It names what is measured.** The plugin only starts the bridge, `agention-mcp`, which an
  operator can also run on its own (ruling 6), so the bridge's version is what is placed; the fixes
  name both.
- **A status, not the version.** U2 asks for the status, and the server is what knows its own
  versions, so it compares rather than every client. The recorded version could be added later as
  another field.
- **On the summary, not in `presence`.** `presence` is shared with thread summaries; this belongs to
  the session.
- **Left out when not marked**, rather than a fifth value: a client reads one field, and its absence
  means there is nothing to act on.

## The web UI

`Summary` in `apps/web/src/views/sessions/SessionRow.tsx`, which the row and the open session beside
the rows share, renders a marked session's notice after the `.session-summary` element, a direct
child of `li.session-row` and of `.session-open`, where their other notices sit
(`apps/web/src/styles.css:2999-3001` and `:3029-3031`), folded and unfolded:

- **Behind**: `notice warning`: the session's Agention bridge is older than the server and cannot
  use everything it offers; update the Agention plugin, or `agention-mcp`, on the agent's host and
  restart the session.
- **Too old** and **too new**: `notice danger`: the server refuses every call from the session's
  bridge, with the fix for each: update the plugin or `agention-mcp` and restart, or upgrade the
  Agention server to a release that serves the bridge's version, or pin the plugin to the server's
  release, and restart.
- **Current**: nothing.

The Sessions tab's badge, which counts what waits on the operator there, counts the refused sessions
beside the registrations waiting, and its spoken text names each. A behind session still works, so
it is not counted. The texts are fixed, with nothing from the server in them.

A chip among the row's facts was rejected: the facts are a wrapping line of short words, and each
fix is a sentence the operator acts on. The agent's header does not roll them up: each session's
bridge is the one on its own host.

## The bridge's register sentence

The bridge reads the server's stated version on every answer and refuses one older than its own, or
none (`#requireVersion`, `apps/bridge/src/general-api.ts:397-408`), but `request` returns only the
body (`general-api.ts:146-171`). `#requireVersion` returns the version it accepted, and `GeneralApi`
gains `answered(key, request)`, which returns the body with that version; `request` returns
`answered`'s body, so no other caller changes. `Session.#submit`
(`apps/bridge/src/session.ts:199-219`) uses `answered` and returns the version beside the state.

`register` (`session.ts:87-117`) appends one sentence (`bridgeBehind`) to its `message` when the
answer it reports, the last submit's, states a version above the bridge's own: tell the operator to
update the plugin, or `agention-mcp`, and restart the session, and carry on meanwhile. It is added
for every status, and changes neither the answer's fields nor whether the call succeeds (U3). A
refused bridge gets the server's refusal instead, in the server's words, as today.

## Tests

At their boundaries, asserting fields, statuses, counts and the notices' presence, never wording:

- **Store** (`presence.test.ts`, `bridge-versions.test.ts`, the latter mocking a server that serves
  two versions): every status; not marked when never seen, stopped or revoked, and marked again once
  live; a served version written within the minute while `last_seen_at` holds, and an unchanged one
  writing nothing; a refused version written only when it changes or a status entry has arrived
  since, never moving `last_seen_at`; a stop and a refusal in the same millisecond ordered as they
  happened, either way; the attention count.
- **HTTP** (`general-api-older.test.ts`, `agent-api-retired.test.ts`): a signed call and a
  registration at an older served version mark the session and at the current one clear it; refused
  calls from an approved key record too old and too new, with the refusal's body and status those of
  an anonymous request; nothing recorded for an unknown, pending or other key, a bad signature,
  another request's token, an API key, no token or no header. On the agent API, a missing header
  records 1 and stated versions as stated, the answer unchanged; an unknown or pending key, a bad
  signature, the general API's audience, an expired token, or a version outside 1 to 9 records
  nothing.
- **Migration** (`database.test.ts`, `migrations.test.ts`): migration 16's hash frozen, and the
  upgrade tests reading the new column as one added later.
- **Web**: component tests for each notice in the row and the open pane and for the badge; the
  browser suite (`apps/web/e2e/bridge-versions.spec.ts`), on a server of its own, makes real refused
  calls, one too old and one too new, and finds the danger notices on the row and in the open pane,
  the badge counting both, and all cleared once the sessions call at the current version. A built
  server serving one version cannot show behind, which the component, store and HTTP tests cover.
- **Bridge** (`tools.test.ts`): the same register body answered stating the bridge's version and a
  newer one, pending, approved and rejected, succeeds both times with the same fields, and the newer
  answer's message is the other's with a sentence added.
- **Agent compatibility** (`apps/bridge/src/released-bridges.compat.ts`): each released bridge on
  the agent API, its key approved, records its version on its next call and nothing else, read back
  as too old.

## Permanent docs

- `docs/architecture.md`: "Presence, quiet and stranded" (the recorded version, when it is written,
  how a session stands), "The sessions view's page" and the attention counts, "Versions of the APIs"
  and "Versions", the HTTP API's refusals and retired agent API and "Rate budgets" (the refused
  calls' budget), "Agent bridge" (the register sentence) and "Web UI" (the notices and the badge).
- `docs/web-ui.md` "The sessions view": what each notice means and what to do, and the badge.
- `docs/operator-api.md`: the version.
- `docs/operator-guide.md` "Upgrading": the red notice after upgrading the server past a plugin.
- ADR 0012, superseding ADR 0011's clause that a refused request is refused before anything it sent
  is read or recorded; ADR 0011 marked superseded in part, as ADR 0003 records one.
- `docs/live-testing.md` "Surfaces"; `docs/review-checklist.md` A12 and A19, where they say what a
  refused request may reach; CONTRIBUTING "The agent API", the agent compatibility gate and the
  checks table's "Browser" row.
