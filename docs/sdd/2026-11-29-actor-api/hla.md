# Actor API: High-Level Architecture

- Requirements: [FRD](frd.md); research: [prior art](prior-art-research.md); plan: [plan](plan.md)
- Owner: the effort lead. Facts about the current code cite `origin/main` at `57e4670` (0.8.0).

## Where we start

| Surface             | Credential                                    | Versioning                                     | Operations                                                         |
| ------------------- | --------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ |
| `/api/agent/`       | signed request: an Ed25519 JWS per request    | `Agention-Agent-API` header, range 1 to 8      | the thread operations, plus registration, status, the session wait |
| `/api/operator/v1/` | API key, `Authorization: Bearer agention_...` | the path; additive, meaning may change (ADR 5) | the thread operations, plus the operator operations                |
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
  served on the operator and web mounts (`operator-api.ts:64`, `web-api.ts:319-325`); the agent list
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
  (`store/threads.ts:119-121, 248`).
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
  OB[Released bridges] -->|signed request, versions 1 to 8| A
  W[Web UI] -->|cookie, CSRF| M[Web mount]
  subgraph Server
    G[General API /api/, version 9 on] --> O
    A[Agent mount /api/agent/, frozen at 8] --> F[Today's agent operations] --> S
    M --> O
    O[One operation list, each naming its methods and actor types] --> S[Store: scopes re-checked]
  end
```

Three mounts and one version line, the general API and the web mount sharing one operation list:

- **The general API** at `/api/`, beside the reserved first segments `agent`, `web` and `operator`.
  It serves the operation list to API keys and signed requests (FRD G1).
- **The agent mount** at `/api/agent/` serves versions 1 to 8 of the same line, for every released
  bridge (FRD C1): today's agent operations, at today's paths, as their own declarations over the
  same store functions, answering through the downgrade it already applies (Versioning). It gains no
  operation, so its unbound tokens reach nothing new.
- **The web mount** stays at `/api/web/`, in process (FRD G2). It attaches the same list with the
  browser session, plus the browser mechanics. Parity holds by construction, and a test holds the
  web mount's own routes to the named mechanics.
- **The operator API** at `/api/operator/v1/` is retired in this effort, as recommended (FRD open
  choice 2), with a `BREAKING CHANGE` and the operator API guide's mapping. If the operator keeps
  it, it becomes a fourth attachment of the list with its own translation of every answer that
  changes, for as long as it lives.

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
| `scopes`     | the credential's scopes within the actor's ceiling                                          |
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

Each method's enrollment is where FRD A3 and A6 are checked:

| Method         | Who enrolls it, for whom                                                                   |
| -------------- | ------------------------------------------------------------------------------------------ |
| passkey        | the person, for their own account, from a recent passkey sign-in or the CLI's passkey link |
| API key        | the person, for their own account, from a recent passkey sign-in                           |
| signed request | the session submits its key (pending); the operator approves it, with `sessions:approve`   |

### Signed requests bound to the request

Today a signed request's token claims only its audience and expiry
(`packages/api/src/registrations.ts:19`, `apps/server/src/auth/agent-tokens.ts:68-80`), so a
captured token works for any request until it expires, up to five minutes. On the general API (FRD
A7) a token also carries:

- `aud`: the general API's own audience, `<origin>/api/`, which the agent mount's exact match on the
  origin refuses, so a token made for the general API is never accepted on the agent mount;
- `htm` and `htu`: the request's method and its URL without the query, compared with the request it
  arrived on, as DPoP does;
- `iat`: when it was made, within the five-minute bound.

The general API refuses a signed request missing any of them, so a token made for the agent mount
works only there. Registration on the general API (`POST /api/registrations`) takes a token bound
the same way, checked against the key it submits; the agent mount keeps its registration route for
released bridges.

What it leaves, as accepted residual risk: a token covers neither the body nor the query, so whoever
captures one in transit can repeat that method and path with another body within its lifetime. TLS
and the short lifetime bound that; a body digest would cost hashing every upload on both sides. A
`jti` replay cache would add only refusing an exact repeat, at the cost of state on every request.

## Who may call what

### Each operation names its callers

An operation's declaration names, beside its scope:

- `methods`: the methods it may be called with. An operation without one is refused to it (FRD G3),
  as being left out of a mount's list makes an operation unreachable today;
- `actors`: the actor types it serves;
- `recentSignIn`: whether it needs a passkey sign-in within ten minutes (FRD A4).

| Operations                                                                                                                                                                                              | Actors                                             | Methods                          | Recent sign-in   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------- | ---------------- |
| a thread and its messages, marks, files and uploads, as a participant                                                                                                                                   | person, session                                    | passkey, API key, signed request | no               |
| a session's own thread list and wait, as the agent mount's today                                                                                                                                        | session (its own)                                  | signed request                   | no               |
| report a session's status                                                                                                                                                                               | session (its own)                                  | signed request                   | no               |
| start a thread                                                                                                                                                                                          | session (with the operator), person (on a session) | all three                        | no               |
| the thread list with its filters, counts and neighbors, the wait across sessions, sessions, a session's log, groups and tags, registrations and their approval, saved views, what waits on the operator | person                                             | passkey, API key                 | no               |
| create, list and revoke API keys; add, rename and remove passkeys; change Settings; transcribe                                                                                                          | person                                             | passkey                          | yes, where today |
| read Settings                                                                                                                                                                                           | person                                             | passkey                          | no               |
| which saved views notify, and the devices Settings lists                                                                                                                                                | person                                             | passkey                          | yes, where today |

Registration stays a route of its own, authenticated by the key it submits, as today.

What `SECURITY.md` "Isolation" and checklist A3 keep from agents stays the operator's: presence,
stranded and ignored, groups, tags, saved views and the thread list's filters on them. They are
answered only by operations whose `actors` is the person, and the thread read answers presence and
stranded only to the audience, as `packages/api/src/threads.ts:572-575, 603-604` do today.

### What replaces "no credential works on another's surface"

`SECURITY.md` and checklist A4 promise today that a credential works only on its own mount. With one
general API that promise becomes: a credential reaches only the operations that name its method and
its actor type, and the store's scope check confirms it, as today. The mount boundary was a second
layer between an agent and the operator-only operations, and it goes; the per-operation `methods`
and `actors`, held by tests over the list, are what remains (Risks).

### Scopes

Scopes stay as today, with what waits on the operator under `threads:read`. The passkey-only
operations need no new scope: the method decides them, and a browser session holds every scope. A
key keeps its reach of today plus what waits on the operator, which reverses the operator API's
ruling 11 ("`/attention` stays web-only") if the operator agrees (FRD open choice 3); nothing a key
cannot do today becomes possible, as `SECURITY.md` "API keys" and "Notifications" state.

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

- **One line, continued.** The general API continues the agent API's numbering: its first version is
  9, stated in the header `Agention-API` on every answer, refusals included. The agent mount serves
  versions 1 to 8 under `Agention-Agent-API`, as today.
- **Required on the general API.** A general API request without `Agention-API` is refused with the
  fix, so a program never silently gets an old version's answers. The agent mount keeps reading a
  missing header as version 1, as released bridges rely on.
- **The downgrade grows by one entry.** Answers are built at the newest version and downgraded to
  the version a request states (`agent-api-version.ts:75-137`). Version 9's entry turns
  `participants` back into the cursors and drops `method` and `authority`, so the agent mount
  answers exactly as today. Its requests need no translation: its declarations keep today's paths
  and inputs, `createThread`'s and `sendMessage`'s with the session's status among them, over the
  store functions the general API's `startThread` and `sendMessage` call. Today the mechanism only
  drops fields; it grows to rename one.
- **One rule for change.** Every change to the contract bumps the version, as the agent API's rule
  is today, so a released bridge and an operator's program get the same promise. ADR 0005's in-place
  change of meaning does not apply to the general API; the effort's ADR says so.

## The bridge

The bridge released from this effort on calls the general API at version 9 (FRD C3), with its signed
requests bound as above. Its tools keep their names and their answers' meaning, so the usage skill
changes only for provenance. It tells an older server by an answer without `Agention-API`, which
every server before this effort gives on `/api/`, and reports it with the operator's fix, as the
separate-releases effort's C3 asks.

## Sequencing against other efforts

These are requests to the operator, since neither effort's artifacts are this effort's:

- **Separate releases** (agention#61). Its requirements speak of the agent API's version, which
  freezes at 8 here: under its U2, a bridge on version 8 would never read as behind, however far the
  general API moves. Its delivery 1 splits `packages/api` by what the bridge's bundle needs, which
  the general API changes. This effort asks the operator to amend that FRD's terms to the general
  API's version and to start its delivery 1 after this effort's delivery 2.
- **Session monitoring and nudge** (agention#120, #140, #152, #157), which the operator ruled lands
  after this effort. Its agent API versions 9 and 10 and its operator API fields become general API
  versions and fields when its lead rebases it.

## Risks

- **The mount boundary goes.** An agent's signed request now reaches the same mount as the
  operator-only operations. A wrong `methods` or `actors` on one declaration would expose it. Tests
  over the whole list pin each operation's callers, and checklist A4 changes to review them.
- **A large change touching every client.** Delivery 1 changes no contract; the agent mount keeps
  today's operations and answers, proved by the released bridges' compatibility gate; the operator
  API's retirement is the one deliberate break, announced.
- **Provenance changes what agents read.** The trust rule keeps today's meaning (FRD P2), reviewed
  against `SECURITY.md` and checklist A1 to A21; `authority` is answered but not read yet.
- **Body replay of a captured signed request**, within its lifetime and under TLS, accepted above.
