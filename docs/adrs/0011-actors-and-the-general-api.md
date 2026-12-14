# 11. Actors, their methods, and one general API

Date: 2026-11-30

## Status

Accepted. Supersedes, in [ADR 0001](0001-agention-v1-architecture.md) "One Node server and one
SQLite database", "two mounts ... each accepting only its own kind of credential": one general API
serves agents' sessions and the operator's programs, and one authorization policy, not the mount,
decides what each credential reaches; and, in "Roles follow the direction of attention", that the
operator's start of a thread "has no place for asks or a topic": the general API refuses them.
Supersedes, in [ADR 0003](0003-operator-api-keys.md), "A third mount, the same operations", "The
version is in the path" and the operator API's part of "Documentation generated from the
declarations": the operator API is no longer served, and an API key calls the general API, versioned
in a header. Scopes, keys, recovery and the store's scope checks stand as ADR 0003 decided them.
[ADR 0005](0005-operator-api-meaning-before-1-0.md) does not apply to the general API. This ADR's
"One line of versions, one rule" is superseded in part by
[ADR 0012](0012-recording-a-refused-bridge-version.md): before the refusal of a version the server
does not serve, which stands, the server may read the request's headers to record that version on
the session whose approved key signed it; and by
[ADR 0013](0013-general-api-versions-change-only-between-releases.md): a change to a version no
release has joins it in place, and only the first change after a release bumps it. Its "One
authorization policy" is superseded in part by
[ADR 0018](0018-insufficient-scope-for-a-call-the-credential-cannot-make.md): in every version of
the general API, a caller the policy refuses, and one without the operation's scope, is answered
`insufficient_scope`, 403, rather than `not_found`. The agent API transition completed in 0.9.0, so
`/api/agent` now answers `unsupported_version`.

## Context

Agention served three surfaces, each with its own credential: the agent API at `/api/agent/` for an
agent's session, through requests its key signs; the operator API at `/api/operator/v2/` for the
operator's programs, with API keys; and the web mount at `/api/web/` for the web UI, with a browser
session a passkey sign-in opened. Each refused the others' credentials, and that boundary was a
layer of defense: a key reached only the operator API's list, and a session only the agent API's.

The three shared most operations, declared once, but not all of them, and where two named the same
path they meant different operations: an agent's `createThread` and the operator's `startThread`, a
message with the session's status and one without. Versioning differed too: the agent API in a
header, bumped on every change; the operator API in its path, changed additively, and until 1.0 in
meaning in place (ADR 0005). A new client, or a new way to authenticate, had to pick a surface and
inherit its rules, and a message written with an API key read exactly as one the operator typed,
with nothing to tell an agent which it was.

## Decision

- **Two kinds of actor.** An actor is a person, the operator, or an agent's session. Every
  authenticated request is an identity: its actor, the method that verified it, its credential, its
  grants, and when a passkey sign-in stands behind it.
- **Three methods, each with its verifier.** A passkey, through the browser session its sign-in
  opened; an API key; a request signed by a session's key. A person enrolls passkeys and API keys
  for their own account, and a session submits its key for the operator to approve, so a person
  never holds a signed request's key nor a session an API key. A method added later brings its own
  table and verifier, and each credential stays in its own table.
- **One authorization policy.** Who may call an operation, by actor type, method and sign-in
  recency, is decided in one module, apart from the operations, whose declarations, schemas and
  documentation carry no notion of it. An operation the policy does not name is refused to every
  caller, and a caller the policy refuses is answered `not_found`, as one without the operation's
  scope is (superseded in part by
  [ADR 0018](0018-insufficient-scope-for-a-call-the-credential-cannot-make.md): both are answered
  `insufficient_scope`). The store still confirms the scope inside every transaction. The promise
  that no credential works on another's surface becomes: a credential reaches only the operations
  the policy allows its actor type and method.
- **One general API, at `/api/`.** It serves one list of operations to API keys and signed requests
  alike, beside the reserved `web` and, while it is served, `agent`. Where two surfaces served two
  operations on one path, it serves one whose rules follow the caller: `startThread`, a session
  starting a thread with the operator or the operator starting one on a session; and `sendMessage`,
  whose status only the session itself may send. The session's own thread list and wait, and the
  operator's across sessions, stay operations of their own, since they answer different things. The
  web mount attaches the same list with the browser session, beside the browser's own mechanics, so
  the web UI calls each operation the general API serves, by the same handler and the same rule.
- **The bearer picks the verifier, and a signed request is bound to its request.** An API key and a
  compact JWS cannot be mistaken for each other. A signed request on the general API carries its own
  audience, `<origin>/api/`, and its method and URL without the query (`htm`, `htu`), and expires
  within five minutes, as every signed request does, so a token is good for one method and path, and
  a token made for the agent API is never taken in its place.
- **Provenance.** Every message records the method that wrote it, and answers it as `method`, beside
  `authority`, which is its author until delegation. A message written before the method was
  recorded answers no `method`. A key's name is never shown. Author, method and authority come from
  the identity, never the request.
- **Participants.** A thread read answers its participants, each with its actor, its role and its
  read mark, in place of the requester's and audience's cursors.
- **One line of versions, one rule.** The general API continues the agent API's line at version 10,
  stated in `Agention-API` on every request and every answer. A request stating none, or one the
  server does not serve, is refused before anything it sent is read or recorded (superseded in part
  by [ADR 0012](0012-recording-a-refused-bridge-version.md): but for its headers, which record that
  version on the session whose approved key signed it). Every change to the contract, a change in
  meaning included, bumps the version (superseded in part by
  [ADR 0013](0013-general-api-versions-change-only-between-releases.md): only the first change after
  a release bumps it, and later ones before the next release join that version), and the server
  serves every version from the oldest, which only a maintainer's decision moves, leaving out of an
  older version's answers the fields added after it. ADR 0005's change of meaning in place does not
  apply.
- **The web UI's own features are operations.** Managing API keys and passkeys, the settings,
  transcribing and notifications are operations of the general API, each under a scope of its own,
  which the policy keeps to a passkey's sign-in, and a recent one where a change needs it. The web
  mount serves beside the general list only the browser's mechanics, which hold a cookie or the
  browser's own device: its session, the sign-in and link ceremonies, adding a passkey, and turning
  this browser's device on, refreshing it and turning it off. A key holds only the scopes some
  operation the policy lets a key call requires, so no key holds a scope that grants it nothing
  today.
- **The operator API is no longer served.** `/api/operator` and every path under it answer
  `unsupported_version`, naming the general API and its header, and the operator API guide maps each
  of its operations to the general API's. The agent API stays at version 9, its answers shaped from
  the general ones, until the bridge moves to the general API and it too is no longer served.

## Consequences

- An operator's program written for the operator API stops working on upgrade and must move to
  `/api/` with `Agention-API: 10`; its operations keep their names, paths, scopes and bodies, but
  for a thread's participants, a message's method and authority, and a start or a message carrying
  what the operator may not send, which is refused rather than dropped.
- The mount boundary no longer stands between an agent and the operator's operations; the policy,
  held by its tests, does. A mistake in its rules opens an operation to a caller it should not
  reach, so review treats a change to them as a change to who may do what.
- A program reading a thread can tell a message the operator typed from one their program wrote.
- Changing who may call an operation of the general API is a change to the policy alone; no
  operation, schema or route changes.
- Every change to the general API is a version (superseded in part by
  [ADR 0013](0013-general-api-versions-change-only-between-releases.md): only the first change after
  a release), so the operator's programs and the bridge get the same promise, and the changelog no
  longer carries changes of meaning in place for them.
