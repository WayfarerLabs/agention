# 18. Insufficient scope for a call the credential cannot make

Date: 2026-12-14

## Status

Accepted. Supersedes in part, in [ADR 0011](0011-actors-and-the-general-api.md) "One authorization
policy", that "a caller the policy refuses is answered `not_found`, as one without the operation's
scope is": both are answered `insufficient_scope`, status 403, in every version of the general API
the server serves. The rest of that clause stands: an operation the policy does not name is refused
to every caller, and the store still confirms the scope inside every transaction. For this one
answer, it also makes an exception to "A released version never changes" in
[ADR 0013](0013-general-api-versions-change-only-between-releases.md): the operator ruled on
2026-12-14 that versions 10 and 11 change too, so no version keeps the 404 that hid nothing. The
rest of ADR 0013 stands.

## Context

ADR 0011 answered a call outside the caller's scopes, and one the authorization policy refuses the
caller, as `not_found`, as if the operation did not exist. The general API's operations are a fixed
set the server publishes in its OpenAPI document, so the answer hides nothing; but it leaves a
client unable to tell a key that lacks a scope from a path the server does not serve, a server too
old for the operation, or an operation only the web UI or an agent's session may call. A program
with a key the operator created too narrow sees only "not found", and nothing says which scope to
grant.

A target the caller may not reach is different: another session's thread, a test thread, or an id
that never existed hides real records, and ADR 0001 keeps it looking the same as one that does not
exist.

## Decision

- **`insufficient_scope`, 403, for a missing scope.** A call whose credential lacks the scope the
  operation needs, or the scope an input field needs, as an approval's group or tags need
  `sessions:write`, is answered `insufficient_scope`. The error names the scope in `scope`, and the
  field in `field` for a field's, and the answer carries the challenge of RFC 6750, section 3:
  `WWW-Authenticate: Bearer error="insufficient_scope", scope="<scope>"`.
- **The same, without a scope, for the policy's refusal.** A caller the policy refuses, a key
  calling an operation only the operator's passkey sign-in or an agent's session may call, or an
  agent's session calling the operator's, is answered `insufficient_scope` with no `scope`, since no
  scope would grant the call, and the challenge without one. Its message says which callers the
  operation's rule admits, read from the rule.
- **In every version.** A request stating version 10 or 11 is answered as one stating 12 is, though
  those versions are released: the operator chose this over keeping their 404, an exception to ADR
  0013 for this answer alone. The web UI calls no operation the policy keeps from the browser.
- **Targets stay hidden.** A target out of the caller's reach, or one that does not exist, is still
  `not_found`.
- **The audit log records the refusal as before.** A refused API key is recorded under the key with
  the same action and code, and the event records the status its caller was answered, now 403.

## Consequences

- A client tells a missing scope from a path the server lacks, and the error names the scope to
  grant. A key's holder learns the scope each operation needs, its own key's scopes, which calling
  with it already showed, and, from a policy refusal, the kinds of caller the operation's rule
  admits; all of these are the same on every install and documented in
  [the operator API guide](../operator-api.md) and [the architecture](../architecture.md) "Refusing
  a call".
- The web mount, which authenticates by cookie, sends the same `Bearer` challenge on such a refusal.
  This is deliberate, so both mounts answer a refusal alike, and harmless, since a browser acts on a
  challenge only with a 401.
- A client written against version 10 or 11 that branched on a 404 for these refusals meets a 403
  instead, with an error code it may not know. The released agent bridges, 0.9.0 and later, pass any
  error's code and message to the agent as the server wrote them, and branch on no code these
  refusals answered; no client could have used the 404 to tell a missing scope from a missing
  operation.
- `not_allowed`, 403, keeps its meaning: the caller may see the target but lacks the role in a
  thread, a message's authorship, or a recent sign-in.

## Alternatives considered

- **Keeping `not_found`.** It protects nothing the published document does not already say, and
  keeps the client guessing.
- **`not_allowed` for both.** It already means a refusal the caller fixes in the thread or by
  signing in again; a client that branches on the code would take a key's missing scope for one.
- **401 with the challenge.** RFC 6750 answers `insufficient_scope` with 403: the credential is
  valid, and another attempt with it fails the same way.
- **Changing the answer from version 12 alone**, keeping `not_found` for a request stating 10 or 11
  as ADR 0013's rule asks. It keeps released versions' contracts whole, at the cost of two answers
  to maintain while those versions are served, each hiding what the published reference already
  says.
