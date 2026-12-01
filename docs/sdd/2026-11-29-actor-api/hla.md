# Actor API: High-Level Architecture

- Requirements: [FRD](frd.md); research: [prior art](prior-art-research.md); plan: [plan](plan.md)
- Owner: the effort lead. Facts about the current code cite `origin/main` at `57e4670` (0.8.0), with
  those system-wide thread numbers moved re-cited at `94905a6`. This effort lands after system-wide
  thread numbers (agention#211 and #217, FRD ruling 3), which cuts the agent API over to version 9
  alone, moves threads to `/t/:id`, and serves operator API version 2 alone; where this design names
  a thread's path or a version, it builds on that.

## Where we start

| Surface             | Credential                                    | Versioning                                     | Operations                                                         |
| ------------------- | --------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ |
| `/api/agent/`       | signed request: an Ed25519 JWS per request    | `Agention-Agent-API` header, version 9 alone   | the thread operations, plus registration, status, the session wait |
| `/api/operator/v2/` | API key, `Authorization: Bearer agention_...` | the path; additive, meaning may change (ADR 5) | the thread operations, plus the operator operations                |
| `/api/web/`         | browser session cookie from a passkey sign-in | none                                           | the operator operations, plus web-only routes                      |

- **Identity.** Every authenticated request resolves to an `Identity` of actor, credential, grants
  and origin (`apps/server/src/identity.ts:47-52`); registration, the passkey ceremonies and the
  browser session's own read run before one exists. `Credential` is a union of three kinds,
  `registration`, `browser_session` and `api_key` (`identity.ts:17-20`), each built in its own place
  (`identity.ts:58-104`, `auth/api-keys.ts:230-235`). The browser session carries what several
  protections key on: its creation time for the recent sign-in (`auth/browser-sessions.ts:208-237`),
  its id for device ownership (`store/notifications.ts:342`), signing out and the audit log.
- **Scopes.** Seven scopes (`packages/api/src/scopes.ts:7-15`), checked by the mount before any
  input is read (`http/operations.ts:211-213`) and again inside the store's transaction
  (`identity.ts:172-210`, `store/store.ts:79-93`). A browser session holds every scope, a key its
  own, a registration `threads:write` over its own session.
- **Operations.** Declared once with schemas, scope and handler (`http/operations.ts:62-131`). The
  thread operations are shared by all three mounts (`thread-operations.ts`); the operator list is
  served on the operator and web mounts (`operator-api.ts:68`, `web-api.ts:320-328`); the agent list
  only on the agent mount. One path names different operations on different mounts:
  `POST /s/:agent/:session/threads` is `createThread` for an agent and `startThread` for the
  operator, and `sendMessage` takes a body with the session's status on the agent mount only
  (`agent-operations.ts:72`, `operator-operations.ts:181`). The web-only routes are plain routes
  with no declared scope and no OpenAPI entry.
- **The mount is a layer of defense.** No credential works on another's surface (`SECURITY.md`
  "Security model"; checklist A4): a key reaches only the operator mount's list, and a registration
  only the agent mount's. Being left out of a mount's list makes an operation unreachable there.
- **Actors in the store.** `actors` holds exactly one of a session or a person
  (`database/migrations.ts:45-50`), `people` holds exactly one row (`migrations.ts:17-22`), threads
  name a requester and an audience actor, and read and archive marks are per actor. Messages record
  the writing actor and, for an agent, its registration (`migrations.ts:190-191`); a person's
  message records nothing of whether a browser session or an API key wrote it
  (`store/threads.ts:134-136, 251`).
- **Already read for the viewer.** A thread's summary is the viewer's
  (`packages/api/src/threads.ts:563-605`), its unread state is read against the other party's marks
  (`store/thread-reads.ts:118-120`), and open asks are the caller's (`store/marks.ts:119`). What
  names two fixed sides is the read cursors, answered only as requester and audience
  (`thread-reads.ts:414-434`), and the merged operations below. `findOperator` reads the one person
  (`store/directory.ts:15-25`), and the web UI treats every person-authored message as "you"
  (`apps/web/src/views/thread/Messages.tsx:115-116`).
- **Authority today.** The usage skill tells agents that a message whose author is a person is the
  operator speaking, set "from their passkey sign-in"
  (`apps/agent-plugin/skills/agention/SKILL.md:170-176`). A message written with an API key is also
  the person's (`store/threads.ts:236-259`), as ADR 0003 intends, but nothing tells an agent which
  it is, and the skill's wording is wrong for it.

## The target

```mermaid
flowchart LR
  B[Bridge] -->|signed request| G
  K[Programs with API keys] -->|API key| G
  W[Web UI] -->|cookie, CSRF| M[Web mount]
  subgraph Server
    G[General API /api/, version 10] --> P
    M --> P
    P[One authorization policy] --> O[One operation list] --> S[Store: scopes re-checked]
  end
```

Two mounts, one operation list, one authorization policy and one version line:

- **The general API** at `/api/`, beside the reserved first segment `web` (and `agent` while the
  agent API is served). It serves the operation list to API keys and signed requests (FRD G1), at
  version 10.
- **The web mount** stays at `/api/web/`, in process (FRD G2). It attaches the same list with the
  browser session, plus the browser mechanics. Parity holds by construction, and a test holds the
  web mount's own routes to the named mechanics.
- **One more web route, from system-wide thread numbers.** Its lookup from an old per-session web
  address to a thread (`GET /s/:agent/:session/threads/:number/id`, web mount only) serves old
  browser addresses, old service workers' notifications and draft moves, and its E1 keeps the
  per-session number out of both APIs. It is a browser mechanic for as long as that effort serves it
  (FRD G2, ruling 9): kept on the web mount and named in the parity test's list. When it goes is
  that effort's decision, not this design's.
- **The agent API and the operator API are no longer served** once the bridge has moved (FRD C1,
  C2): no frozen mount remains. A plugin speaking the agent API is refused with its fix, and the
  operator API guide maps each operator API version 2 operation to the general API's.

## Authentication

### Verifiers

- **One function per method.** A verifier takes a request and answers an identity, or refuses. Only
  it knows its method: the cookie, CSRF and `Origin` for passkey sessions; the hash lookup for keys;
  the JWS checks for signed requests. It also picks its method's failure budget (`failedKeyAuth`,
  `failedAgentAuth`).
- **Which one runs.** The web mount runs only the passkey verifier and refuses `Authorization`, as
  today. The general API and the agent mount refuse any request carrying a cookie, as the agent and
  operator mounts do today, so CSRF stays a web mount concern alone. On the general API the bearer's
  form picks the verifier: an API key matches `agention_` and 43 base64url characters, with no dots;
  a signed request is a compact JWS. Nothing matches both, and a test holds it.

### The identity

What every operation sees (FRD A1):

| Field        | Meaning                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------- |
| `actor`      | the person or session acting                                                                |
| `method`     | `passkey`, `api_key` or `signed_request`                                                    |
| `credential` | the method's own record, as today's union: the browser session, the key or the registration |
| `signedInAt` | when the passkey sign-in behind a browser session happened; absent for other methods        |
| `grants`     | the credential's sessions and scopes within the actor's ceiling                             |
| `origin`     | the mount and request, for the audit log, as today                                          |

The browser session stays the passkey method's credential, a short-lived one derived from a passkey
sign-in, so device ownership, signing out and the audit log keep keying on its id. `signedInAt` is
what the recent-sign-in requirement reads, so that check leaves method-specific code
(`signedInSession` today).

### Credentials stay in their own tables

Each method keeps its record where it is: `passkeys` and `browser_sessions`, `api_keys`, and
`registrations`. Their foreign keys already say which actor type each belongs to
(`api_keys.person_id`, `passkeys.person_id`, `registrations.session_id`), which is FRD A3's rule
held by the schema.

A single `credentials` table over them was considered and left out:

- a pending registration has no actor yet (its session exists only once approved,
  `migrations.ts:68`), so it is a request to enroll, with its own states (pending, approved,
  rejected, revoked), not a credential;
- a passkey's row would carry nothing (every scope, always active, never expiring), while the bearer
  the server checks is the browser session;
- it would replace the schema's per-type ownership with a runtime check, and touch some 110 query
  lines in 32 files;
- audit events already name credentials as `api_key:N` and `registration:N`, immutable by trigger,
  and a new id space would disagree with them.

The identity's `method` and `credential` are the unified view operations need. A method added later
brings its own table and verifier (FRD A2).

### Enrollment

Each method's enrollment checks only FRD A3's actor-type pairing and A6's who enrolls for whom. With
which method and how recent a sign-in it may be done is the policy's entry for the enrolling
operation (Who may call what), so swapping the policy alone changes it:

| Method         | Who enrolls it, for whom                                                                 |
| -------------- | ---------------------------------------------------------------------------------------- |
| passkey        | the person, for their own account, or the CLI's passkey link, which also replaces them   |
| API key        | the person, for their own account                                                        |
| signed request | the session submits its key (pending); the operator approves it, with `sessions:approve` |

### Signed requests bound to the request

Today a signed request's token claims only its audience and expiry
(`packages/api/src/registrations.ts:19`, `apps/server/src/auth/agent-tokens.ts:68-80`), so a
captured token works for any request until it expires, up to five minutes. On the general API (FRD
A7) a token also carries:

- `aud`: the general API's own audience, `<origin>/api/`, so a token made for the agent API is never
  accepted in its place while both are served (Delivery 2 to Delivery 4);
- `htm` and `htu`: the request's method and its URL without the query, compared with the request it
  arrived on, as DPoP does.

The general API refuses a signed request missing any of them. Registration on the general API
(`POST /api/registrations`) takes a token bound the same way, checked against the key it submits.

What it leaves, as accepted residual risk: a token covers neither the body nor the query, so whoever
captures one in transit can repeat that method and path with another body within its lifetime. TLS
and the short lifetime bound that; a body digest would cost hashing every upload on both sides. A
`jti` replay cache would add only refusing an exact repeat, at the cost of state on every request.

## Who may call what

### One authorization policy

Who may call an operation is decided in one place, one policy, apart from the operations (FRD G3,
rulings 2 and 6). An operation's declaration keeps what it has today, its schemas, its handler and
its scope, and says nothing of methods, actor types or sign-in recency, so neither the API's
contract nor its OpenAPI document has any notion of "passkey only".

- **Its input** is the identity (actor type, method, `signedInAt`, scopes) and the operation's name;
  its answer is allow or refuse.
- **Its rules** are data in one module: for each operation, the actor types, methods and sign-in
  recency it allows. An operation the policy does not name is refused to every caller, so a new
  operation reaches nothing until the policy says so.
- **Where it runs.** Every mount asks it before reading any input, and the store's scope check
  confirms the scope inside the transaction, as today. For an entry that needs a recent sign-in, the
  store asks the same policy again inside the protected operation's transaction, with the time then,
  as `auth/api-keys.ts:128-130` checks recency today: a request admitted just inside ten minutes
  whose body finishes after them is refused, as today. One definition, asked at both points; no
  second rule set.
- **Swappable.** Changing who may call an operation, such as letting a key manage Settings, is one
  change to the policy's rules; replacing the policy, for thread grants or more than one person, is
  one change to that module. No operation, schema or route changes either way.
- **Held by tests** over the policy's rules: every operation in the list is named, each starting
  entry below holds, and a request admitted inside the recent-sign-in window whose protected work
  runs after it is refused.

The policy's starting rules, which keep today's protections (FRD A4) and open what waits on the
operator to keys (ruling 6):

| Operations                                                                                                                                                                                              | Actors                                             | Methods                          | Recent sign-in   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------- | ---------------- |
| a thread and its messages, marks, files and uploads, as a participant                                                                                                                                   | person, session                                    | passkey, API key, signed request | no               |
| a session's own thread list and wait                                                                                                                                                                    | session (its own)                                  | signed request                   | no               |
| report a session's status                                                                                                                                                                               | session (its own)                                  | signed request                   | no               |
| start a thread                                                                                                                                                                                          | session (with the operator), person (on a session) | all three                        | no               |
| the thread list with its filters, counts and neighbors, the wait across sessions, sessions, a session's log, groups and tags, registrations and their approval, saved views, what waits on the operator | person                                             | passkey, API key                 | no               |
| create, list and revoke API keys; add, rename and remove passkeys; change Settings; transcribe                                                                                                          | person                                             | passkey                          | yes, where today |
| read Settings                                                                                                                                                                                           | person                                             | passkey                          | no               |
| which saved views notify; the devices Settings lists, and removing one                                                                                                                                  | person                                             | passkey                          | yes, where today |

Registration stays a route of its own, authenticated by the key it submits, as today. Turning this
browser's own notifications on or off stays a browser mechanic on the web mount (FRD G2), with the
recent sign-in turning on needs today; removing a device through the general API always needs a
recent sign-in, since the policy cannot see which device a request names, where today removing this
browser's own needs none (`store/notifications.ts:343-345`).

What `SECURITY.md` "Isolation" and checklist A3 keep from agents stays the operator's: presence,
stranded and ignored, groups, tags, saved views and the thread list's filters on them. They are
answered only by operations the policy gives the person alone, and the thread read answers presence
and stranded only to the audience, as `packages/api/src/threads.ts:572-575, 603-604` do today.

### What replaces "no credential works on another's surface"

`SECURITY.md` and checklist A4 promise today that a credential works only on its own mount. With one
general API that promise becomes: a credential reaches only the operations the policy allows its
actor type and method, and the store's scope check confirms it, as today. The mount boundary was a
second layer between an agent and the operator-only operations, and it goes; the policy, held by its
tests, is what remains (Risks).

### Scopes

Scopes stay as today, with what waits on the operator under `threads:read`, and the operations that
leave the web mount get scopes of their own: `keys:read` and `keys:write`, `passkeys:read` and
`passkeys:write`, `settings:read` and `settings:write`, `transcriptions:create`, and
`notifications:read` and `notifications:write`. A browser session holds every scope, as today, so
the web UI is unchanged. The scopes and the policy are independent: the policy decides which methods
may call an operation, and the scope which credentials. Opening one of these operations to keys is
then a change to the policy, after which only a key holding its scope reaches it, never every key.
Settings offers a new key only the scopes whose operations the policy opens to keys, read from the
policy rather than kept beside it. A key reaches what it reaches today plus what waits on the
operator, which reverses the operator API's ruling 11 ("`/attention` stays web-only") as the
operator ruled (ruling 6).

## Provenance

- **Recorded.** `messages.method` holds the writing credential's method for every message from this
  effort on (`passkey`, `api_key` or `signed_request`). Messages are append-only by trigger, and
  older messages keep `NULL`, answered as not recorded (FRD P1).
- **Answered.** A message's answer adds `method`, and `authority`, which is the author until
  delegation, computed rather than stored (FRD P3). A key's name is not shown, as `SECURITY.md` says
  a key-written message records no key.
- **Read.** The usage skill's rule keys on the author, as today (FRD P2): a message whose author is
  the operator is the operator speaking, through any method, and `method` says whether they typed it
  or their program wrote it. The web UI shows a key-written message as the operator's, marked as
  written by a program.
- **Delegation, not impersonation.** When delegation comes, an agent answering for the operator
  writes as itself with the operator's authority, as RFC 8693 separates the acting party from the
  subject and GitHub shows an app acting for a user with the app's badge. No credential lets one
  actor write as another, the masquerade Matrix application services and Zulip's `can_forge_sender`
  allow (research, sections 1 and 2). How agents read such a message is that effort's decision.
- **Set by the server.** Author, method and authority come from the identity, never the request.

## Reads that answer for the caller

- **Participants.** A thread read answers `participants`, each with its actor, its role (requester
  or audience, on which answers and withdrawals depend) and its read mark, in place of the
  `requester` and `audience` cursors. The rest of a thread's derived state is already the caller's.
- **One operation per path.** Where today's mounts serve two operations on one path, the general API
  serves one, whose rules follow the caller:

| Today                                                                  | General API                                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `createThread` (agent) and `startThread` (operator), same path         | `startThread`: a session starts one with the operator, a person one on a session |
| `sendMessage` with the session's status (agent) and without (operator) | `sendMessage`, whose body may carry the status only from the session itself      |
| `/attention` (web only)                                                | `countAttention`, the operator's waiting counts                                  |

- **Two lists and two waits stay.** A session's own list and wait (`/s/:agent/:session/threads`,
  `/s/:agent/:session/wait`) and the operator's across sessions (`/threads`, `/wait`) already have
  their own paths, and they answer different things: the operator's carries filters, groupings,
  counts and presence an agent never sees. Merging them would mean refusing most of one to a
  session, so each stays its own operation for its own actor type.
- **Two participants stay.** The store keeps a requester and an audience (FRD V1).

## Versioning

- **One line, continued.** After system-wide thread numbers the agent API is at version 9 alone. The
  general API continues the line at version 10, stated in the header `Agention-API` on every answer,
  refusals included.
- **Required.** A request without `Agention-API`, or with a version the server does not serve, is
  refused before anything it sent is recorded, with the fix, so a program never silently gets
  another version's answers (FRD C1).
- **A range from 10.** The cutover happens once (ruling 8): the general API's oldest version is 10,
  and later versions keep serving every version from it, leaving out the fields added after the
  version a request states, as the agent API's rule does, so a plugin left as it was keeps working
  when the server is upgraded and the separate-releases effort's "behind" stays a notice, not a
  refusal. The range check is `requireServedAgentApiVersion`'s (`agent-api-version.ts:27-54` at
  `823d76b`), reworded for any caller and without its missing-header default. System-wide thread
  numbers deletes the answer reshaping, since nothing needs it at one version; with only 10 served
  the general API needs none either, and the reshaping returns with the first field added after 10,
  as `CONTRIBUTING.md` "The agent API" describes.
- **One rule for change.** Every change to the contract bumps the version, as the agent API's rule
  is today, so the bridge and an operator's program get the same promise. ADR 0005's in-place change
  of meaning does not apply to the general API; the effort's ADR says so.

## The bridge

The bridge released from this effort on calls the general API at version 10 (FRD C3), with its
signed requests bound as above. Its tools keep their names and their answers' meaning, so the usage
skill changes only for provenance. It tells an older server by an answer without `Agention-API`,
which every server before this effort gives on `/api/`, and reports it with the operator's fix, as
the separate-releases effort's C3 asks. The agent API stays served until this bridge ships, then
goes (Plan, Delivery 4). After that, `/api/agent/` still answers every request with the version
refusal and its fix, never a generic `not_found` (`http/app.ts:196`), so an older plugin's agent can
relay what to do (FRD C1).

## Sequencing against other efforts

- **System-wide thread numbers** (design agention#211, implementation agention#217) lands first
  (ruling 3). This design takes its thread addresses (`/t/:id`), its version 9 as the one before the
  general API's, and its operator API version 2 as the version the general API replaces.
- **Separate releases** (agention#61), whose artifacts are not this effort's. Its requirements speak
  of the agent API's version; with the general API, its agent line carries `Agention-API`'s. The
  amendment is delivered as a message in that effort's SDD for the operator to decide on there
  (ruling 7). Most of its rules carry over, since the general API keeps the agent API's range of
  versions (ruling 8); the message names the ones the cutover changes, and asks that effort's
  contract split to start after this effort's delivery 2 and its bridge-side work after delivery 4.
- **Session monitoring and nudge** (agention#120, #140, #152, #157), which lands after this effort.
  Its agent API additions become general API versions and fields when it is rebased.

## Risks

- **The mount boundary goes.** An agent's signed request now reaches the same mount as the
  operator-only operations. A wrong rule in the policy would expose one. Tests over the policy pin
  each operation's callers, and checklist A4 changes to review the policy.
- **A cutover touching every client.** Delivery 1 changes no contract. The agent API stays served
  until the bridge that speaks the general API ships, so a plugin release that works with the
  operator's current server always exists; then a plugin speaking the agent API is refused with its
  fix, as system-wide thread numbers already do once.
- **Provenance changes what agents read.** The trust rule keeps today's meaning (FRD P2), reviewed
  against `SECURITY.md` and checklist A1 to A21; `authority` is answered but not read yet.
- **Body replay of a captured signed request**, within its lifetime and under TLS, accepted above.
