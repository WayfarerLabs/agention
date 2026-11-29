# Actor API: High-Level Architecture

- Requirements: [FRD](frd.md); research: [prior art](prior-art-research.md); plan: [plan](plan.md)
- Owner: the effort lead. Facts about the current code cite `origin/main` at `57e4670` (0.8.0).

## Where we start

| Surface             | Credential                                    | Versioning                                     | Operations                                                         |
| ------------------- | --------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ |
| `/api/agent/`       | signed request: an Ed25519 JWS per request    | `Agention-Agent-API` header, range 1 to 8      | the thread operations, plus registration, status, the session wait |
| `/api/operator/v1/` | API key, `Authorization: Bearer agention_...` | the path; additive, meaning may change (ADR 5) | the thread operations, plus the operator operations                |
| `/api/web/`         | browser session cookie from a passkey sign-in | none                                           | the operator operations, plus web-only routes                      |

- **Identity.** Every request already resolves to an `Identity` of actor, credential, grants and
  origin (`apps/server/src/identity.ts:47-52`). `Credential` is a union of three hard-coded kinds,
  `registration`, `browser_session` and `api_key` (`identity.ts:17-20`), and each is built in its
  own place (`identity.ts:58-104`, `auth/api-keys.ts:230-235`).
- **Scopes.** Seven scopes (`packages/api/src/scopes.ts:7-15`), checked by the mount before any
  input is read (`http/operations.ts:211-213`) and again inside the store's transaction
  (`identity.ts:172-210`, `store/store.ts:79-93`). A browser session holds every scope, a key its
  own, a registration `threads:write` over its own session.
- **Operations.** Declared once with schemas, scope and handler (`http/operations.ts:62-131`). The
  thread operations are shared by all three mounts (`thread-operations.ts`); the operator list is
  served on the operator and web mounts (`operator-api.ts:64`, `web-api.ts:319-325`); the agent list
  only on the agent mount. One path names different operations on different mounts:
  `POST /s/:agent/:session/threads` is `createThread` for an agent and `startThread` for the
  operator. The web-only routes are plain routes with no declared scope and no OpenAPI entry.
- **Actors in the store.** `actors` holds exactly one of a session or a person
  (`database/migrations.ts:45-50`), `people` holds exactly one row (`migrations.ts:17-22`), threads
  name a requester and an audience actor, and read and archive marks are per actor. Messages record
  the writing actor and, for an agent, its registration (`migrations.ts:190-191`).
- **What assumes two parties or one person.** `partyCursors` answers only requester and audience
  (`store/thread-reads.ts:414-434`), unread and stranded are read against `other_actor_id`
  (`thread-reads.ts:118-120`), open asks are the audience's (`store/marks.ts:119`), `findOperator`
  reads the one person (`store/directory.ts:15-25`), and the web UI treats every person-authored
  message as "you" (`apps/web/src/views/thread/Messages.tsx:115-116`).
- **Authority today.** The usage skill tells agents that a message whose author is a person is the
  operator speaking (`apps/agent-plugin/skills/agention/SKILL.md:170-176`). A message written with
  an API key is also authored by the person (`store/threads.ts:236-259`), so it carries the
  operator's authority too, which ADR 0003 intends, but nothing tells an agent which it is.

## The target

```mermaid
flowchart LR
  B[Bridge] -->|signed request| G
  K[Programs with API keys] -->|API key| G
  W[Web UI] -->|cookie, CSRF| M[Web mount]
  subgraph Server
    G[General API /api/] --> AU
    M --> AU
    L1[Agent API, frozen] --> AU
    L2[Operator API v1, frozen] --> AU
    AU[Authentication: verifiers, policy] --> O[Operations, declared once]
    O --> S[Store: scopes re-checked]
  end
```

- **The general API** at `/api/`, beside the reserved first segments `agent`, `web` and `operator`.
  It serves every operation (G1), versioned by one header (Versioning).
- **The web mount** stays at `/api/web/`, in process (FRD G2). It serves the same operation list as
  the general API, with the browser session as its credential, plus the browser mechanics: the
  passkey ceremonies, the browser session, signing out. No network hop, and a parity check instead.
- **The old mounts** stay, frozen, as adapters over the same operations: `/api/agent/` for every
  released bridge (FRD C1), `/api/operator/v1/` for existing programs (FRD C2, open choice 2). They
  keep their schemas byte for byte and gain nothing new.

## Authentication

### One verifier per method

```mermaid
flowchart LR
  R[Request] --> V{Verifier, chosen by the credential's syntax}
  V -->|cookie, on the web mount only| PS[Passkey: browser session]
  V -->|Bearer agention_...| AK[API key]
  V -->|Bearer compact JWS| SR[Signed request]
  PS --> C[Credential record]
  AK --> C
  SR --> C
  C --> P{Policy: method allowed for this actor type, credential live}
  P --> I["Identity: actor, credential id and method, scopes, origin"]
  I --> O[Operation]
```

- **The interface.** A verifier takes a request and answers a credential id, or refuses, or passes
  when the request is not its method's. Only a verifier knows its method: the cookie, CSRF and
  `Origin` for passkey sessions; the hash lookup for keys; the JWS checks (audience, lifetime at
  most 300 seconds, the key's signature) for signed requests.
- **Where each runs.** The general API runs the API key and signed request verifiers and refuses any
  request carrying a cookie, as the agent and operator mounts do today. The web mount runs only the
  passkey verifier and refuses `Authorization`, as today. Keeping cookies off the general API keeps
  CSRF a web mount concern alone.
- **The browser session is the passkey method's output**, not a method of its own: a short-lived
  credential derived from a passkey credential, ended when that passkey is removed.
- **Choosing the verifier.** The general API tells the two bearer methods apart by syntax: an API
  key starts `agention_`, and a signed request is a compact JWS whose header names `EdDSA` and its
  key. A request matching neither is `unauthenticated`.

### Signed requests bound to the request

Today a signed request's token claims only its audience and expiry
(`packages/api/src/registrations.ts:19`, `apps/server/src/auth/agent-tokens.ts:68-80`), so a
captured token works for any request until it expires, up to five minutes. RFC 7523 leaves replay
protection to the profile, and DPoP shows the usual profile (research, section 4). On the general
API, a signed request's token also carries:

- `htm` and `htu`: the request's method and its URL without the query, which the verifier compares
  with the request it arrived on;
- `iat`: when it was made, within the same five-minute bound as `exp`.

A captured token then works only for the one request it was made for, within its lifetime. The
frozen agent mount keeps accepting today's tokens, so released bridges are unaffected. A `jti`
replay cache is left out: with the request bound and the lifetime short, what it would add is a
repeat of the same request within two minutes, and it would put state on every request.

### Credentials as records

A `credentials` table becomes the one record of every credential, with each method's own details in
its own table:

| `credentials` column                                     | Meaning                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------ |
| `id`                                                     | Stable id, named in audit events and on messages                   |
| `actor_id`                                               | The owning actor (FRD A5)                                          |
| `method`                                                 | `passkey`, `api_key` or `signed_request`                           |
| `status`                                                 | `pending`, `active` or `revoked`; expiry is read from `expires_at` |
| `scopes`                                                 | What it may do, never more than its actor (Authorization)          |
| `name`                                                   | The operator's name for it, where the method has one               |
| `created_by_actor_id`                                    | Who enrolled it (FRD A6)                                           |
| `created_at`, `last_used_at`, `expires_at`, `revoked_at` | As API keys record them today                                      |

| Method           | Its table today, kept for its own details                                          |
| ---------------- | ---------------------------------------------------------------------------------- |
| `passkey`        | `passkeys`: the WebAuthn credential id and data; `browser_sessions` derive from it |
| `api_key`        | `api_keys`: the hash                                                               |
| `signed_request` | `registrations`: the public key, the code, and the session it is approved for      |

A registration is a signed-request credential that starts `pending` and becomes `active` when the
operator approves it, for a session the approval creates or reuses. That pending-then-active flow is
the enrollment of A6; another method needing someone's approval uses the same states.

The migration fills `credentials` from the three tables, keeping their ids reachable, and
`messages.registration_id` becomes `messages.credential_id`, set for every message.

### Which methods each actor type may use

One table in code, consulted when a credential is created and on every use (FRD A3):

| Actor type | Methods          |
| ---------- | ---------------- |
| person     | passkey, API key |
| session    | signed request   |

An operation may require methods (FRD A4). Creating and revoking API keys, and managing passkeys,
require `passkey`, which only the web mount's browser session can present; setting voice settings
needs nothing more than its scope. The identity's method is what the operation checks, so a key
holding every scope still cannot mint a key.

### Enrollment

| Method         | Who enrolls it, for whom                                                                      |
| -------------- | --------------------------------------------------------------------------------------------- |
| passkey        | the person, for their own account, from a signed-in passkey session or the CLI's passkey link |
| API key        | the person, for their own account, from a passkey session with a recent sign-in               |
| signed request | the session submits its key (`pending`); the operator approves it, with `sessions:approve`    |

## Authorization

- **What an actor may do.** A person may do everything on every session, as the browser session's
  grants say today. A session may act on its own session's threads as a participant, report its own
  status, and wait for its own threads. This is the actor's ceiling, computed from the actor type.
- **A credential narrows it.** The identity's scopes are the credential's scopes intersected with
  the ceiling. An API key's scopes work as today; a signed-request credential holds `threads:write`
  over its own session, plus reporting its status.
- **Two checks, as today.** The mount refuses a missing scope before reading input, and the store
  confirms it inside the transaction.
- **New scopes for the operations that leave the web mount** (open choice 3): `attention:read`,
  `settings:read` and `settings:write` (voice), `transcriptions:create`, `notifications:read` and
  `notifications:write`, and `keys:read` and `keys:write` (key writes requiring the passkey method).
  Passkey management needs the passkey method and no scope a key can hold. Names follow
  `<resource>:<access>` as ADR 0003 set.
- **Later, thread grants.** A grant on one thread, such as answering its asks for the operator,
  becomes one more input to the same check. Nothing in this effort builds it.

## Provenance

Each message records, beside its author:

- `credential`: the credential it was written with, as `{ method, name }` in the API, where `name`
  is an API key's or a session's name and a passkey session shows none;
- `authority`: the actor whose authority it speaks with.

To start, `authority` is always the author, so a message written through an API key reads as the
operator's, through their program. Delegation adds messages whose authority differs from their
author; no field changes shape. The usage skill's rule becomes: a message whose authority is the
operator is the operator speaking, whatever method wrote it (FRD P2). The web UI shows a key-written
message as the operator's, through the key's name.

- **Delegation, not impersonation.** When delegation comes, an agent answering for the operator
  writes as itself with the operator's authority, as RFC 8693 separates the acting party from the
  subject and GitHub shows an app acting for a user with the app's badge. No credential lets one
  actor write as another, the masquerade Matrix application services and Zulip's `can_forge_sender`
  allow, since a message an agent cannot tell from the operator's is the injection this boundary
  exists to stop (research, sections 1 and 2).
- **Set by the server.** Author, authority and credential are read from the identity, never from the
  request's body, so no client can claim them.

## Reads that answer for the caller

- **The thread's participants.** A thread read answers `participants`, each with its actor and its
  read mark, in place of `requester` and `audience` cursors, and the thread's derived state for the
  caller: unread, the asks waiting on the caller, and the caller's archive mark.
- **One operation per meaning.** Where today's mounts serve two operations for one meaning, the
  general API serves one, whose rules follow the caller:

| Today                                                          | General API                                                                       |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `createThread` (agent) and `startThread` (operator), same path | `startThread`: a session starts a thread with the operator; a person on a session |
| `listSessionThreads` (agent) and `listThreads` (operator)      | `listThreads`, over the threads the caller takes part in, with the same filters   |
| `waitForThreads` per session (agent) and across sessions       | `waitForThreads`, across the caller's threads, optionally one session             |
| `/attention` (web only)                                        | `countAttention`, the caller's waiting counts                                     |

- **Two participants stay.** The store keeps a requester and an audience; only the contract stops
  depending on it (FRD V1).

## Versioning

- **One header, the agent API's mechanism.** The general API states its version on every answer,
  refusals included, serves a range from its oldest, refuses a request outside it before
  authentication with the fix for whichever side is behind, and answers each request in the version
  it states. That mechanism already keeps separately released bridges working (FRD C1), and it
  serves programs as well, so the general API adopts it under a new header, `Agention-API`, starting
  at 1.
- **One rule for change.** Every change to the contract bumps the version, as the agent API's rule
  is today, so a released bridge and an operator's program get the same promise. ADR 0005's in-place
  change of meaning does not apply to the general API; the effort's ADR says so.
- **The frozen mounts.** The agent API stays at its last version and the operator API at v1. Neither
  gains anything. Their answers carry `Deprecation` (RFC 9745), so a client can see it should move.
  The operator API's may carry a `Sunset` date (RFC 8594) once the operator sets one (open choice
  2); the agent mount's never does, since released bridges keep working (FRD C1). The nudge stack,
  which adds agent API versions 9 and 10 and operator API fields on its unmerged branches, moves
  those additions into the general API when it is rebased after this effort.

## The bridge

The bridge released from this effort on calls the general API (FRD C3), sending `Agention-API` and
its signed request. Its tools keep their names and their answers' meaning, so the usage skill
changes only for provenance. Against a server without the general API, the bridge's first call meets
`not_found` on `/api/`, which it reports as an older server with the operator's fix, as the
separate-releases effort's C3 asks.

## Sequencing against other efforts

- **Separate releases** (agention#61, its own lead). Its delivery 1 splits `packages/api` by what
  the bridge's bundle needs, and its agent line versions the agent API. With the general API, the
  bridge uses the general API's contract, and the agent line carries `Agention-API`. This effort
  asks the operator to sequence that effort's delivery 1 after this effort's general API delivery,
  and to have that effort's plan amended by its own lead.
- **Session monitoring and nudge** (agention#120, #140, #152, #157). Lands after this effort (ruling
  1). Its agent API additions become general API additions; its store work stands.

## Risks

- **A large rename touching every client at once.** Mitigated by delivering the authentication layer
  first as a refactor with no contract change, and keeping the old mounts as frozen adapters, so no
  released client changes.
- **The frozen adapters drift.** Each keeps its committed schemas and the OpenAPI document's section
  byte for byte, and the released bridges' compatibility gate runs against the old agent mount as
  today.
- **Provenance changes what agents trust.** The skill's rule keeps today's meaning (P2), and the
  change is reviewed against `SECURITY.md`'s trust model and checklist A1 to A21.
- **Bearer syntax as the verifier switch.** A token matching both shapes cannot exist (an API key
  has no dots; a JWS's first segment is base64url JSON), and a test holds it.
