# Review checklist

Agention's project checks: what a reviewer holds a change to, in code, docs or a design document,
beyond the common bar. Reviewers apply them on top of the shared project-review method (the
`project-review` skill), whose shared checks, conditional checks and report format all apply. Every
conditional check applies to Agention, since it has long-lived sessions and threads, persisted
state, optional integrations, CLI, MCP and JSON interfaces, and a declared server, browser and host
matrix ([development context](development-context.md)); the checks below add what only Agention has,
and refine those where noted. Cite a check by its number, such as A3.

The docs named here are the reference for what each check protects. Where they disagree with each
other or with the code, report the conflict rather than choosing.

Agention is a standalone, self-hosted attention inbox on an honor system. It enforces only what the
honor system cannot provide (identity and provenance, isolation, append-only attributed history,
role checks, inert content) and makes everything else easy and visible (`SECURITY.md` "Security
model"; ADR 0001 "Trust model: enforce provenance, not behavior"). Hold changes to both halves:
enforcement must not be missing where the trust model requires it (A2 to A9, A17, A18, A20 to A23),
and must not be built where the trust model says it does not belong (A6).

## A1. Standalone and runtime-neutral

Agention never grants permissions, injects into a chat, controls a harness, or acts on message
content (ADR 0001 "Not doing"). Tailscale is one documented way to host, not a dependency (ADR 0001
"Transport independence"); an execution platform, Agentworks among them, only supplies the session's
default names, and nothing else depends on one; the MCP surface and usage skill work on every
supported agent host (ADR 0001 "Distribution: generated agent plugins"); and Agention uses no paid
service by default: voice's transcription provider is the one optional paid service, which the
operator opts into and which is off until they do (ADR 0002). Look for core paths that import,
require, or default to one host, network, or harness, a paid service on by default or without a
decision of its own, and optionality or dependencies nothing in the docs calls for.

## A2. Actor from authentication, target from the request

The actor is always the authenticated session or the person, never request content; the target is
always named by the request, and the credential only authorizes it (the **Identity and provenance**
invariant in `SECURITY.md` "Security model"). The default grant is one session; a later grant across
sessions, or identity from an external issuer, needs no change to the API (ADR 0001 "Agents,
sessions and threads"), and that seam stays a seam: no code depends on it. Look for a target
inferred from a credential, an actor or session taken from a payload, grants widened by anything a
client controls, and any way to write as the person other than the operator's own sign-in and the
API keys they create, a second person included: agents take the person's messages as the operator's
direction (`SECURITY.md` "Security model" and "API keys").

## A3. Isolation, and unknown equals unauthorized

A target the caller may not access gets the same response as one that does not exist, for every
operation, including reading, archiving, list filters, references to threads, and long-poll wakes
(the **Isolation** invariant in `SECURITY.md` "Security model"; `docs/architecture.md` "Store").
Agents set and filter topics on their own session's threads, and topics never span sessions; a
thread reference names a thread of the same session. Quiet and stranded reach only the operator, and
the operator's session groups, tags, and saved views are operator-only and grant nothing. Look for
distinguishable errors, counts, timing paths, identifiers, or list positions that reveal another
session's threads; references or topics that cross sessions; an archive mark visible to the other
party; authorization not rechecked on each `message_wait` wake; a route taking a thread's number
that reads any of the thread's content before authorizing its session, or answers another session's
number otherwise than a number never given; and presence signals, groups, tags, or saved views
reachable from the agent surface, read or written.

## A4. People and agents authenticate separately

Passkey sessions work only on the web mount, and API keys and agent tokens only on the general API,
which refuses any request carrying a cookie, as the web mount does any carrying an `Authorization`
header (`docs/architecture.md` "HTTP API"). On the general API the bearer's form picks the verifier,
and nothing is both a key and a compact JWS. What each credential then reaches is the authorization
policy's decision (`apps/server/src/policy.ts`), asked before any input is read, and the store's
scope check: deliveries and acknowledging them are a key's or a session's, never the browser's; a
session's signed request reaches a thread's operations and its own status, list, wait, and test
messages, never the operator's operations, and a key the operator's and a thread's, never a
session's own nor those kept to a passkey's sign-in (managing keys and passkeys, Settings,
transcribing, notifications, the drafts, and snoozing), each refusal answered `insufficient_scope`,
403, with its `WWW-Authenticate` challenge, naming the scope only when a scope would grant the call,
in every version served, while a target out of reach stays `not_found` (ADR 0011, ADR 0018;
`docs/architecture.md` "Refusing a call"), as `apps/server/src/http/insufficient-scope.test.ts`
holds. An agent token is verified against its registration's stored public key, bound to its
audience and short-lived, expiring at most five minutes ahead of the server's clock, and on the
general API to its request's method and path, so a token for one API or one request serves no other;
approval and revocation are checked inside each operation's transaction and during long polls, and
only the registration route accepts a key the operator has not approved (`docs/architecture.md`
"Authentication"). Web mutations require the CSRF token and the exact origin, and `Host` must equal
the origin's host. Adding or removing a passkey, and every voice change, needs a recent sign-in; the
last passkey is never removed; removing one ends the browser sessions it signed in (the **Separate
authentication** invariant in `SECURITY.md` "Security model"). The transcription provider's key is
never logged, no answer carries more of it than its last four characters, it goes only to the base
URL it was entered for, and a removed or replaced key is erased from the database's files, so every
write to `voice_settings` runs as an erasing transaction (`SECURITY.md` "Voice";
`docs/architecture.md` "Erasing secrets"). An API key is stored only as its hash, never logged or
answered after its creation; creating and revoking one needs a recent sign-in; its revocation and
expiry are checked inside each operation's transaction, and again on every chunk of a file it
uploads or reads, and end the waits it holds; and every refusal of a key is the same (`SECURITY.md`
"API keys"). A message is delivered to it until it acknowledges it, by marks of its own: delivering
never counts as handling, an acknowledgment covers nothing an answer left out, and it moves no mark
of the operator's or another key's (ADR 0026). The command line client acts with the one kind of
credential its command line names, an API key or with `--as` a session's key, never falls back from
one to the other, and never makes, registers, or replaces a session's key (ADR 0027). Turning a
device's notifications on, and removing a device by its id, this browser's included, need a recent
sign-in; turning this device off needs none (`SECURITY.md` "Notifications"). Look for
identity-header bypasses, an insecure TLS fallback, a first-user-wins bootstrap instead of the
one-time `passkey-link`, recovery paths that skip ceremony checks, a credential's end that leaves a
wait it holds running to its bound, a policy rule that opens an operator operation to a session or a
session's own to a key, a check on the general API that also runs on the web mount, and a bridge or
command line client that sends credentials or message text anywhere but its configured HTTPS origin,
a followed redirect included, or prints a credential (`SECURITY.md` "The agent bridge" and "The
command line client").

## A5. Roles follow the direction of attention

Permissions attach to the requester and audience roles stored on the thread, never to whether the
actor is a person or an agent or how it authenticated (ADR 0001 "Roles follow the direction of
attention"). Asks, withdrawals and topics are the requester's, answers the audience's, a settle
either party's, and a replacement its author's (the **Roles** invariant in `SECURITY.md` "Security
model"); settling has no role check by design. What makes an ask, an answer, a withdrawal or a
replacement valid, and what derives from them, is the thread semantics in `docs/architecture.md`
"Database" and "Store" and ADR 0001 "Threads are append-only logs of messages, with asks": check the
code against them rather than against a copy here. Sessions are always requesters and the operator
is always the audience, but for a session's own hidden test thread, whose audience is its test actor
([ADR 0015](adrs/0015-test-messages.md), A23), so these checks also keep an agent from speaking as
the operator, and a thread the operator starts on a session keeps the session its requester, so it
carries no asks or topic from them. Look for role checks keyed on anything but the roles stored on
the thread, an ask or answer mutated in place, a withdrawal undone, a derived state that counts a
replaced message, and a derived next action, a per-kind lifecycle, or items that open and close
creeping back in (ADR 0001 "Not doing" and "Alternatives considered"); Settled is none of them, a
claim read from the latest message that any later message ends
([ADR 0009](adrs/0009-settled-threads.md)), so look too for it gaining stored state, refusing a
write, or surviving a later message.

## A6. Nothing built beyond the trust model

As material as A5: the server never acts on a deadline, whose consequence is entirely the
requester's choice; goals are set explicitly and never inferred (ADR 0001 "Not doing"); derived
signals, such as overdue, quiet and stranded, inform and never trigger actions or block writes; and
accuracy of an ask's type, impact, priority, and effort, and of progress and session state is the
honor system's, not something to police with enforcement ladders. The server infers one thing a
session did not report: its own write to a thread while idle, reporting no status, makes it working,
logged as inferred, and a stopped session stays stopped (ADR 0001 "Sessions report what they are
doing"). It refuses one thing for a session's state: a stopped session's message that does not say
its state, which it then takes on trust. Notifications inform the operator and never act on an
agent's work: a saved view that notifies may match on open asks, a derived signal, because a
notification only tells the operator, and only an agent's message sets one off, never time passing
(ADR 0008), but for the wake pass below. Two timers change threads. The delivery pass writes only
the test messages a session scheduled to itself, into its own hidden test thread
([ADR 0015](adrs/0015-test-messages.md), A23). The wake pass ends the snoozes the operator set, at
the wake time they chose, writing only their own snooze, notified, and wake marks, and for a snooze
still in effect runs the check an agent's message would, so it notifies only as the operator's
notifying views would then; it writes no message, ask, read or archive mark, or status
([ADR 0020](adrs/0020-snoozing-a-thread.md)). Look for any other timers or jobs that change threads
or a session's status, inferred goals, progress or any other state, automatic withdrawals, archives,
or escalations, a notification that changes a thread or a session or is sent on a timer, and
validation that second-guesses what the agent reports.

## A7. Stale writes, request ids, and read cursors

Refines the shared **Lifecycle, idempotency, and convergence** and **Ordering and enforcement
ownership** checks. Every message states the latest sequence its writer has seen (`seen_through`),
and a stale write fails and returns the missed messages; the server's declines in the operator's
action on many threads are one exception, which ADR 0001 "Read and archive marks, and optimistic
concurrency" records with its bounds, and a delivered test message, written by the server under a
request id it makes from its scheduled row, is the other ([ADR 0015](adrs/0015-test-messages.md)
"Bounded exceptions"). A retried request id with the same content returns the original result, and
with different content is rejected (ADR 0001 "Read and archive marks, and optimistic concurrency").
Marks move only the caller's own cursors, never change the thread or conflict with a write, and
never answer an ask, but for the operator's snooze, the one mark refused as stale, with the missed
messages, since its watermark states what the operator saw
([ADR 0020](adrs/0020-snoozing-a-thread.md)); how they move, and what counts as unread and as
archived, is in `docs/architecture.md` "Store". A session's presence is stamped in a transaction of
its own before the call's work, so a call refused later still counts. A session's status changes
only through its own reports, with its status tool or beside a thread it starts or a message it
sends, and the one inference A6 names: an update merges into the current status and appends the
result to the session log, appending nothing when it changes nothing and carries no note, so it
needs no request id; updates are last-writer-wins and exempt from the stale rule, since only the
session writes its own status. A report beside a write, and the inference from a write, apply in the
write's transaction once its checks pass, so a write that fails changes no status, and the report is
part of the write's digest, so a replay applies nothing again. The UI keeps the draft on a stale
write and offers what arrived (`docs/web-ui.md` "A thread"), and moves the operator's read mark only
through messages they have seen, never on showing them, and through what they act on: an archive,
Mark read, and a reply from the composer at the thread's foot each read through the message they act
on or write, and a send from the Send strip or its sheet through the page's read mark, which it
states as `read_through`, and, by the server's rule for every write, at least through the asks it
answers (`docs/architecture.md` "Writing a message" and "Reading a thread";
[ADR 0022](adrs/0022-a-write-reads-only-as-far-as-its-writer-read.md)), since agents read that mark
as how far the operator has read. Look for marks or derived counts that depart from those
definitions, check-then-write races outside one immediate transaction, writes that skip the sequence
check, a status a write changes outside its transaction, and request-id handling that replays a
different payload.

## A8. Append-only, attributed history

Thread logs, and the session log of session state, are append-only, protected by triggers on every
log table (`docs/architecture.md` "Database"); a thread's state derives from its live messages, and
anything stored beside the log equals a replay of it. Corrections are replacements that append;
actor and credential provenance is immutable; every topic change is an attributed message. Derived
signals are computed in queries, never stored (`docs/architecture.md` "Store"). Look for updates or
deletes on log rows, projections that can diverge from the log, and stored copies of derived
signals.

## A9. Inert content

Message text, details, references, pull requests and branches, and topics are displayed, never
executed, fetched, or followed (the **Inert content** invariant in `SECURITY.md` "Security model";
ADR 0001 "Text is Markdown, rendered inert" and "Not doing"). A message's text and its detail are
Markdown rendered inert, every other text field is plain, and text is stored and returned exactly as
written. A reference is a label plus at least one of an identifier, an HTTPS URL, and a thread of
the same session (`packages/api/src/references.ts`); a pull request or branch is a GitHub repository
with a number or a branch name under git's rules, and an optional HTTPS URL
(`packages/api/src/code-links.ts`), shown by its short form; and `isLinkableUrl` is the one rule for
what shows as a link (`docs/architecture.md` "API contract"). No image written in message text
loads: it shows as a link. A thread's exported Markdown holds message text as inert as the renderer
does, whatever viewer opens it (`apps/web/src/views/thread/export/inert-markdown.ts`, beside
`apps/web/src/markdown/Markdown.tsx`): raw HTML as text, images as links, only `https` links live,
bare addresses escaped, code blocks without a language, and headings, references, `$` and `%%`
unable to reshape the file. Files attached to messages are not message text, and load only as A17
holds them (ADR 0004); message text reaches a file only through a link to one of its own message's
files. A Markdown file's preview renders no more than a message's detail holds, through the same
renderer and its rules, and its links likewise reach only its own message's files. A diagram drawn
from message text is drawn in isolation, so drawing it can neither run anything in the app's page
nor fetch anything, and shows as an image, with the content security policy kept strict: it gains
only the diagram frame's route as a frame source, `blob:` images, media from its own origin for
attachments, `manifest-src 'self'` for the installable web UI, and `worker-src 'self'` for its
service worker and its Markdown parse worker, and the frame's own policy sandboxes it. Look for
content-driven fetches or previews, any call to GitHub or another forge about a pull request or
branch, raw HTML or images other than such a diagram or an attached file reaching the DOM, a link
from text to a file another message carries, a diagram drawn outside its isolation, classes or
styles taken from text, live non-HTTPS links, links to URLs that `isLinkableUrl` refuses, search
text read as query syntax, and message content treated as the operator's direction anywhere, the
usage skill included, unless the operator wrote it (its author is the person).

## A10. Listener, TLS, proxy, and transport

Listen address, TLS mode, and public origin are independent settings; the origin is always HTTPS;
plain HTTP on a non-loopback address (anything but `127.0.0.0/8` or `::1`) is refused unless
explicitly enabled; proxy mode trusts no forwarded or identity headers, but for the address the
audit log records, read from `X-Forwarded-For` only when the peer is a proxy the operator named (ADR
0030; ADR 0001 "Transport independence"; `docs/architecture.md` "Serving"). No authentication
decision or rate limit keys on source address, and each unauthenticated endpoint class has its own
budget, so registration cannot starve passkey sign-in, and failed agent authentication never slows
an approved agent (the **No network identity** invariant in `SECURITY.md` "Security model";
`docs/architecture.md` "Rate budgets"). Every field, list, and page has a documented bound: the
`packages/api` schemas are the bounds (`docs/architecture.md` "API contract"), with the body limits
in `docs/architecture.md` "HTTP API".

## A11. Registration and credential lifecycle

Registrations move through pending, approved, rejected, expired, and revoked. Approval chooses the
agent and an existing or new session; approving a new registration for an existing session grants
its full history, and the approval screen says so. Unapproved registrations expire. Revocation
leaves the session and its threads visible and workable for the operator, marked as having no active
credential, and takes effect during long polls (`docs/operator-guide.md` "Agents" and "Approving
agents"; `docs/architecture.md` "Authentication"). Look for lifecycle transitions without tests,
re-grants that hide their consequence, and revocation that deletes or orphans data.

## A12. Adapters and the agent tool surface

Refines the shared **Service-layer authority and typed errors** and **Consistent interfaces**
checks. The store owns thread, session, and registration rules for every adapter: the CLI, the HTTP
API's general API and web mount, and, through the general API, the bridge's tools
(`docs/architecture.md` "Store" and "HTTP API"). Request and response shapes come from one shared
schema package, `packages/api`. Agents run whatever bridge version their plugin pins, so the general
API serves what every bridge at or above its `oldest` sends and answers what it reads, leaving out
of an answer to an older one the fields added after its version, and the first contract change after
a release bumps its version (`CONTRIBUTING.md` "The general API"). The agent API's place refuses
every released bridge from before the general API, before reading its body, with the answer to
update its plugin, recording nothing but the version an approved key's token states; the agent
compatibility gate checks every released bridge against the server at HEAD (`CONTRIBUTING.md` "The
agent API"). The typed error set (at least invalid input, not found, stale, request-id conflict,
rate limited, unauthenticated; `packages/api/src/errors.ts`) is the same on every mount and in the
bridge's tool errors. Tool names use lowercase letters, digits, and underscores; tool annotations
are true of the tools; `message_wait` stays well below the 60-second Codex tool timeout, worst case
included; tool schemas are the payload reference (`docs/architecture.md` "Agent bridge").

## A13. SQLite persistence and backup

Refines the shared **Recorded state and migrations** check. One SQLite database through
`node:sqlite`, one serialized writer (immediate transactions that are synchronous functions and
never span an `await`), pragmas applied on open, and private file permissions verified independent
of umask (`docs/architecture.md` "Database"; `SECURITY.md` "Private files"). Migrations are keyed on
`user_version` and append-only: a migration that has shipped is never edited. CI checks each
migration against its hash in `apps/server/src/database/migrations.test.ts`, so a change to an
existing hash there is legitimate only for a migration no release tag contains: confirm it is absent
from `git show <latest release tag>:apps/server/src/database/migrations.ts`, or that
`git tag --contains` on the commit that added it prints nothing. A backup is consistent and changes
nothing: `agention backup` opens the database read-only without migrating it and copies it with
SQLite's online backup in one step, into a new private file that it checks and removes on failure
(`docs/architecture.md` "Database"); a raw copy of a running instance's files is no proof of a valid
live backup. Restore is stop, replace the database and its `-wal` and `-shm` files, start
(`docs/operator-guide.md` "Backing up"). History is retained indefinitely (ADR 0001 "Consequences"),
but for the audit log, whose retention removes its oldest events once every sink has them (A20).

## A14. Reproducibility and contract tests

Exact dependency and action pins with integrity checks, each the newest stable release at least
seven days old when chosen unless a recorded security fix cannot wait, installs with lifecycle
scripts disabled (no dependency may need one), `npm audit` and `npm audit signatures`, SHA-pinned
actions, published bundles that declare no runtime dependencies and ship the license and notices,
the generated-plugin drift check, the OpenAPI document's parity test, and the SDD records check
(`CONTRIBUTING.md` "Dependencies" and "Checks"; ADR 0001 "Repository and supply chain"). These are
genuine contract tests, not prose policing; weakening one to get green is Blocking.

## A15. Public readiness and distribution boundaries

Agention is public: a contributor understands its code, decisions, expectations, and contribution
process from the repository alone (`README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/`). The
repository carries its own development contract (`docs/development-context.md`), its design
documents (`docs/sdd/`), this checklist and `docs/live-testing.md`, and no Rulesync sources,
generated agent guidance, private host names, tailnet names, private paths, private account names or
email addresses, or private test inventory. Material SDD decisions reach ADRs or permanent docs
before the SDD locks (`CONTRIBUTING.md` "Design documents"). Product plugins are generated from one
canonical definition with committed outputs (`CONTRIBUTING.md` "Generated plugins"); the usage skill
stays concise and teaches use, never development.

## A16. Evidence for Agention's matrix

Refines the shared **Declared environment matrix** check and the evidence-kind rule in **Tests
police behavior, never our own prose**. Agention's evidence kinds are store and HTTP tests,
component tests, a browser drive with a virtual WebAuthn authenticator and Chromium's fake
microphone against a stub transcription provider, hostile files served to Chromium, PDFs opened in
the operator's own browsers, real-phone passkey and dictation acceptance with a real provider,
notifications delivered through real push services to the operator's own devices, installed plugin
metadata, an authenticated Claude Code or Codex install, the operator's own Grok Build or
Antigravity install, and a live run behind `tailscale serve` from another machine. None stands in
for another; report uncovered dimensions explicitly, and do not re-report the known acceptance gaps
in the development context's "Testing" as new findings.

## A17. Attachments

Files are kept in the database in chunks and served without the app's authority (ADR 0004;
`SECURITY.md` "Attachments"; `docs/architecture.md` "Database", "Store" and "HTTP API"). A file
loads only through the file routes, with their headers: a type from the allowlist, else
`application/octet-stream`; `nosniff`; the `sandbox` policy that allows nothing; same-origin
resource policy; and an attachment disposition for SVG and everything off the allowlist. The web UI
shows a file only as an `<img>`, `<video>` or `<audio>` of its own page, as text it fetched (or a
Markdown file's start rendered as A9 holds message text), or as a PDF in a tab of its own: never in
a frame, and never as a `blob:` or `data:` URL, but for a thread's exports, which download a `blob:`
URL of the Markdown or ZIP archive the page makes, with the `download` attribute, and revoke it.
Nothing chooses a type from a file's bytes or processes an image (the bridge's `file_get` only
confirms an image's signature before showing it), and nothing parses a file but the page rendering a
Markdown file's preview. Who can read a file is who can read its thread, under `threads:read` on
every mount, uploading needs `threads:write`, and every chunk read or written checks the credential
again; a message names only its writer's own pending uploads in its session, and every other
reference is refused alike. Attached files and their bytes are never changed or removed, a
replacement carries a file only by keeping it, and attachments are inside the write's digest, after
its replay. Uploads keep their limits: the file and message bounds, the pending limits counting
uploads still arriving, the free-space floor, the sweep, and the listener's deadlines, under which
only an upload has no total deadline and every body is cut off when idle. The bridge's `file_upload`
refuses anything but a regular file, its key directory and an oversized file, and `file_get` writes
only into its own directory, under names it makes from a reference. Look for a served type a file's
declaration or bytes can steer outside the allowlist, a route answering a file that does not declare
its own policy and caching with `ownHeaders`, a file shown in a frame or through a `blob:` or
`data:` URL, content sniffing, parsing beyond a Markdown file's bounded preview, a reference that
crosses writers or sessions, a chunk read or written without the credential and scope check, a file
route outside the declared thread operations, a file held whole in memory, a route other than the
upload given the larger body bound or no total deadline, a refused upload whose body is read beyond
the adapter's bounded drain, a fetched file named from the sender's name or written outside its
directory, and a file's contents treated as the operator's direction.

## A18. General operations and their scopes

Every operation of the general API is declared once, with the one scope it requires, in the general
operations list (`apps/server/src/http/general-operations.ts`). Being in that list is what puts an
operation on the general API, so one left out stays off it and nothing fails open, and the web mount
attaches the same list, so no operation has a second handler (`docs/architecture.md` "HTTP API");
the test over the web mount's routes (`apps/server/src/http/admission.test.ts`) holds its own routes
to the named browser mechanics, which hold a cookie or the browser's own device. Who may call each
operation is the authorization policy's, never the declaration's. What no key may call, such as
managing keys, passkeys, Settings and notifications, transcribing, the drafts, and snoozing, is an
operation under a scope of its own that the policy keeps to a passkey's sign-in, and a key holds
only the scopes some operation a key may call requires, so `createApiKey` refuses the rest and no
key holds a scope that grants it nothing today. Each operation requires the narrowest scope that
covers it: an operation a read scope grants is a `GET` without a body whose store work writes
nothing, but for acknowledging, which writes only a key's own acknowledgments or a session's read
mark, which the test over the list in `apps/server/src/http/operations.test.ts` holds, and
approving, rejecting or revoking a registration needs `sessions:approve`, which no other scope
includes. One operation needs a second scope for some of its fields: approving a registration that
also sets the session's group or tags needs `sessions:write` beside `sessions:approve`, which the
store checks inside the approval's transaction, answering a key without it `insufficient_scope`
naming the field and the scope and applying nothing, as
`apps/server/src/http/groups-and-tags.test.ts` holds. Files are their threads': uploading and
removing a pending upload need `threads:write`, and a thread's files and reading one `threads:read`.
Saved views have scopes of their own, `saved-views:read` and `saved-views:write`, so no thread or
session scope grants them. Three crossings are intended: renaming a tag, under `sessions:write`,
also rewrites the saved views naming it inside its transaction, so they keep their meaning, as
`apps/server/src/http/saved-views.test.ts` holds; replacing or removing a view that notifies, under
`saved-views:write`, changes what notifies, ending its notifying when the new list has a filter on
that a notifying view refuses or the view goes, as `apps/server/src/http/notifications.test.ts`
holds (ADR 0008); and reading, archiving, or writing in a thread as the operator, under
`threads:write`, closes the thread's notifications on the operator's devices as far as that read,
archive, or write reads (a write stating `read_through` leaves open those of later messages), as
`apps/server/src/store/notifications.test.ts` holds ("closes once on an API key's read"; ADR 0016).
None grants any other reach: a key can neither see nor set which views notify, nor reach a device,
nor close a notification but by reading or archiving its thread; only a key holding `audit:read`
sees their history, in the audit log, and sets none of it. The mount refuses a missing scope before
reading input, and the store operation confirms the same scope inside its transaction, which a test
over every operation in the same file holds; a file's chunk reads and writes are store calls too,
and confirm it as every other does. Each chunk also re-checks the credential, in its own
transaction, so a transfer stops within one chunk once its credential is revoked or expires (one
check for both), which the store's `apps/server/src/store/files.test.ts` ("stops within a chunk once
its credential is revoked") and the HTTP tests in `apps/server/src/http/files.test.ts` (the same,
for a read) and `apps/server/src/http/general-files.test.ts` (an API key's upload and read) hold. A
later resource adds scopes of the form `<resource>:<access>` to `packages/api/src/scopes.ts` and
never changes what an existing scope grants (`SECURITY.md` "API keys"). What each scope grants is
written once, in `scopeGrants` in `packages/api/src/scopes.ts`, which the API key form and the API
reference's API key scheme take it from; where `SECURITY.md`, `docs/operator-guide.md`, and
`docs/architecture.md` say what each scope grants, they say it again for their readers, and change
with it. Look for a route added to the web mount outside the list and the named routes, an operation
with a scope wider or narrower than what it does, a write across resources beyond the tag rename's,
a notifying view's replace and removal, and the closing that a thread's read or archive sends, a
saved views read that shows whether a view notifies, a read-scoped operation other than
acknowledging that writes or takes a body, a store operation or a file's chunk read or write that
leaves its scope to the mount, an operation whose body or answer is bytes but not declared so, a
policy rule that opens managing credentials, Settings or notifications to a key, a key created with
a scope no operation a key may call requires, a scope whose meaning changes, and a grant written
outside `scopeGrants` or a doc's account of the scopes that disagrees with it.

## A19. The general API contract and its document

The general API's version is in the `Agention-API` header, and a released version never changes, but
for the exceptions ADRs 0018 and 0028 record, by the operator's rulings: the first change to its
contract after a release, a new operation, a new field, or a change in what a field or value means,
bumps it, and later changes before the next release join that version; the server serves every
version from its oldest, leaving out of an older version's answers the fields added after it, and
refusing a request field added after the version a request states, since a server of that version
would ignore it (`CONTRIBUTING.md` "The general API"; ADRs 0011 and 0013). ADR 0005's change of
meaning in place does not apply to a released version; look for a change to a version a release
already serves without a bump, for a request field added later that an older stated version gets
ignored rather than refused, and for a request stating no version, or one not served, reaching
anything before its refusal but what ADR 0012 allows: the token check on its headers and the version
recorded on an approved key's session, within that key's budget for refused calls, with the refusal
unchanged and nothing else recorded. The OpenAPI document, `docs/api/openapi.json`, is generated
from the declarations and never edited by hand: a change to an operation, or to a schema one uses,
regenerates it with `scripts/generate-api-docs.sh` in the same change, and its diff is reviewed as
the contract change it is; the server's suite fails while the committed document differs from the
code's (`CONTRIBUTING.md` "Generated API document"; `docs/architecture.md` "API documentation"). A
saved view stores the list's view schema (`threadsView`) whole and reads it back strictly, so a
change to that schema that would refuse a stored view, or change what one keeps, ships with a
migration rewriting the stored views (`docs/architecture.md` "Saved views"). Such a migration also
turns notifying off for a view its rewrite gives a filter on that a notifying view refuses
(`refusedFiltersOn` in `packages/api`), since only turning notifying on and a replace keep that none
has one (ADR 0008). Look for a contract change whose document was not regenerated, a change to the
list's view schema without that migration, a migration rewriting stored views that leaves a
notifying view with a refused filter on, a regenerated document whose diff removes or narrows
anything a served version carries, a document that describes more than the server checks (it may
describe less: a rule enforced only in code answers `invalid_input`, naming the field when the rule
concerns one), and documentation served with anything beyond the contract or without `--api-docs`.

## A20. The audit log

Every write but the operator's drafts, read marks, acknowledgments, and a session's test messages to
itself (A23), every sign-in and every credential change records its event in the same transaction as
the change, through `recordAudit` in the store function that makes it, so neither exists without the
other and a failed insert fails the write; a failure is recorded in a transaction of its own, only
once it has spent its rate budget, and coalesced per kind and minute (`docs/architecture.md` "Audit
log"; `SECURITY.md` "Audit log"). Nothing secret or content-bearing reaches the builder: its inputs
are typed ids, numbers, flags and the names the operator and agents chose, read from rows the store
holds, with no field for a request body, message or answer text, a title, a file name or a secret.
What clients chose reaches an event only as the bounded values `SECURITY.md` "Audit log" lists; a
failure names its route's pattern, never the path the client sent. A new write joins the coverage
test, `apps/server/src/audit/coverage.test.ts`, which fails on a `POST` declaration or a web route
without a driver, and its event validates against the pinned OCSF schemas; an action that records
nothing joins its one list of read marks only by a maintainer's decision, and the draft operations'
drivers record no events, by the decision ADR 0014 records: a draft changes nothing anyone else
sees. The log stays append-only: its triggers allow only an open failure's count to change and only
the oldest event, once every sink's cursor has passed it, to be removed. Sinks are configured only
by `serve` options, none of which takes a secret, and no API key, agent or browser can change one; a
network sink's credentials come from the environment only, as the OTLP sink's headers come from
`AGENTION_AUDIT_OTLP_HEADERS`, kept in memory alone; a sink's stderr lines name it by its kind,
never its destination, and its state in `audit_sinks`, which the dispatcher writes, keeps a
failure's class and its error code or HTTP status, never its message; the command line writes it
only as `agention audit forget-sink` deletes a sink's row and `agention audit skip-event` moves a
paused sink's cursor onto the one event its pause named. The OTLP sink's URL passes the
transcription provider's base URL rule, and its requests follow no redirect and time out; it retries
only what OTLP calls retryable, with a backoff and `Retry-After`, halves a batch on a 400, 413, or
422 until a request is taken or holds a single event, keeping a 413's smaller size for the run but a
400's or 422's only until the refused request's events are delivered, and pauses on every other
refusal and on such a refusal of a single event, keeping its cursor and events, until the next start
(`apps/server/src/audit/sinks/otlp.ts`, `sortAnswer`); the one exception is the operator's choice,
`agention audit skip-event`, which skips the single event a refusal of it alone named, recording the
skip as an event of its own. Reads record nothing, the log's own included (A18): reading it is three
general operations under `audit:read`, its events, its sinks' delivery, and its settings, which the
policy admits to the operator through a passkey or a key and never to an agent, and each read of the
events walks the index its leading filter names, never the whole log. The database's retention
window is read through `auditSettingsInEffect`, at use, by the prune and the operations alike, so no
reader holds it on its own; the exceptions are the save, which reads the value saved inside its
transaction to tell whether it shortens the window, and `agention audit forget-sink`, which reads it
to say what applies once the last cursor goes. Saving the window takes a recent passkey sign-in, and
the save's transaction refuses shortening it without `confirm_removal` unless a configured sink has
its cursor, its refusal counting in `would_remove` what the prune would remove under the shorter
window by the prune's own rule (`removableEvents`). With no cursor, the prune removes nothing until
the warning has stood for 5 days under the window in effect, by the time the prune records, in its
own transaction, and clears once the warning stops, a save changes the window, or a cursor opens or
is forgotten; the reads answer from it and write nothing. The files' keep is `--audit-keep-days`
alone. Look for a write without its `recordAudit`, an event recorded outside its change's
transaction, an input field that could carry text a client chose or a secret, a failure recorded
before its budget is spent or twice, a sink that can block a write, a delivery that can skip or
reorder events, a refused delivery sent again in a loop or skipped but by that command, a sink's
message, destination, or headers reaching `audit_sinks`, a stderr line, or an answer, the database's
window cached or read other than through `auditSettingsInEffect`, a shortening the save admits
unconfirmed that removes an event no configured sink holds, a count that differs from what the prune
removes, a removal with no cursor before the warning has stood its 5 days, the warning's record kept
across another window or a stop, or written by anything but the prune, a save that changes the
window, and a cursor opened or forgotten, and a read of the log a session can reach or that writes.

## A21. Web Push to the operator

The server notifies the operator's devices through Web Push to the web UI, and nothing else, and
closes those notifications the same way once their thread stops needing the operator (ADRs 0008,
0016, and 0020; `SECURITY.md` "Notifications"; `docs/architecture.md` "Notifications" and "Closing
notifications"). It sends only to the known push services' hosts, matched at a dot boundary and
never resolved by our code, over HTTPS on the default port, following no redirect, within a timeout,
checking the endpoint when a device registers and again before each send
(`apps/server/src/push/endpoint.ts`). Every payload is padded to one size, a close's as a
notification's, every push carries the same headers, Urgency `high`, one lifetime, and no `Topic`
header, so nothing in a push's headers, size, or content tells a close from a notification (only
which devices receive it differs, a close going only to those that can close), the token's subject
is the project's URL, and nothing a push service sees in clear names a thread or links one push to
another. A notification's payload holds a thread's number, the message that notified, the thread's
wake count, its title, and why it needs the operator, never a message's text, and, for service
workers older than threads numbered across the system, its agent, session, and number within the
session; a close's holds the thread's number, the message, and the wake count alone; and what
notifies is a saved view's filters with search, overdue, the agent's reading, and snoozed refused,
so nothing notifies on what messages say or on time passing. The one timer that notifies is the wake
pass (A6), only for a snooze the operator set, at its wake time, and only as their views would for
an agent's message then; the notified mark, every match on it, and the worker's record go by the
pair of wake count and message, so a wake's notification shows past the snooze's close of the same
message. A close leaves by one path alone: through the store's `afterNotifiedCleared` after a write
that cleared the mark, by `closeNotified` in `apps/server/src/store/notified.ts`, commits, never
from a rolled-back write. It goes only to a device whose worker said it can close, since an older
worker shows a close as a generic, audible notification. The push key and the subscriptions are
secrets the server holds: never logged, never answered but the public key, and a log line names a
device by its id and its push service's host, never its endpoint's path; every write that removes or
replaces a subscription, directly or through passkey deletion, runs as an erasing transaction
(`{ erase: true }`, `docs/architecture.md` "Erasing secrets"). The service worker has no fetch
handler and caches nothing, builds a thread's route from the payload's identifiers, never a URL,
posts the thread to open only to a window on a route of the web UI, keeps of a close or a
notification it showed only the thread's number, the message and wake count, and when it arrived,
for the push lifetime, and shows nothing for a close. Only the browser session manages devices and
which views notify: the authorization policy keeps those operations to a passkey's sign-in, and this
browser's own device's mechanics are the web mount's. Look for a send to a host outside the list or
one resolved first, a redirect followed, a payload whose size follows its content, a close whose
headers differ from a notification's, a field of message text or a per-thread value in clear, a key
or an endpoint's path in a log line or an answer, a direct or passkey-cascaded `push_subscriptions`
removal or key update without `{ erase: true }`, a rule matching on message text or set off by a
timer other than the wake pass, a match on the notified mark by its message alone, a snooze set by
anything but a passkey's sign-in, a close sent inside a transaction, by any other path, or to a
device not stated able to close, a clearing of the mark outside `closeNotified`, a notification
operation the policy opens to anything but a passkey's sign-in, a device's mechanics leaving the web
mount, and a worker that navigates to or fetches a URL from a payload, keeps a title or text, or
shows something for a close.

## A22. The operator's drafts

The server keeps the operator's drafts, one per thread and one per session for a new thread (ADR
0014; `SECURITY.md` "Drafts"; `docs/architecture.md` "Drafts"). Their operations are under
`drafts:read` and `drafts:write`, scopes no key may hold, and the authorization policy keeps them to
a passkey's sign-in, so no API key or agent reaches one, and an agent learns nothing of a draft
until it is sent; the thread list's `draft` filter and its counts say only whether one exists. Every
save and discard states the revision it builds on, and one that is not current is a `conflict`;
revisions only rise, every end moves the key on to a new revision, even of a draft already ended or
never written, a draft that ends keeps its row with no content, and rows are never removed, so a
stale save never brings back words sent or discarded. A page whose base is in doubt, after a save
whose answer was lost or a keepalive save, fences it with an answered write before a send or a
discard states it, never with a read alone. A web write that states `draft_revision` ends the draft
in its own transaction, only when it appends and only at that revision, keeping the write's request
id on the ended draft, and the revision stays out of the write's digest; a save that names sends
that did not land, as far as the page knows, spends them, and a spent send stating an older revision
is refused. The browser keeps a copy for each page only until the server confirms it, each page
writing and forgetting only its own, and meets a server draft that differs, live or ended, with the
one offer rather than saving over it; a page gone's copy is taken up by another page or the retry
only once the browser has let go of that page's lock, never an open page's; only a key that never
had a draft takes a copy unasked, and a copy kept as a send went is judged sent only by a draft
ended with that write's request id. A part added to the document reads as empty from a draft stored
without it, so every stored draft still reads. Drafts record no audit event. Look for a draft
operation under a scope a key may hold or that the policy lets an API key or an agent call, a
draft's content in an answer to a key or an agent or in a log line, a save that skips the revision
check or lowers a revision, a send that ends a newer draft or ends one on a replay, a page that
saves over a draft that changed or ended elsewhere without asking, a page writing another page's
copy or taking an open page's, two pages taking one copy, a page taking a copy whose save by the
retry, or by its page after it went, is on its way, a send that may yet land settled by anything but
a save that spends it or a draft it ended, a read at a page's own base taken as one of its saves in
doubt, an empty copy taken over as no end, a copy of words the server already confirmed that names
no send yet to be spent, a page gone or restored writing a copy another page took up, an end that
leaves the revision where it was, and an upload a draft holds removed while a draft still names it.

## A23. Test messages

A session schedules test messages to itself, which the server delivers later into its test threads,
written by its test actor (ADR 0015; `SECURITY.md` "Security model"; `docs/architecture.md` "Test
messages"). Only the session's own signed requests schedule one, through general API version 11 or
later; the authorization policy keeps the operation from every key and the browser. A test thread is
one whose audience is its session's test actor, and the schema's triggers hold that only that actor
writes into it, each message text alone, and that it writes nowhere else. Delivery deletes each due
row and appends its message in one transaction, and wakes the session's waits once it commits; a
message falls due within a minute, and the first pass as the server starts delivers what fell due
while it was down. The operator never sees a test thread: `threadsSeen`, through which every read of
threads goes, holds one only for its own session, `authorizeThread` answers one as a thread that
does not exist, and the positions the operator's list and wait answer with count no test message.
Nothing about one notifies, counts, infers the session's status, or is recorded in the audit log,
and no message references one. A request stating version 10 is answered without them. Look for a new
operator read of threads that does not leave out test threads, a test thread's id or count reaching
the operator, a write path that lets a session, the operator or another session write into a test
thread or the test actor write elsewhere, a delivery outside a transaction or that could deliver
twice, an audit event for a test message, and a test message carrying anything but text or taken
anywhere as the operator's words.
