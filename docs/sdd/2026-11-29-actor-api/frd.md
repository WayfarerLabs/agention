# Actor API: Functional Requirements

- Status: Draft for the operator's acceptance
- Date: 2026-11-29
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan and LLDs and
  records operator rulings here verbatim.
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
views are on the operator API and the web mount alone. Some product features (what waits on the
operator, voice settings, transcription, notifications, API keys) are web-only routes.

That costs twice on every feature that reaches both kinds of client, with two compatibility stories.
It hard-codes two kinds of caller into the contract: an agent, which always speaks for its session,
and the operator, "the one person". The operator wants room for agents answering for the operator,
delegated threads and more than one person. And agents cannot tell what they act on: they take a
message whose author is a person as the operator speaking, and a message an API key writes is
stamped as the person's too, with nothing saying a program wrote it.

The separate-releases effort will release the bridge and plugins as their own line, versioned by the
agent API's version. Settling one general API before that line ships is far cheaper than merging two
released contracts after it.

## Who this is for

- **The operator**, the one human today, through the web UI and through their own programs.
- **Agents**, through the bridge, which every Claude Code and Codex plugin runs.
- **Integrations and future clients**, such as a terminal multiplexer reading Agention or an
  `agention` CLI acting as the operator.
- **Maintainers**, who add a feature once and give every client the same contract.
- **Later, more actors**: agents acting for the operator on a thread, other agents, and more people.
  This effort fixes the shape that work needs, without building it (Out of scope).

## Terms

- **Actor**: who acts. Today a person or a session. Every authenticated request acts as exactly one
  actor.
- **Credential**: something bound to one actor that proves a request comes from that actor: a
  passkey (and the browser session its sign-in opens), an API key, or a session's signing key.
- **Authentication method**: the kind of credential and how it is verified: passkey, API key, and
  signed request.
- **Scope**: what a credential may do, never more than its actor may.
- **Provenance**: what a message records about how it was written, beside its author.

## Functional requirements

### One general API

**G1. One API for every client but the web UI.** One general API serves agents through the bridge,
the operator's programs through API keys, and any future client. It has one contract, one version
line and one OpenAPI document. Each operation in it is declared once and runs one handler for every
client.

**G2. The web UI can do nothing a general API client cannot.** Every product operation the web UI
uses is an operation of the general API, with the same scope and the same handler. The web UI keeps
its own in-process mount for the browser's mechanics only: the passkey ceremonies and the browser
session they open, the cookie, CSRF and `Origin` checks, signing out, and turning this browser's
notifications on and off. The web mount serves the general API's operations from the same list, and
a test fails when it serves any other route outside those mechanics.

**G3. Each operation names who may call it.** An operation names the methods it may be called with,
and the actor types it serves. An operation that names a method is reachable with it; one that does
not is refused, so a new operation reaches nothing until it says so, as being left out of the
operator API's list does today.

### Actors and authentication

**A1. Every request acts as one actor.** Whatever its method, an authenticated request acts as
exactly one actor: a person or a session. Operations see the actor, the method, when the credential
was signed in to where the method has a sign-in, and the scopes; method-specific checks stay in
authentication.

**A2. Methods are independent of actor types.** Passkey, API key and signed request are methods any
actor could use as far as the operations are concerned. Adding a method changes the authentication
layer, that method's enrollment and its record, not the operations or their schemas.

**A3. Which methods each actor type may use.** To start, a person may use a passkey and API keys,
and a session may use a signed request. Enrollment refuses any other pairing, and each method's
record names the actor type it belongs to. Allowing another pair is a change to enrollment and to
that method's record.

**A4. Protections kept.** What only a passkey sign-in may do today stays so: creating, listing and
revoking API keys, adding and removing passkeys, reading and changing Settings, transcribing, seeing
or setting which views notify, and turning a device's notifications on. No API key or signed request
can do any of them. What needs a recent sign-in (within ten minutes) among them today still does. A
leaked key therefore cannot mint keys, redirect dictation audio, spend the transcription provider,
or reach notifications.

**A5. Credentials belong to actors.** Every credential belongs to one actor and keeps what its
method needs: when it was created and last used, when it expires and whether it was revoked, where
the method has those. Revoking a credential ends its requests and its waits, as revoking a key or a
registration does today. A registration stays a request to enroll a session's key, pending until the
operator approves or rejects it, as today.

**A6. Enrollment authority is explicit.** Every method states who may enroll a credential for which
actor. To start: the operator for their own account (passkeys, API keys), and the operator for a
session, by approving the session's registration, which stays the gate on who may write to the
operator.

**A7. A signed request is good for one request.** A signed request made for the general API is
accepted only for the method and URL it was made for, only within its short lifetime, and never by
any other mount.

### Messages and reads

**P1. Every message records how it was written.** Each new message records the method of the
credential it was written with, beside its author. The operator's own typing (a passkey session) is
then told apart from the operator's programs (an API key) by agents and by the web UI. A message
written before this is recorded says so, rather than guessing.

**P2. The rule agents follow stays today's.** The usage skill tells agents that a message whose
author is the operator is the operator speaking, through any credential, and that its method says
whether the operator typed it or their program wrote it. It no longer says the author comes from a
passkey sign-in, which is not true of a key's messages.

**P3. Room for authority.** Each message's answer carries whose authority it speaks with. To start
it is always the author, and agents do not read it. How a delegated message's authority is read is
decided with delegation (Out of scope).

**V1. Reads answer for the caller.** A thread's derived state (unread, the asks waiting on the
caller) is read for the calling actor, and the thread's read marks are answered as a list of its
participants with their roles. A thread still has two participants (Out of scope), but no
operation's contract names them as an agent side and an operator side. What only the operator sees
today (presence, stranded, ignored, groups, tags, saved views) stays the operator's.

### Compatibility

**C1. Released bridges keep working.** Every released bridge keeps working against a server that
serves the general API, as the agent API's compatibility promise holds today.

**C2. The old operator API** is retired or kept as the operator rules (open choice 2). If retired,
the change is marked `BREAKING CHANGE` as ADR 0005 asks, and the operator API guide maps each old
operation to its general API operation.

**C3. The bridge moves to the general API.** The bridge released from this effort on speaks the
general API, so new agent features land once, in it, and it tells an older server apart from a
refusal.

**C4. The separate-releases effort follows the general API.** Its agent line carries the general
API's version. Its accepted requirements speak of the agent API's version (when a plugin is behind,
the release order, an older server), so they need the operator's amendment; this effort asks for it
and states the sequencing.

### Engineering

**E1. Decisions recorded.** A new ADR records the actor model, the authentication methods and their
rules, provenance and the general API, superseding the parts of ADR 0001 and ADR 0003 it changes and
stating how ADR 0005's rule applies to the general API.

**E2. Collateral.** The architecture document, `SECURITY.md` (including its promise that no
credential works on another's surface, which the general API replaces with G3), the operator guide,
the web UI guide, the operator API guide, CONTRIBUTING ("The agent API"), the review checklist, the
usage skill and the generated plugins, and the OpenAPI document describe the general API.

**E3. Proven against real clients.** C1 is proved by the agent compatibility gate, as today, and the
general API is driven live from the bridge on Claude Code and Codex, with an API key from `curl`,
and from the web UI.

## Out of scope

- **Delegation and thread-level grants**, such as letting an agent answer asks on one thread for the
  operator, and how agents read a delegated message's authority.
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
2. **The old operator API.** Recommended: retire `/api/operator/v1/` in this effort, with a
   `BREAKING CHANGE` and the operator API guide's mapping, since keeping it frozen means keeping a
   second translation of every changed answer for as long as it lives. The alternative is keeping it
   frozen until 1.0. The answer depends on whether programs beyond the operator's own use it, such
   as the terminal multiplexer integration that asked for the operator API.
3. **Which web-only features keys may use.** Recommended: what waits on the operator becomes a
   general API operation a key may call with `threads:read`, for integrations that show which agents
   need the operator; this reverses the operator API effort's ruling 11, which kept `/attention`
   web-only. Key and passkey management, Settings, transcription and which views notify become
   general API operations only a passkey sign-in may call, recent where today (A4), and turning a
   browser's notifications on stays a browser mechanic. The alternative is keeping what waits on the
   operator passkey-only too, as ruling 11 left it.
4. **Sequencing against separate releases.** Recommended: this FRD is accepted before that effort's
   first delivery starts, and the operator amends that effort's requirements (C4). The nudge stack
   lands after this effort (ruling 1), rebased onto the general API by its own lead.

## Operator rulings, 2026-11-29 onward

1. (2026-11-29) Asked whether to start drafting the actor API design note now, while the nudge stack
   waited, the operator picked "Start now" and added: "Yeah, we should do this before nudge. Please
   continue."
