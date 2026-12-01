# Separate releases: the bridge-is-behind signal LLD

- Status: Built in delivery 2
- Date: 2026-11-30
- Requirements: [FRD](frd.md) U2 and U3 as amended by rulings 5 and 6; [HLA](hla.md) "The
  bridge-is-behind signal"; [plan](plan.md) delivery 2
- Code cited at the delivery's base, `main` at 325588a, unless a path is the delivery's own

This settles what the HLA leaves to delivery 2: the session column and when it is written, the
sessions read's new field, the web UI's notice and the bridge's register sentence. It lands on its
own, before the release lines and without the server-only contract split (ruling 6), so it uses the
packages as `main` has them.

## What is compared

The bridge speaks the general API (`packages/api/src/general-api.ts:11-13`): every request states
its version in `Agention-API`, and `requireGeneralApi`
(`apps/server/src/http/general-api-version.ts:50-92`) refuses, before any route reads it, a request
stating none or one outside `oldest` to `version`. A bridge is behind when the version it states is
below the newest the server serves, `generalApi.version`: the server then offers something the
bridge cannot use, while both still work. The refusals stay what they are, the hard failures outside
that range; the signal covers only the case inside it.

## The version this delivery moves

The sessions read's new field is a change to the general API's contract, so `generalApi` moves from
10 to 11 (CONTRIBUTING "The general API"). No release speaks 10: v0.8.0's bridge speaks agent API 8,
and the general API is unreleased. So `oldest` moves to 11 with it, a maintainer's decision the
operator is asked for, and the server needs no answer that leaves the field out for an older
version. A build from before this delivery is refused with the update message, as any client below
`oldest` is.

Until a released bridge speaks a version below a newer server's, nothing is marked on a real
installation. The tests and the live run prove the signal against a server one version ahead.

## The column

Migration 16 adds `sessions.general_api_version INTEGER CHECK (general_api_version >= 1)`: the
general API version stated on the session's latest approved call, null until its first one. It is
appended to `migrations` (`apps/server/src/database/migrations.ts`), and its hash frozen with the
others. An `ADD COLUMN` gives every existing row null, so a session is unmarked until it calls
again. The upgrade tests' `laterColumns` lists it, so earlier migrations' rows still compare whole.

## When it is written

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
  general_api_version = :version
WHERE id = (SELECT session_id FROM registrations WHERE id = :registration AND status = 'approved')
  AND (<due> OR general_api_version IS NOT :version)
```

A call that changes neither matches no row and writes nothing, as a call within the minute does
today. The name stays true: it records the sighting, and the version the session was seen speaking
is part of it.

The version is the one `requireGeneralApi` checked: it sets `generalApiVersion` on the request's
context (`GeneralApiEnv`), and both callers of `seen` read it there, so the version recorded is the
version served. A served version is at most the server's own, so it fits a number. Only
`signedRequestVerifier` reads the variable, so only it and the general mount carry `GeneralApiEnv`;
the web mount's verifiers are unchanged.

A session two bridges share records whichever called last, which is the session's state: the notice
shows while the older one is the latest to call.

## When a session is behind

A session is behind when it is live, its recorded version is not null and it is below
`generalApi.version`. Live is ruling 5's: an approved registration and a latest state other than
`stopped`, the two of the stranded-thread conditions in `threadsSeen`
(`apps/server/src/store/thread-reads.ts:247`) that are not quiet. `listSessions` already loads both
for the page (`apps/server/src/store/sessions.ts:402-411` and its `SELECT`), so `toSummary` compares
with no new query. Quiet stays out: a running session that has not called for a while is still one
whose fix applies. A stopped or revoked session is not marked, since restarting it is no fix; one
started again, or approved afresh, is marked again while still behind, with no code beyond the read.
The server's version is read, never stored, so a server upgrade marks every live session recorded at
the old version at once, before it calls again: the reason for a column rather than a value in
memory.

## The sessions read

`sessionSummary` (`packages/api/src/sessions.ts:205-219`) gains `bridge_behind: boolean`, always
present, with a description in the generated document. The web mount and the general API serve the
read from one declaration, `listSessions` in `apps/server/src/http/general-operations.ts:325-332`,
so the web UI and API keys get it together; `docs/api/openapi.json` is regenerated.

Why `bridge_behind`:

- **It names what is measured.** The plugin only starts the bridge, `agention-mcp`, which an
  operator can also run on its own (ruling 6), so the bridge is what is behind; the fix names both.
- **A boolean, not the version.** U2 asks for the status, and the server is what knows its own
  version, so it compares rather than every client. A recorded version could be added later as
  another field.
- **On the summary, not in `presence`.** `presence` is shared with thread summaries; this status
  belongs to the session.
- **Always present**, as `presence.quiet` is, so a client tests one boolean.

## The web UI's notice

`Summary` in `apps/web/src/views/sessions/SessionRow.tsx`, which the row and the open session beside
the rows share, renders a behind session's `<p className="notice warning">` after the
`.session-summary` element, a direct child of `li.session-row` and of `.session-open`, where their
other notices sit (`apps/web/src/styles.css:2999-3001` and `:3029-3031`). It shows folded and
unfolded, so the fix is readable without opening the session. It says the session's Agention bridge
is older than the server and cannot use everything it offers, and the fix: update the Agention
plugin, or `agention-mcp` where it runs on its own, on the agent's host to its newest release and
restart the session. A current session shows nothing. The text is fixed, with nothing from the
server in it.

A chip among the row's facts was rejected: the facts are a wrapping line of short words, and the fix
is a sentence the operator acts on. The agent's header does not roll it up: each session's bridge is
the one on its own host.

## The bridge's register sentence

The bridge reads the server's stated version on every answer and refuses one older than its own, or
none (`#requireVersion`, `apps/bridge/src/general-api.ts:397-408`), but `request` returns only the
body (`general-api.ts:146-171`, `#answer` at `:351-358`). `#requireVersion` returns the version it
accepted, and `GeneralApi` gains `answered(key, request)`, which returns the body with that version;
`request` returns `answered`'s body, so no other caller changes. `Session.#submit`
(`apps/bridge/src/session.ts:199-219`) uses `answered` and returns the version beside the state.

`register` (`session.ts:87-117`) appends one sentence to its `message` when the answer it reports,
the last submit's, states a version above the bridge's `generalApi.version`: the server serves a
newer version of its API than this session's bridge, so tell the operator to update the Agention
plugin on this host, or `agention-mcp`, to its newest release and restart this session, resuming it
to keep this conversation, and carry on meanwhile. It is added for every status, and changes neither
the answer's fields nor whether the call succeeds (U3). A thread tool's own registration check adds
nothing: U3 places the signal at registration.

The bridge compares only versions, never releases, so a bridge from this delivery on relays the
signal from any later server that moves the general API; earlier bridges call the agent API, which
the server refuses.

## Tests

At their boundaries, asserting fields, statuses and the notice's presence, never wording:

- **Store** (`presence.test.ts`): an older and the current version recorded as stated; a session
  never seen not behind; a changed version written within the minute while `last_seen_at` holds; an
  unchanged version within the minute writing nothing; a revoked registration recording nothing; a
  behind session that reports `stopped` unmarked, and marked again once it reports `working`; a
  behind session whose registration is revoked unmarked. The store records any version, so these
  record `generalApi.version - 1` directly.
- **HTTP** (`apps/server/src/http/general-api-older.test.ts`): the server at HEAD serves one
  version, so this suite mocks `generalApi` as `{ version: V + 1, oldest: V }`, a server one version
  ahead. A signed call stating the older version marks the session and one stating the current
  clears it, and an approved key's registration does the same, since `register` is the call that
  clears the notice after an update. No setting in the server fakes a version.
- **Migration** (`database.test.ts`, `migrations.test.ts`): migration 16's hash frozen, and the
  upgrade tests reading the new column as one added later.
- **Browser** (`apps/web/e2e/bridge-behind.spec.ts`): the built server serves one version, so the
  suite starts its own server and writes an older version into that server's database, as
  `files.ts`'s `removeContents` already reaches into it; then the notice shows on the row and in the
  open session as a direct child of each, another session shows none, and it is gone once the agent
  calls at the current version.
- **Bridge** (`tools.test.ts`, beside its version tests): the same register body answered stating
  the bridge's version and a newer one, pending, approved and rejected, succeeds both times with the
  same fields, and the newer answer's message is the other's with a sentence added.
- **Agent compatibility** (`apps/bridge/src/released-bridges.compat.ts`): a release calling the
  agent API records no version, with nothing else. No released bridge calls the general API yet, so
  an assertion on `bridge_behind` in that branch could never run; it joins the suite with the first
  such release.

## Permanent docs

- `docs/architecture.md`: "Presence, quiet and stranded" (the recorded version, when it is written,
  when a session is behind), "The sessions view's page" (the field), "Versions of the APIs" and
  "Versions" (11), "Agent bridge" (the register sentence) and "Web UI" (the notice).
- `docs/web-ui.md` "The sessions view": what the notice means and what to do.
- `docs/operator-api.md`: the field and the version.
- `docs/operator-guide.md` "Upgrading": the notice as the sign to update the plugin.
- `docs/live-testing.md` "Surfaces": the notice, the field and the register sentence.
- CONTRIBUTING's checks table, "Browser": the notice.
