# Actor API: Functional Requirements

- Status: Accepted by the operator on 2026-11-30 (ruling 2), with rulings 3 to 13; C4 amended by
  ruling 7, C1 by ruling 8, G2 by ruling 9
- Date: 2026-11-29
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan and LLDs and
  records operator rulings here verbatim.
- Origin: the operator's thread "Generalized actor API idea" in Agention (2026-11-26 to 2026-11-27),
  and the direction of 2026-11-29 to design it now, ahead of session monitoring and nudge (ruling
  1). The baseline is Agention as released in 0.8.0 with system-wide thread numbers (agention#211)
  built on it, which this effort follows (ruling 3). Research: [prior art](prior-art-research.md).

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

System-wide thread numbers (agention#211) cut both APIs over to their new versions, refusing older
plugins. The separate-releases effort will release the bridge and plugins as their own line,
versioned by the agent API's version. Settling one general API before that line ships is far cheaper
than merging two released contracts after it.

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
notifications on and off; and, for as long as system-wide thread numbers serves it, that effort's
lookup of an old per-session web address (ruling 9). The web mount serves the general API's
operations from the same list, and a test fails when it serves any other route outside those
mechanics.

**G3. One policy decides who may call what.** Which actors, which methods and how recent a sign-in
may call each operation is one authorization decision, made in one place for every operation. The
operations, their schemas and the API's contract carry no notion of it, so the API surface is the
same for every client, and changing who may call an operation changes that policy alone. An
operation the policy does not name is refused to every caller, as being left out of the operator
API's list makes an operation unreachable today (rulings 2 and 6).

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

**A4. Protections kept, as the policy's starting point.** To start, the policy keeps what only a
passkey sign-in may do today: creating, listing and revoking API keys, adding and removing passkeys,
reading and changing Settings, transcribing, seeing or setting which views notify, and turning a
device's notifications on; and it keeps the recent sign-in (within ten minutes) where today needs
one. No API key or signed request can do any of them, so a leaked key cannot mint keys, redirect
dictation audio, spend the transcription provider, or reach notifications. Turning this browser's
own notifications on stays a browser mechanic (G2); each of the others is an entry in the policy
(G3), not a property of the operation.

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
accepted only for the method and URL it was made for, and only within its short lifetime.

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

**C1. Older plugins are refused once, with the fix.** As system-wide thread numbers do (its ruling
4), the general API cuts over once: a bridge from before it, which speaks the agent API, is refused
before anything it sent is recorded, with a message the agent can relay telling the operator to
update the Agention plugin and restart the session (ruling 4). From then on the general API serves
every version from its oldest, 10, leaving out what later versions added, as the agent API does
today, so a plugin left as it was keeps working when the server is upgraded (ruling 8).

**C2. The general API replaces the operator API.** Whatever version of the operator API is served
when this effort lands (version 2, after system-wide thread numbers) is no longer served. The change
is marked `BREAKING CHANGE` as ADR 0005 asks, and the operator API guide maps each old operation to
its general API operation (ruling 5).

**C3. The bridge moves to the general API.** The bridge released from this effort on speaks the
general API, so new agent features land once, in it, and it tells an older server apart from a
refusal.

**C4. The separate-releases effort follows the general API.** Its agent line carries the general
API's version. Its accepted requirements speak of the agent API's version (when a plugin is behind,
the release order, an older server), so they need the operator's amendment. This effort's lead
drafts it as a message in that effort's SDD, for the operator to accept there (ruling 7), and states
the sequencing.

### Engineering

**E1. Decisions recorded.** A new ADR records the actor model, the authentication methods and their
rules, provenance and the general API, superseding the parts of ADR 0001 and ADR 0003 it changes and
stating how ADR 0005's rule applies to the general API.

**E2. Collateral.** The architecture document, `SECURITY.md` (including its promise that no
credential works on another's surface, which the policy of G3 replaces), the operator guide, the web
UI guide, the operator API guide, CONTRIBUTING ("The agent API"), the review checklist, the usage
skill and the generated plugins, and the OpenAPI document describe the general API.

**E3. Proven against real clients.** The general API is driven live from the bridge on Claude Code
and Codex, with an API key from `curl`, and from the web UI, and an older plugin is shown refused
with its fix.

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

## Operator rulings, 2026-11-29 onward

1. (2026-11-29) Asked whether to start drafting the actor API design note now, while the nudge stack
   waited, the operator picked "Start now" and added: "Yeah, we should do this before nudge. Please
   continue."

The operator answered in Agention on 2026-11-30 (thread 8 of `wf-agention-dev/wf-agention-apimcp`,
message 6), to the asks of message 4:

**2.** "Accept the actor API requirements (#213), revised to your answers below?": "Accept", adding:
"Just please don't assume too much as far as "what requires a passkey". That should be a single,
swappable decision that gates an otherwise completely general API surface."

**3.** "Land #211 (system-wide thread numbers) first, then the actor API on top of it?": "#211
first".

**4.** "Released bridges: cut over hard as #211 does (no frozen agent mount), or keep a frozen mount
for them?": "Cut over hard".

**5.** "Let the general API replace the operator API (whatever version #211 leaves), with a BREAKING
CHANGE and a mapping table?": "Replace it".

**6.** "Let API keys read the attention counts (what waits on you), reversing operator API ruling
11?": "Open to keys", adding: "Again, "passkey-only" is just an authz decision. It should not have
any structural representation in the API."

Message 4's detail listed two things as unchanged from the draft's recommendations, which accepting
the FRD (ruling 2) accepted: the shape only in this effort (delegation, more than one person and
agents writing to agents later), and C4's request that the separate-releases requirements be amended
to the general API's version, with that effort's first delivery after this effort's general API
delivery. The amendment itself is that effort's FRD, the operator's to make; this effort has only
asked for it.

The operator answered in Agention on 2026-11-30 (thread 8 of `wf-agention-dev/wf-agention-apimcp`,
messages 8 and 13), to the asks of messages 7, 9 and 10:

**7.** "Who carries the separate-releases FRD amendment (to the general API's version, its first
delivery after this effort's general API delivery)?": "You draft it".

To the ask of message 7 on counting system-wide thread numbers' old-address lookup as a browser
mechanic, the operator asked: "Why bother if it's just a browser mechanic? They just need to refresh
to get the latest app, right?" Message 9 answered that a refresh updates the app but not addresses
kept outside it (bookmarks, shared links, notifications already on a device), which only the lookup
resolves, and asked again (ruling 9).

**8.** "After the general API's one-time cutover at version 10, should later versions keep serving
older ones (as the agent API does today), or serve the newest only?": "Cut over once", described in
the ask as "Oldest stays 10; later versions downgrade answers; separate releases' rules carry over".

**9.** "Keep #211's old-address lookup (old bookmarks, shared links and notifications already on
devices keep opening their thread)?": "Keep it 30 days". The ask described that option as removing
the lookup with system-wide thread numbers' temporary notification fields, which was wrong about
that effort: it keeps the lookup with no end date, for old addresses and to move unsent drafts until
browser drafts move to the server. Message 15 corrected this and put the lookup's lifetime to the
operator again. That lifetime is system-wide thread numbers' requirement N8 and its draft move,
whatever the answer, so it is that effort's to record; this effort names the lookup in G2 for as
long as it is served.

The operator answered in Agention on 2026-11-30 (thread 8, message 16), to the ask of message 15:

**10.** "Knowing #211 keeps the old-address lookup with no end date (it also moves unsent drafts),
what should happen to it?": "Remove after 30 days, I comment on #211". This effort's lead posted the
answer on agention#211 for that effort's lead to confirm with the operator and record; G2 is
unchanged, since it names the lookup for as long as it is served.

The operator answered in Agention on 2026-11-30 (thread 8, message 28), to the asks of message 27,
after the drafts and live threads effort reported the operator's answer there that its part 2 "waits
for the actor API":

**11.** "Confirm: the general API takes version 10, and drafts part 2 (#223) ships its read-mark
change inside it rather than taking its own version?": "Confirmed".

**12.** "Hold server releases from #222's merge until actor API deliveries 2 and 3 (#224, #225) and
drafts part 2 (#223) merge, so version 10 ships whole?": "Hold until those merge".

With them the operator wrote: "Yeah, I'm a little confused as to why we're even talking about API
version 10. Wouldn't this be a brand new API with a brand new sequence? It's not a big deal, but it
just seems strange to me. That said, the principle here, you're going to be the first to move. We'll
break the API once with this, and then we'll come back and add drafts and other stuff afterwards."
Message 29 answered that 10 continues the agent API's sequence, so no number names two contracts and
the retired agent path states 10 to give released bridges the right fix, and kept 10 unless the
operator prefers to restart.

The operator answered in Agention on 2026-11-30 (thread 8, message 33), to the ask of message 31,
after delivery 4's live run passed on Claude Code and could not run Codex under the live-testing
rails:

**13.** "How should delivery 4's Codex live run be covered?": "Claude Code is enough", described in
the ask as "Check the box with Codex recorded as covered by the static check and the shared bridge;
the plan says so".

Answered in Agention, thread 47 (message 12), on 2026-12-01, to the audit log effort's ask 5 ("A key
holding audit:read can read the history of passkey-only management (notify settings, push devices,
key names, and permissions). Which way should it go?"), recorded here as an exception to A4:

**14.** "audit:read sees it all (Recommended)", described in the ask as "Reword the no-key
statements to except audit:read, and disclose fully what the permission reveals."
