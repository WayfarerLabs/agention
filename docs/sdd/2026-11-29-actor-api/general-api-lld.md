# Actor API: General API Low-Level Design

- Status: Reviewed by the effort lead, who decided Q1 to Q6 as recommended; the operator confirmed
  Q7 (FRD ruling 11) ([decisions](#decisions)). Amended on 2026-11-30 to match the code after its
  review: the checks' place, a malformed version's refusal, `iat` dropped, the policy refusal's
  audit name, the parity test, and the commit split.
- Date: 2026-11-30
- Requirements: [FRD](frd.md) G1, G2, G3, A7, P1, P3, V1, C1 to C4, E1, E2 and rulings 2 to 12;
  architecture: [HLA](hla.md) "The target", "Authentication", "Who may call what", "Provenance",
  "Reads that answer for the caller", "Versioning"; plan item: the first box of "Delivery 2" in
  [the plan](plan.md); built on [delivery 1's design](identity-lld.md).
- Base: agention#222's head, 823d76b, which holds delivery 1 on `main` as merged through
  agention#221. `S/` is `apps/server/src/`, `A/` is `packages/api/src/` and `W/` is `apps/web/src/`;
  every `file:line` is at that commit.

Delivery 2 puts the general API at `/api/`: one operation list, served to API keys and signed
requests at version 10 and attached by the web mount for the browser session, with signed requests
bound to their request. The operator API is no longer served. The agent API stays served, unchanged
at version 9, until delivery 4 moves the bridge. This design settles what the HLA leaves open for
it. It designs nothing of the web-only routes becoming operations (delivery 3) or of the bridge
(delivery 4) beyond what delivery 2 must leave ready for them. Code and permanent docs written from
it state behavior in their own words, without requirement numbers or pointers here.

## Where the code goes

| Where                                                               | Holds                                                                                                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `A/general-api.ts` (new)                                            | `generalApi` (`version`, `oldest`), the header `Agention-API` and its version schema, as `A/agent-api.ts:13-25` holds the agent API's |
| `A/threads.ts`                                                      | `participant`, `participants` in place of `cursors`; `method` and `authority` on `message`                                            |
| `A/thread-lists.ts`                                                 | `bulkReadResult` answering `participants`                                                                                             |
| `A/registrations.ts`                                                | `boundTokenClaims`, beside `agentTokenClaims` (`A/registrations.ts:19`)                                                               |
| `A/agent-api-9.ts` (new)                                            | the agent API's version 9 answers, which the general answers no longer are: removed whole in delivery 4                               |
| `S/http/general-operations.ts` (new)                                | the one operation list, replacing `S/http/operator-operations.ts`, with the session's own operations and registration's declaration   |
| `S/http/general-api.ts` (new)                                       | the mount at `/api/`: the bearer selector, registration, the list                                                                     |
| `S/http/general-api-version.ts` (new)                               | the checks before the mount's routes: the operator API's address, requiring and stating `Agention-API`, the cookie refusal            |
| `S/http/registration.ts` (new)                                      | the registration route and marking a session seen, out of `S/http/agent-api.ts`, which both APIs serve                                |
| `S/http/verifiers.ts`, `S/auth/agent-tokens.ts`                     | `bearerVerifier`, which chooses by the bearer's form; the bound signed request                                                        |
| `S/http/agent-api.ts`, `S/http/agent-operations.ts`                 | the agent API at version 9, shaping the general answers to it                                                                         |
| `S/http/web-api.ts`                                                 | attaching the general list                                                                                                            |
| `S/http/operator-api.ts`                                            | deleted; `/api/operator` answers the refusal of [decision Q5](#q5-what-apioperator-answers)                                           |
| `S/http/app.ts`, `S/http/uploads.ts`, `S/http/deadlines.ts`         | the mount's place, and the paths and headers chosen by mount                                                                          |
| `S/policy.ts`                                                       | the `general` group in place of `operator`                                                                                            |
| `S/store/thread-reads.ts`, `S/store/marks.ts`, `S/store/threads.ts` | participants; the message's `method` and `authority`; the merged start's rules                                                        |
| `S/identity.ts`                                                     | the request origin's service `api` in place of `operator/v2`                                                                          |
| `S/http/openapi.ts`                                                 | the general API's mount in place of the operator API's                                                                                |
| `W/views/thread/`                                                   | participants, and a message a key wrote shown as the operator's program's                                                             |

## The mount at `/api/`

### Its place

`createApp` routes the agent API at `/api/agent` and the web mount at `/api/web`
(`S/http/app.ts:174-189`), and answers every other `/api/` path as `not_found`
(`S/http/app.ts:195-196`). The general API takes those other paths:
`app.route("/api", generalApi(...))` after the agent and web mounts, so `agent` and `web` stay
reserved first segments, and `operator` with them ([decision Q5](#q5-what-apioperator-answers)).

Its own checks are never a `use` on the sub-app: Hono copies a sub-app's `use("*")` to `/api/*`,
which would reach `/api/web` and `/api/agent` too. They are app-level middleware,
`requireGeneralApi` and `stateGeneralApiVersion` in `S/http/general-api-version.ts`, that act only
on the general API's paths: `/api` itself, or a path under `/api/` whose first segment is neither
`web` nor `agent` (`isGeneralApiPath`), so `/apiary` and `/api.json` stay the web UI's. The checks,
in order, before anything the request sent is read:

1. **The operator API's address.** `/api/operator` and every path under it are refused
   ([decision Q5](#q5-what-apioperator-answers)).
2. **The version.** `Agention-API` must state a version from `generalApi.oldest` to
   `generalApi.version` ([Versioning](#versioning)).
3. **No cookie.** A request carrying one is refused as `unauthenticated`, as the agent and operator
   mounts do today (`S/http/agent-api.ts:55-60`, `S/http/operator-api.ts:57-62`), so CSRF stays the
   web mount's alone.
4. **The bearer's verifier** ([The bearer's form](#the-bearers-form)), then the policy, then the
   scope, then the input, as `addOperations` runs them (`S/http/operations.ts:210-244`).

A path no operation names answers `not_found` once the version is served, and every answer states
`Agention-API`, refusals included.

### Registration

`POST /api/registrations` submits a session's key, or reads its state, as
`POST /api/agent/registrations` does (`S/http/agent-api.ts:66-85`), through the same route builder,
moved with marking a session seen to `S/http/registration.ts` so the agent API's removal deletes
whole files: it acts before any identity exists, so the policy does not decide it, and it spends the
same budgets. Its token is bound as every signed request on the general API is
([Signed requests bound to the request](#signed-requests-bound-to-the-request)), checked against the
key it submits. It shares its path with `listRegistrations`, a `GET`; the two methods route apart.

### The bearer's form

Delivery 1 settled the rule (`identity-lld.md` "The bearer's form", decision Q4); delivery 2 builds
it, as `bearerVerifier` in `S/http/verifiers.ts`, the general mount's `authenticate`:

- `Authorization: Bearer` and a value matching `apiKeySecret` (`A/api-keys.ts:17-20`: `agention_`
  and 43 base64url characters, no dot) runs `apiKeyVerifier` (`S/http/verifiers.ts:55-86`);
- a compact JWS, three base64url segments joined by exactly two dots, runs the general API's
  signed-request verifier ([below](#signed-requests-bound-to-the-request));
- anything else, a missing header included, is refused as `unauthenticated`, naming both forms, and
  spends `failedKeyAuth`, the shared budget of the method a malformed bearer most often is. Its
  message differs from a key's refusal, which stays one for every key-shaped bearer, unknown,
  revoked or expired, so neither says whether a key ever existed. `authenticateApiKey` then sees
  only key-shaped bearers, and its own check of the form goes.

Each verifier keeps its own budgets as delivery 1 moved them. Nothing matches both forms, since a
key has no dot, and a test holds it.

### Signed requests bound to the request

Today a token claims `aud`, the server's origin, and `exp` within five minutes
(`A/registrations.ts:19`, `S/auth/agent-tokens.ts:47-81`). On the general API a token is accepted
only for the request it was made for (FRD A7), its claims `boundTokenClaims`:

| Claim | Holds                                                  | Checked                                                                                                                           |
| ----- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `aud` | the general API's audience, `<origin>/api/`            | equal; the agent API's tokens, whose `aud` is the origin, are refused here, and these are refused there                           |
| `htm` | the request's method, as sent: `GET`, `HEAD` or `POST` | equal to the request's                                                                                                            |
| `htu` | the request's URL without query or fragment            | equal to `<origin>` and the path as sent, as `new URL` gives it: percent-encoding kept, dot segments resolved alike on both sides |
| `exp` | when it expires, in seconds                            | as today: after now, and at most 300 seconds ahead (`S/auth/agent-tokens.ts:74-80`)                                               |

A token missing `htm` or `htu` is refused. Any other claim is ignored: an `iat` would be the
client's own choice beside `exp`, which the server already holds to five minutes ahead of its clock,
so checking one against the other adds nothing. The verifier is `authenticateAgent`'s, given the
binding to check (`S/auth/agent-tokens.ts:102-130`), so the agent API keeps its own claims until it
goes. `htu` names the configured origin, never the `Host` the request carried, which `createApp`
already holds to the origin's host (`S/http/app.ts:135-140`). What the binding leaves, a body or
query replayed with a captured token within its lifetime, is the HLA's accepted residual risk.

### The identity and the audit log

The general mount builds the identity as delivery 1's verifiers do. Its request origin names the
service `api` (`S/identity.ts:45`), in place of `operator/v2`, which goes with the operator API; the
audit log names the general API's calls by it, as it named the operator API's.

## The operation list

### Merging the lists

`S/http/general-operations.ts` declares the one list: the operator list
(`S/http/operator-operations.ts:109`), whose 43 operations the general API serves under their names
and paths, plus the agent list's own (`S/http/agent-operations.ts:23-73`), with the changes the
HLA's "One operation per path" names:

| Today                                                                                                                                                             | General API                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `createThread` (agent, `S/http/agent-operations.ts:36`) and `startThread` (operator, `S/http/operator-operations.ts:183`), both `POST /s/:agent/:session/threads` | `startThread`, by its caller ([below](#starting-a-thread))                                                                              |
| `sendMessage` with `agentMessageSendInput` (agent) and with `messageSendInput` (operator) (`S/http/thread-operations.ts:40, 53-62`)                               | `sendMessage` with `agentMessageSendInput`: status only from the session, which the store already holds (`S/store/sessions.ts:215-230`) |
| `waitForThreads`, the session's wait (`S/http/agent-operations.ts:61`), and `waitForThreads`, the wait across sessions (`S/http/operator-operations.ts:150`)      | `waitForSessionThreads` and `waitForThreads` ([decision Q2](#q2-naming-the-two-waits))                                                  |
| `updateSession`, `listSessionThreads`                                                                                                                             | unchanged                                                                                                                               |

46 operations: the operator's 43, plus `updateSession`, `listSessionThreads` and
`waitForSessionThreads`. `/attention` stays a web route until delivery 3 makes it `countAttention`.

### Starting a thread

`startThread` takes `threadCreateInput` (`A/threads.ts:304-312`), the session's form, and answers by
its caller: a session starts a thread with the operator, as `createThread` does
(`S/store/threads.ts:677-695`); a person starts one on the session, as `startThread` does
(`S/store/threads.ts:701-714`), whose rules gain what the operator's narrower schema held
(`A/threads.ts:322-328`):

- **text is required**, `invalid_input` on `text` without it;
- **the requester's parts are refused**, asks and a topic, as `sendMessage` refuses them to the
  audience (`S/store/threads.ts:758-761`);
- **a status is refused**, as `statusOnWrite` already does for anyone but the session
  (`S/store/sessions.ts:225-228`);
- **references, pull requests and branches** are taken, as a person's `sendMessage` takes them.

Choosing the store function by the caller is what the operation is (who becomes the requester), not
who may call it; each store function keeps its own check of the caller
(`S/store/threads.ts:686-688, 709-711`). The replay digests stay `thread_create` and `thread_start`.
`threadStartInput` (`A/threads.ts:322-328`), which no route reads once the operator's start takes
`threadCreateInput`, goes, and the web UI's new-thread sheet sends `threadCreateInput`'s fields.
[Question 3](#q3-what-a-person-starting-a-thread-may-send) covers what the operator API's programs
see change.

### Participants

A thread's read marks are answered as its participants (FRD V1) in place of `cursors`
(`A/threads.ts:611`), wherever cursors are answered today: `getThread`, `markRead` and `markUnread`
(`A/threads.ts:625, 636-644`) and `bulkRead` (`A/thread-lists.ts:571`).

```ts
export const participant = z.object({
  actor: author, // a session or a person, as a message's author names them
  role: z.enum(["requester", "audience"]),
  read_through: sequence,
});
export const participants = z.array(participant); // requester first, then audience
```

`partyCursors` (`S/store/thread-reads.ts:420-434`) becomes `participantsOf`, reading the same two
marks with each party's author (`S/store/directory.ts:103`). The rest of a thread's derived state is
already the caller's. Two participants stay, in the store as in every answer.

### A message's method and authority

`message` (`A/threads.ts:495-513`) gains:

- **`method`**: `passkey`, `api_key` or `signed_request`, from `messages.method`, read beside the
  author (`S/store/thread-reads.ts:564-640`); absent for a message written before methods were
  recorded ([decision Q4](#q4-a-message-whose-method-was-not-recorded)).
- **`authority`**: whose authority the message speaks with, an `author`; the author, always, until
  delegation, computed rather than stored (FRD P3).

The server sets both from the identity that wrote the message; no request can.

### The agent API at version 9

The agent API stays served until delivery 4, and its contract is version 9: every change to it is a
new version (CONTRIBUTING "The agent API"), and version 10 is the general API's. So its answers keep
version 9's shape while sharing the handlers
([decision Q1](#q1-keeping-the-agent-api-at-version-9)): `A/agent-api-9.ts` holds version 9's
`message`, `cursors` and the answers holding them, and the agent list's thread operations shape the
general answer to them: `participants` to `cursors`, and `method` and `authority` left out of every
message, a `stale` refusal's `missed` messages included (`A/errors.ts:59-61`), which `ApiError`
carries as either version's messages. The agent list keeps `createThread` and its own
`waitForThreads`, and its OpenAPI entries stay as they are: the agent mount documents its own error
body, version 9's, whose `missed` holds version 9's messages, and a thread read keeps version 9's
field order, so every `/api/agent/` operation resolves as it did at `823d76b`. Delivery 4 removes
the module and the shaping with the agent API.

## Versioning

`A/general-api.ts` holds `generalApi = { version: 10, oldest: 10 }` and the header `Agention-API`,
whose value is a positive integer written without leading zeros, as the agent API's
(`A/agent-api.ts:21-25`), but with no default: a request without it is refused.

- **Required.** `requireGeneralApi` refuses a missing version, or one outside `oldest` to `version`,
  as `unsupported_version` (`A/errors.ts:12`), and a malformed one as `invalid_input` naming the
  header, as the agent API's header is read, before authentication or anything the request sent is
  recorded, as `requireServedAgentApiVersion` does (`S/http/agent-api-version.ts:27-54`). Its
  refusal is worded for any caller, a program as much as an agent's bridge, and names the served
  range and the fix: send `Agention-API` with the version the client speaks; for one below `oldest`,
  update the client; for one above `version`, upgrade the server.
- **Stated.** Every answer on the general mount states `Agention-API: 10`, refusals and its own
  `not_found` included, as `stateAgentApiVersion` states the agent API's
  (`S/http/agent-api-version.ts:20-25`); so does a body cut off by the listener's deadline, which
  chooses the header by path (`S/http/deadlines.ts:143-145`).
- **A range from 10.** With version and oldest both 10, no answer is reshaped. The first field added
  after 10 brings back the rule CONTRIBUTING "The agent API" states, for the general API: an answer
  to a request stating an older version leaves out what was added after it (FRD C1, ruling 8).
- **One rule for change.** Every change to the general API's contract bumps `version`, for the
  bridge and for programs alike; ADR 0005's in-place change of meaning does not apply to it, which
  the effort's ADR records (FRD E1).

## The authorization policy, merged

Delivery 1 keyed the rules by group and name (`S/policy.ts:79-141`, `identity-lld.md` decision Q1)
because the agent and operator lists repeat names. Delivery 2 changes the groups:

| Group      | Delivery 1                             | Delivery 2                            | Later                                    |
| ---------- | -------------------------------------- | ------------------------------------- | ---------------------------------------- |
| `agent`    | the agent list, 13 entries             | unchanged: the agent API at version 9 | removed with the agent API (delivery 4)  |
| `operator` | the operator list, 43 entries          | removed with the operator API         |                                          |
| `general`  |                                        | the one list, 46 entries              | gains the web-only features (delivery 3) |
| `web`      | the web mount's own routes, 21 entries | unchanged                             | keeps the browser mechanics (delivery 3) |

`MountOptions.group` becomes `"agent" | "general"` (`S/http/operations.ts:138`). The general group's
names are unique, the two waits included, so after delivery 4 a call is keyed by `general` and its
name, or `web` and the mechanic's. The general entries are the HLA's starting rules, each
reproducing what some mount allows today:

| Entries                                                                                                                                         | Rule                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| the nine thread operations, `startThread`                                                                                                       | person or session; passkey, API key or signed request; no recent |
| `updateSession`, `listSessionThreads`, `waitForSessionThreads`                                                                                  | `agent`: session; signed request                                 |
| the other 33: the thread list, its counts, neighbors and wait, the bulk actions, sessions, their logs, groups, tags, saved views, registrations | `operator`: person; passkey or API key                           |

A rule's actors and methods are a cross product, so the first row also names a person by signed
request and a session by key; enrollment allows neither pairing (`identity-lld.md` "Enrollment"), so
nothing reaches them. The sessions a session reaches stay its grants, checked by the store.

A key the policy refuses ([decision Q6](#q6-recording-a-key-the-policy-refuses)) answers as one
without the scope does: `not_found`. The mount asks `admitCall`, which takes the identity and throws
`policyRefused`, naming an API key for the audit log; the web mount's own routes ask the same
function.

## The web mount attaching the list

The web mount attaches the general list in place of the operator list (`S/http/web-api.ts:320-327`)
with the browser session, under the `general` group, so the web UI calls each operation the general
API serves, by the same handler and the same rule. The session's own operations are attached too,
and the policy refuses them to a passkey as `not_found`.

**The parity test** holds the web mount's own routes to one named list: the browser mechanics FRD G2
names (the session's read, the passkey ceremonies, signing out, turning this browser's notifications
on, refreshing them and removing its own device, and the old-address lookup while it is served), and
the web-only feature routes the plan names: what waits on the operator, key and passkey management,
Settings, transcription and the notifications Settings shows. Comments in plain terms mark the
entries that will become operations, and removing a device as one that will split: this browser's
own stays a mechanic, and another device's becomes an operation. It compares the mount's routes
(Hono's `routes`, as delivery 1's coverage test does, `S/http/admission.test.ts`) with the general
list's paths plus the named list, so a route added outside both fails.

**The web UI** moves with the answers:

- `participants` in place of `cursors`: the thread page reads the agent's mark from the requester
  participant (`W/views/thread/ThreadView.tsx:392, 894`), and the read and unread answers are
  `participants` (`W/views/thread/ThreadView.tsx:327, 494`, `W/views/thread/writer.ts:458`).
- **Provenance**: a message whose `method` is `api_key` reads as the operator's, marked as written
  by their program beside the author's name (`W/views/thread/Messages.tsx:1054`); `mine` stays keyed
  on the author (`W/views/thread/Messages.tsx:124`).
- The thread page's test answers move with it (`W/test-support.tsx:420-431`,
  `W/views/thread/thread-test-support.tsx:134, 159`).

## The operator API's replacement

The operator API is no longer served (FRD C2, ruling 5): `S/http/operator-api.ts`, its versions
route (`S/http/app.ts:190`) and its OpenAPI mount (`S/http/openapi.ts:57-80`) go, and
`/api/operator` and every path under it answer as [decision Q5](#q5-what-apioperator-answers)
settles. The commit that removes it is marked `BREAKING CHANGE`, as ADR 0005 asks.

The operator API guide (`docs/operator-api.md`) becomes the general API's guide for programs, with a
table mapping version 2 to it:

| Operator API version 2                                       | General API                                            |
| ------------------------------------------------------------ | ------------------------------------------------------ |
| `https://<origin>/api/operator/v2/<path>`                    | `https://<origin>/api/<path>`, with `Agention-API: 10` |
| `GET /api/operator`, the versions served                     | the `Agention-API` every answer states                 |
| every operation but those below                              | the same name, path, scope and body                    |
| an `operationId`, such as `operatorListThreads`              | `apiListThreads`: the prefix is `api`                  |
| `getThread`, `markRead`, `markUnread`, `bulkRead`: `cursors` | `participants`                                         |
| a message                                                    | gains `method` and `authority`                         |
| `startThread`: asks, a topic and a status dropped            | refused; references, pull requests and branches taken  |
| `sendMessage`: a status dropped                              | refused, as only the session reports its status        |
| `/attention`, web only                                       | still web only, until a later release                  |

## The OpenAPI document

`S/http/openapi.ts` documents the general API in place of the operator API: one mount, prefix
`/api`, tag `api`, the `Agention-API` parameter and answer header on every operation, and both
security schemes, the API key with the operation's scope and the signed request, offered on every
operation alike, so the document says nothing of which methods may call what (rulings 2 and 6).
Registration is listed under it. The agent API's mount stays documented at version 9 until delivery
4 ([decision Q1](#q1-keeping-the-agent-api-at-version-9)). `docs/api/openapi.json` is regenerated,
and the parity test (`S/http/api-docs.test.ts`) holds it to the declarations.

## Tests

- **The mount**: each operation of the general list answers an API key and a signed request as the
  rules say, the session's own refused to a key and the operator's refused to a session as
  `not_found`; a request with a cookie is refused; `/api/web` and `/api/agent` neither need nor
  state `Agention-API`.
- **The version**: a missing, lower and higher `Agention-API` are each refused as
  `unsupported_version`, and a malformed one as `invalid_input`, before anything is written or
  recorded; every answer states `Agention-API: 10`, a refusal, a `not_found` and a body the deadline
  cuts off included; `/apiary` and `/api.json` are the web UI's, without the header.
- **The bearer's form**: a key never parses as a compact JWS, nor a JWS as a key; anything else is
  `unauthenticated` and spends `failedKeyAuth`.
- **Bound tokens**: a token for the agent API is refused on the general API and one for the general
  API on the agent API; another method, another path, and a missing `htm` or `htu` are refused, and
  any `iat` is ignored; a different query is accepted; a `GET` token is refused on `HEAD`, and a
  percent-encoded path needs a token for the encoded form; registration takes a bound token for its
  key.
- **Merged operations**: a session's `startThread` is `createThread`'s, a person's is
  `startThread`'s, and a person's asks, topic or status, or no text, are refused;
  `waitForSessionThreads` and `waitForThreads` each answer their own.
- **Participants and provenance**: `getThread`, `markRead`, `markUnread` and `bulkRead` answer
  `participants`; a message answers the method of each writer, `authority` equal to its author, and
  no `method` for one written before the column.
- **The agent API at 9**: every agent answer, a stale refusal included, holds `cursors` and no
  `method`, `authority` or `participants`; the agent compatibility gate passes against released
  bridges, unchanged.
- **The policy**: the general group names exactly the 46 operations, each with the rule above; the
  `operator` group is gone; delivery 1's tests move to the general group. A key the policy refuses
  is recorded as `admitCall`, with the code `policy`. The audit coverage test drives every write the
  policy lets a session call through its signed requests on the general API, beside the operator's
  by passkey and key and the agent API's, so it survives the agent API's removal.
- **The web mount**: the parity test; the web UI's unit and browser tests on `participants`, and a
  browser test that a message a key wrote shows as written by the operator's program.
- **The operator API's tests** (`S/http/operator-api.test.ts`, `S/http/operator-files.test.ts`,
  `S/http/operator-wait.test.ts`) move to the general API with `Agention-API`, and one test holds
  what `/api/operator` answers.
- **The OpenAPI document**: regenerated, and the parity test.
- **Live**, per the plan: an API key reading and writing threads with `curl` on the general API, and
  refused without `Agention-API` and on the old operator API; a signed request refused on another
  URL; the web UI on the general list.

## Permanent docs

As the plan's delivery 2 box names, each in the commit whose behavior it describes: the effort's ADR
(FRD E1), superseding the parts of ADR 0001 and ADR 0003 it changes and saying ADR 0005's rule does
not apply to the general API; `docs/architecture.md` "HTTP API", "Operations", "Versions of the
APIs", "API documentation" and "An external issuer"; `SECURITY.md` "Security model" (the policy in
place of the mount boundary) and "API keys"; `docs/review-checklist.md` A4 and A18; the operator API
guide; `docs/web-ui.md`; CONTRIBUTING "The agent API" (the general API's rule beside it) and
"Generated API document"; README where it names the APIs; and, beyond the box,
`docs/development-context.md`, which names the operator API and an OpenAPI document of the operator
and agent APIs, and the operator guide's API keys section.

## Commit sequence

1. `docs(sdd): design the general API` (this document).
2. `refactor(server): verify signed requests bound to their request, and choose a verifier by the bearer's form`:
   `boundTokenClaims`, the general signed-request verifier and `bearerVerifier`, with their tests,
   consumed by commit 3.
3. `feat(server)!: serve the general API at /api/ in place of the operator API`: the mount, its
   version, registration, the one list with the merged `startThread`, the policy's `general` group,
   the web mount on the list, the operator API removed, the OpenAPI document regenerated, and the
   docs of each, with a `BREAKING CHANGE` footer. Its answers still carry `cursors`, which are
   version 9's, so the agent API needs no shaping yet and the web UI behaves unchanged, its edits
   only to a type and to the API keys section's naming of the API.
4. `feat!: answer a thread's participants and a message's method and authority`: participants,
   `method` and `authority`, the agent API's version 9 shaping, and the web UI reading participants
   and marking a key's message, with their docs, and a `BREAKING CHANGE` footer for programs moving
   from the operator API; the agent API is unchanged.
5. `docs(sdd): check delivery 2's boxes`, after the live run.

The general API's answers change in commit 4 without a version bump: both commits land in one pull
request, so no release serves commit 3's shapes, and the first release serving the general API
serves commit 4's.

## Out of delivery 2

- What waits on the operator as `countAttention`, opened to keys (ruling 6), and the other web-only
  features as operations with their scopes: delivery 3.
- The bridge on the general API, the agent API's removal, the usage skill's rule (FRD P2):
  delivery 4.
- More than two participants, delegation and reading `authority` (Out of scope).
- A body digest or a `jti` replay cache for signed requests (HLA "Signed requests bound to the
  request").

## Sequencing with drafts and live threads

The drafts and live threads effort, merged to `main` as a design (agention#215), plans an agent API
version 10, migration 15, a decision record and web-mount draft routes
(`docs/sdd/2026-11-29-drafts-and-live-threads/hla.md:258-265`, its plan "P1" and "P2"). Delivery 1
took migration 15 (agention#222), and this design takes version 10 for the general API, which FRD C1
names ([decision Q7](#q7-version-10-and-the-drafts-effort)). Its draft routes, if they land first,
join the parity test's temporary list.

## Decisions

The effort lead decided Q1 to Q6 as recommended on 2026-11-30; the operator confirmed Q7 (FRD ruling
11). Each records the option taken and the alternatives considered.

### Q1. Keeping the agent API at version 9

Taken: the agent API's answers are shaped to version 9 through `A/agent-api-9.ts`, removed whole in
delivery 4, its OpenAPI entries keeping version 9's schemas. Considered: answering the new fields at
version 9, which breaks the rule that every change bumps the version; moving the bridge in delivery
2, folding delivery 4 in.

### Q2. Naming the two waits

Taken: the session's wait is `waitForSessionThreads`, beside `listSessionThreads`; the operator's
keeps `waitForThreads` and `/wait`, the name and path its programs and the web UI already know.
Every `operationId` changes anyway, from `operator` and the name to `api` and the name, which the
guide's mapping table states; keeping the name keeps that the only change. Considered: renaming the
operator's, a second change for its programs on top of the prefix.

### Q3. What a person starting a thread may send

Taken: asks, a topic and a status are refused, as `sendMessage` refuses them to the audience;
references, pull requests and branches are taken. Considered: dropping them as the operator API does
today (`A/threads.ts:315-321`), a documented field silently ignored.

### Q4. A message whose method was not recorded

Taken: `method` is left out, as every answer here leaves out what a row holds as `NULL`
(`S/auth/api-keys.ts:66-76`), and its description says so. Considered: `method: null` in every
answer.

### Q5. What `/api/operator` answers

Taken: every request to `/api/operator` or under it answers `unsupported_version`, saying the
operator API is no longer served and to call the general API at `/api/` with `Agention-API`.
Considered: the general API's own answer, a version refusal or `not_found`.

### Q6. Recording a key the policy refuses

Taken: a new audit failure, `admitCall`, named for the check at the mount that refuses the call,
with the operation and its activity, beside `authorizeScope` (`S/audit/actions.ts:533`), and a
refusal code `policy` beside `scope` (`S/errors.ts:4-8`), within the key's budget. Considered:
recording nothing, which leaves a leaked key probing the session's operations without a trace.

### Q7. Version 10 and the drafts effort

An operator question, since the answer may change FRD C1 and ruling 8. Confirmed by the operator
(FRD ruling 11): the general API takes 10, and the drafts effort's read-mark change ships inside it
rather than taking a version of its own, with no release serving 10 before both land (ruling 12);
FRD C1 stands; the version lives in one constant, `generalApi`, so another answer is a one-line
change. Considered: the drafts effort first, the general API then starting at 11 with oldest 11 and
FRD C1 and ruling 8 amended.
