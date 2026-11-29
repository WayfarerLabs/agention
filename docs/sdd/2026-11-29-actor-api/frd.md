# Actor API: Functional Requirements

- Status: Draft for the operator's acceptance
- Date: 2026-11-29
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: the operator's thread "Generalized actor API idea" in Agention (2026-11-26 to 2026-11-27),
  and the direction of 2026-11-29 to design it now, ahead of session monitoring and nudge (ruling
  1). Agention as released in 0.8.0 is the baseline. Research: [prior art](prior-art-research.md).

## Why this exists

Agention has three HTTP surfaces today, each with its own credential and contract:

- **The agent API** (`/api/agent/`), which the bridge calls with a request signed by the session's
  key, versioned by a header.
- **The operator API** (`/api/operator/v1/`), which the operator's own programs call with an API
  key, versioned by its path.
- **The web mount** (`/api/web/`), which the web UI calls with the browser session a passkey sign-in
  opens.

The thread operations already run one handler on every mount, but the rest does not: registration,
status and the per-session wait are agent-only, and sessions, approvals, groups, tags and saved
views are on the operator API and the web mount alone. Several product features (what waits on the
operator, voice settings, transcription, notifications, API keys) are web-only routes no other
client can reach.

That costs twice on every feature that reaches both kinds of client, with two compatibility stories,
and it leaves the web UI able to do things no other client can. It also hard-codes two kinds of
caller into the contract (an agent, which always speaks for its session, and the operator, which is
"the one person"), when the operator wants room for agents answering for the operator, delegating
threads, and more than one person. Agents already act on that assumption: a message whose author is
a person is taken as the operator speaking, and a message an API key writes is stamped as written by
the person too.

The separate-releases effort will release the agent API as its own versioned line. Settling one
general API before that line ships is far cheaper than merging two released contracts after it.

## Who this is for

- **The operator**, the one human today, through the web UI and through their own programs.
- **Agents**, through the bridge, which every Claude Code and Codex plugin runs.
- **Integrations and future clients**, such as a terminal multiplexer reading Agention or an
  `agention` CLI acting as the operator.
- **Maintainers**, who add a feature once and give every client the same contract.
- **Later, more actors**: agents acting for the operator on a thread, other agents, and more people.
  This effort fixes the shape that work needs, without building it (Out of scope).

## Terms

- **Actor**: who acts. Today a person or a session. Every request acts as exactly one actor.
- **Credential**: something bound to one actor that proves a request comes from that actor.
- **Authentication method**: the kind of credential and how it is verified: passkey (whose sign-in
  opens a browser session), API key, and signed request.
- **Scope**: what a credential may do, never more than its actor may.
- **Provenance**: whose authority a message is written with, beside who wrote it.

## Functional requirements

### One general API

**G1. One API for every client but the web UI.** One general API serves agents through the bridge,
the operator's programs through API keys, and any future client. It has one contract, one version
scheme and one OpenAPI document. Each operation in it is declared once and runs one handler for
every client.

**G2. The web UI can do nothing a general API client cannot.** Every product operation the web UI
uses is an operation of the general API, under the same scope and the same handler. The web UI keeps
its own in-process mount for the browser's mechanics only: passkey sign-in and its browser session,
the cookie, CSRF and `Origin` checks, and signing out. Anything else web-only is a reviewed
exception with its reason. A check fails the build when the web mount serves an operation the
general API does not.

**G3. Policy, not absence.** An operation that only some credentials should reach, such as managing
API keys or passkeys, is in the general API and refused by the authentication policy (A3, A4), not
left out of it.

### Actors and authentication

**A1. Every request acts as one actor.** Whatever its method, a request authenticates as exactly one
actor: a person or a session. Everything after authentication sees the actor, the credential and its
method, and the scopes, and nothing method-specific.

**A2. Methods are independent of actor types.** Passkey, API key and signed request are methods any
actor could use as far as the API is concerned. Adding a method changes only the authentication
layer and that method's enrollment, not the operations or their schemas.

**A3. Which methods each actor type may use.** A small policy says which methods each actor type may
hold, checked when a credential is created and again on every use. To start: a person may use a
passkey and API keys, and a session may use a signed request. Allowing another pair is a change to
that policy and to the method's enrollment, nothing else.

**A4. Stronger methods for sensitive operations.** The method a request authenticated with travels
with it, so an operation may require one. Creating and revoking API keys, and managing passkeys,
need a passkey sign-in, as today, so a leaked key cannot mint more keys.

**A5. Credentials belong to actors.** Every credential is owned by one actor, with its method, its
status (pending, active, revoked or expired), its scopes, who created it, when, when it was last
used, and when it expires. A credential's scopes never exceed what its actor may do. Revoking a
credential ends its requests and its waits, as revoking a key or a registration does today.

**A6. Enrollment authority is explicit.** Every method states who may create a credential for which
actor. To start: the operator for their own account (passkeys, API keys), and the operator for a
session, by approving the session's registration, which stays the gate on who may write to the
operator.

### Messages and reads

**P1. Every message records its provenance.** Each message says who wrote it (its author, as today)
and whose authority it is written with. To start, the only provenance is the author's own, except
that a message written with an API key is written with the operator's authority by the operator's
program, and says so. Agents and the web UI can tell a message the operator typed from one their
program wrote.

**P2. The rule agents follow names provenance.** The usage skill tells agents which provenance they
take as the operator speaking, in place of "a message whose author is a person". Its meaning today
is kept: the operator's own messages, and those of the operator's programs acting with a key, carry
the operator's authority.

**V1. Reads answer for the caller.** A thread's derived state (unread, the asks waiting on the
caller, stranded, ignored, notified) is read for the calling actor, against the thread's other
participants, rather than for a fixed agent side and operator side. A thread still has two
participants (Out of scope), but no operation's contract depends on there being two.

### Compatibility

**C1. Released bridges keep working.** Every released bridge keeps working against a server that
serves the general API, as the agent API's compatibility promise holds today.

**C2. Existing operator API clients keep working** for as long as the operator rules (open choice
2), with nothing they rely on changing meaning without the `BREAKING CHANGE` notice ADR 0005 asks
for.

**C3. The bridge moves to the general API.** The bridge released from this effort on speaks the
general API, so new agent features land once, in it.

**C4. The separate-releases effort versions the general API.** The agent line that effort releases
carries the general API's version, not the old agent API's. This effort states how the two efforts
are sequenced; changing the separate-releases requirements is that effort's, through the operator.

### Engineering

**E1. Decisions recorded.** A new ADR records the actor model, the authentication methods and their
policy, provenance and the general API, superseding the parts of ADR 0001 and ADR 0003 it changes
and stating how ADR 0005's rule applies to the general API.

**E2. Collateral.** The architecture document, `SECURITY.md`, the operator guide, the operator API
guide (renamed if the API is), CONTRIBUTING ("The agent API"), the review checklist, the usage skill
and the generated plugins, and the OpenAPI document describe the general API.

**E3. Proven against real clients.** The compatibility of C1 is proved by the agent compatibility
gate, as today, and the general API is driven live from the bridge on Claude Code and Codex and with
an API key from `curl`.

## Out of scope

- **Delegation and thread-level grants**, such as letting an agent answer asks on one thread for the
  operator. The provenance of P1 is the field they will add values to.
- **More than one person**: ownership, visibility, per-person attention, approval by more than one
  person.
- **Agents writing to agents**, and the loop guards and audit trail that needs.
- **Threads with more than two participants.** V1 removes the contract's dependence on two; the
  store keeps two.
- **Making the bridge a thin proxy that takes its tools from the server** (agention#16).
- **Sessions holding API keys**, for headless clients (A3 leaves room for it).
- **New authentication methods**, such as OAuth or single sign-on.

## Open choices

Each is put to the operator in Agention with the recommendation first.

1. **Scope of this effort.** Recommended: the shape only (G, A, P, V, C above); delegation,
   multi-person and agent-to-agent work later, each on this shape.
2. **The old operator API.** Recommended: `/api/operator/v1/` keeps serving its operations, frozen
   (no new operations or fields), on the same handlers, until 1.0, and the operator guide points new
   programs at the general API. The alternative is retiring it in this effort, with a
   `BREAKING CHANGE`, since its only clients are the operator's own programs.
3. **The web-only features.** Recommended: what waits on the operator, voice settings,
   transcription, notifications and API key management all become general API operations with
   scopes, key and passkey management needing a passkey sign-in (A4). The alternative is keeping
   some web-only as reviewed exceptions under G2.
4. **Sequencing against separate releases.** Recommended: this FRD is accepted before that effort's
   first delivery starts, and that effort's plan is amended, through the operator, so its agent line
   carries the general API. The nudge stack lands after this effort (ruling 1).

## Operator rulings, 2026-11-29 onward

1. (2026-11-29) Asked whether to start drafting the actor API design note now, while the nudge stack
   waited, the operator picked "Start now" and added: "Yeah, we should do this before nudge. Please
   continue."
