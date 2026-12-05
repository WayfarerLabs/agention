# Session monitoring and nudge: General API Low-Level Design

- Requirements: [FRD](frd.md); architecture: [HLA](hla.md); plan: [plan](plan.md)
- Date: 2026-12-01
- Status: Accepted by the effort lead, 2026-12-01, as the design for moving the stack onto the
  general API after the actor API (`docs/sdd/2026-11-29-actor-api/`) replaced the agent API and the
  operator API with it. Its two assumptions remain pending the operator.
- Assumes, pending the operator:
  - the nudge ships inside general API version 10;
  - the older-bridge rule (C1's clause on bridges that predate monitoring, M7's last sentence) is
    dropped.
- Holds while: no release is cut from `main` until the whole stack has merged. `main` already serves
  general API version 10 without monitoring, so a release before then would ship a version 10 server
  without the nudge and a bridge on the general API without monitoring, and both assumptions would
  fail. Operator ask 43 asks for exactly that hold.
  [What changes if the assumptions fail](#what-changes-if-the-assumptions-fail) says what each
  answer would change.
- Paths: `S/` is `apps/server/src/`, `A/` is `packages/api/src/` and `B/` is `apps/bridge/src/`.

The stack was built on the agent API at its versions 9 and 10 and on the operator API's session
reads. Both are gone from `main`: the bridge calls the general API at `/api/`, every request stating
`Agention-API: 10` with a token bound to its method and path, and every client but the web UI calls
the same one list of operations, each allowed to its callers by the authorization policy
(`S/policy.ts`). This design moves monitoring (#140, pull request 1a) and the nudge (#157, pull
request 2) onto that list. Nothing in the harness observer, the reporter's pacing, the derivations
or the web UI's views changes meaning.

## Operations

Three operations join the general list (`S/http/general-operations.ts`), with the paths, query and
body schemas and answers they had on the agent API, below `/api` rather than `/api/agent`:

| Operation       | Method and path                             | Scope           | Answer             | Delivery |
| --------------- | ------------------------------------------- | --------------- | ------------------ | -------- |
| `pollMonitor`   | `GET /api/s/:agent/:session/monitor`        | `threads:read`  | `{ replaced }`     | 1a       |
| `reportMonitor` | `POST /api/s/:agent/:session/monitor`       | `threads:write` | `{ replaced }`     | 1a       |
| `recordNudge`   | `POST /api/s/:agent/:session/monitor/nudge` | `threads:write` | `{ replaced, go }` | 2        |

Delivery 2 adds `nudge` to `pollMonitor`'s answer. The names and paths collide with nothing on the
list.

- **Policy.** Each takes the `agent` rule, the session's own signed requests alone, as
  `updateSession`, `listSessionThreads` and `waitForSessionThreads` do. No API key and no passkey
  reaches them, so the scopes a key may be granted (`grantable`) are unchanged.
- **Scopes.** As on the agent API. A session's registration holds `threads:write` over its own
  session, which covers all three; a scope of their own would add nothing while only the session
  calls them.
- **Registration.** `POST /api/registrations`, built by hand from its declaration
  (`S/http/registration.ts`), takes `background` in its body (`A/registrations.ts`), as the agent
  API's did: a background read marks the session connected, never its agent checked in, and never
  registers a key the server does not know.
- **The operator's reads.** No new operation. The fields monitoring and the nudge add ride the
  existing ones, which the web mount also attaches:
  - `listSessions` (`GET /api/sessions`, `sessions:read`) carries `presence.connected`,
    `presence.monitor`, `presence.last_nudge` and `threads.ignored`.
  - The thread reads, lists, counts and waits carry the same presence fields, `ignored` and
    `nudged_since_unread` in a thread's summary, and the `agent_read` filter's `ignored` value.
  - The thread summary shows presence only to the thread's audience (`toThreadSummary`), and the
    operator is the audience of every thread with a session, by passkey or by API key. A session's
    own reads never carry presence, so M8 holds through the actor model.

## Presence marking

On `main`, `signedRequestVerifier` marks the session seen as it authenticates, before the route
knows its operation. Monitoring needs the operation: a background request stamps `background_at`,
and every other approved request stamps the check-in.

- **A flag on the declaration.** `Declaration` gains `background?: true`, which the three operations
  set. One flag beside each declaration cannot drift from the list, as a set of names kept beside it
  could.
- **The general API marks, not the verifier.** `addOperations` passes the operation to its
  `authenticate` callback, as the stack's agent mount already did. The general API's callback runs
  the bearer verifier, whose signature stays as on `main`, and then, for a session's signed request,
  calls `markBackground` for a background operation and `markCheckedIn` for any other, still before
  the operation's own work and in a transaction of its own, so a call refused later counts.
  `signedRequestVerifier` marks nothing, and an API key or a browser session marks nothing.
- **Registration** marks after parsing its body, by its `background` flag, since that flag is in the
  body.
- **What marking stores.**
  - `markCheckedIn` stamps `last_seen_at` alone, with no API version, by the assumption.
  - Delivery 2's check-in also records `last_seen_pos`, for the exact order against messages and
    claims (HLA "The server").
  - `markBackground` stamps `background_at` on every background request, so a clock stepped back
    moves it back on the next.
  - `markSeen` goes, replaced by the two.
- **What reading derives.** A session is connected while `background_at` lies within the last minute
  and not after now, so a stamp left in the future by a clock stepped back keeps nothing connected.

## The older-bridge rule goes

Every bridge from before the general API is refused at the agent API's place before it can check in,
and every bridge on the general API reports its connection. With the nudge inside version 10, no
bridge without monitoring ever speaks the general API. So nothing in the stack needs the rule that a
session whose agent last checked in through an older bridge is never shown disconnected, and it
goes:

- the `last_seen_version` column;
- the version argument of the check-in;
- the derivation's branch (`monitoringAgentApiVersion` in `S/store/thread-reads.ts` and
  `S/store/sessions.ts`);
- `presence.connected` being absent for such a session, so `connected` is always present;
- the tests that pin a bridge back below monitoring.

The FRD's C1 and M7 keep their text until the operator answers.

## Versions

The stack's agent API versions 9 (monitoring) and 10 (the nudge) are dropped with the agent API, and
with them `monitoringAgentApiVersion`, `nudgeAgentApiVersion` and the downgrade that left `nudge`
out of an older bridge's poll (`S/http/agent-api-version.ts`). Monitoring and the nudge ship inside
general API version 10, which no release has served yet: ruling 11 of the actor API placed drafts
part 2 inside it the same way. Nothing in the general API branches on them.

## Migrations and ADRs

The numbers below assume drafts (#220) merges first, taking migration 16 and ADR 0012. Each number
lives where its file or position does, and in this document and the plan's boxes, so a renumber
touches no derivation:

- **Migration 17, monitoring** (1a). It is migration 16 until drafts #220 lands, then 17: its
  position in `S/database/migrations.ts` and the frozen hashes in `S/database/migrations.test.ts`
  are the only places that know it. It adds `background_at` and the `monitor_reports` table as
  before, and no `last_seen_version`.
- **Migration 18, the nudge** (2). It follows monitoring's, 17 until drafts lands and 18 after, in
  the same two places.
- **ADR 0013, session monitoring** (1a), renamed from `docs/adrs/0010-session-monitoring.md`.
- **ADR 0014, the nudge** (2), renamed from `docs/adrs/0011-the-nudge.md`.
- If the stack lands before drafts, ADRs 0013 and 0014 keep their numbers and 0012 stays free for
  drafts.
- The references to the ADRs in permanent docs follow the renames.

## The bridge

- **The reporter** (`B/reporter.ts`) calls `GeneralApi` (`B/general-api.ts`) in place of the agent
  API's client.
  - Its poll is `GET /s/<agent>/<session>/monitor`, with its query and a `wait` that lengthens the
    answer timeout, as `message_wait`'s does.
  - Its report is `POST /s/<agent>/<session>/monitor`, and the claim and outcome
    `POST /s/<agent>/<session>/monitor/nudge`.
  - Its pending reads are `POST /registrations` with `background: true`. The reporter keeps no
    expiry of its own: once the server prunes an expired pending registration, a background read of
    its key answers `not_found` and registers nothing, which ends the reporter.
  - Each request states `Agention-API: 10` and carries a token bound to its method and path, which
    the client already does.
- **The query** (`bridge`, `seq`, `claim`, `nudge`, `wait`) is outside the token, as every query is
  (`SECURITY.md` "The agent bridge"). A captured token could repeat its method and path with another
  query within its two minutes, as for every operation.
- **An older server.** A server without monitoring answers the poll `not_found`, which the reporter
  retries with its backoff, at most a minute apart, while the tools work as without monitoring.
  Inside version 10 no released server is without monitoring, so the reporter needs no version check
  of its own.
- **A replaced bridge** stops polling and reporting once the server answers it `replaced`, until its
  next tool call claims the session again, so its requests never keep a session connected after the
  bridge acting for it ends.
- **`register`'s answer** (T1, delivery 2) is unchanged, beside delivery 4's pass-through answers;
  nothing of monitoring reaches an agent's tool answer.

## The audit log

As ruled (FRD ruling 11): `reportMonitor` and `pollMonitor` record nothing, and `recordNudge`
records one event once a nudge settles sent, stopped or failed. The coverage test
(`S/audit/coverage.test.ts`) drives the two POST operations as a session's signed requests, the
caller the policy allows them.

## The OpenAPI document

`docs/api/openapi.json` is regenerated, never edited, and lists the three operations under the
general API with their schemas. Delivery 1a also folds in the simplification of `S/http/openapi.ts`
that delivery 4's review left open: with one mount documented, its `Mount` description goes.

## Tests

- **Moved to signed requests on the general API** (`harness.signed` in place of the agent API's
  requests):
  - `S/http/monitoring.test.ts`;
  - the monitoring drivers of `S/audit/coverage.test.ts`;
  - the bridge's `monitoring-test-support.ts`, whose stubs answer below `/api` and state
    `Agention-API: 10`;
  - the browser tests' agent (`apps/web/e2e/agent.ts`, delivery 1b).
- **Rewritten:**
  - the session read "on the operator API's session read" becomes `listSessions` with an API key
    holding `sessions:read`;
  - thread numbers within a session become thread ids, as threads are numbered across the system;
  - the policy test, which names every general operation, gains the three.
- **Added:**
  - a registration's background read by a pending, expired or revoked key marks nothing;
  - an API key's and the browser's calls to the monitor are refused and mark nothing;
  - a call that is not a background request marks a check-in alone, whatever its body, query or
    headers say;
  - a session's call to another session's monitor is refused and marks nothing of that session;
  - a background stamp after now keeps nothing connected;
  - a bridge another replaced keeps the session connected no longer than the one acting for it.
- **Deleted:**
  - the reporter's own expiry of a pending registration, which the server's refusal covers;
  - by the assumption, the version a check-in records, a session's presence through a bridge older
    than monitoring, a session pinned back below it, and the poll's answer to a version before the
    nudge.

## What changes if the assumptions fail

- **If a release is cut from `main` before the whole stack merges,** both assumptions fail at once:
  that release serves general API version 10 without monitoring or the nudge, and its bridge speaks
  the general API without monitoring. The two cases below then both apply.

- **If the nudge needs a version of its own** (11, with 10 still served), the general API gains the
  downgrade it lacks today. An answer to a request stating 10 leaves out:
  - `presence.connected`, `monitor` and `last_nudge`;
  - `ignored` and `nudged_since_unread`;
  - `threads.ignored`;
  - the poll's `nudge`.

  The three operations are refused to 10. The check-in keeps the version it came through.

- **If the operator keeps the older-bridge rule,** it needs a bridge on the general API without
  monitoring to exist, which only a release of one before the stack would make. The rule then
  returns, keyed on the general API version a check-in states, and with it `last_seen_version`.
