# Thread numbers: High-Level Architecture

<!-- cspell:ignore cutover uids -->

- Requirements: [FRD](frd.md), accepted 2026-11-29 with its rulings; research:
  [prior art](prior-art-research.md); plan: [plan](plan.md)
- Paths are relative to the repository root; line numbers are at `main` 57e46703.

## Decisions at a glance

- **The number is `threads.id`.** It is already system-wide, given in creation order, and never
  changed (`apps/server/src/database/migrations.ts:136-147`); no column is added and nothing is
  renumbered (N1, N2). A thread cannot be deleted today, since every thread is created with its
  first message (`apps/server/src/store/threads.ts:612-625`), messages point at their thread
  (`migrations.ts:205`) and cannot be deleted (`messages_no_delete`, `:213-216`), and foreign keys
  are on (`apps/server/src/database/database.ts:53`); a store test pins that, so N1 holds with no
  new schema.
- **Names.** A thread object carries its number as `id`; a field pointing at a thread is
  `thread_id`; a thread's routes are `/t/:id`. The per-session `number` leaves every answer and
  request, apart from the web UI's old-address lookup.
- **The store works by id.** One function reads a thread by id with its session and authorizes that
  session; every store operation on a thread takes its id. The per-session number stays inside the
  store only, where stored references and write digests have always recorded it (E1).
- **A hard cutover** (rulings 4 and 6) through the existing supported-versions mechanisms. The agent
  API's version and oldest both become 9, so a released bridge is refused with the existing "update
  your plugin" answer. The operator API serves version 2 alone (ruling 6).
- **Old things that keep working**: old web addresses through one lookup on the web mount;
  notifications from an old service worker, in a new window or an open one; drafts, moved once to
  their thread's id.

## Storage

- **No migration.** `threads.id` is an `INTEGER PRIMARY KEY` that SQLite assigns as one more than
  the largest (`threads.ts:612-618` never sets it), so ids are dense and in creation order. New
  threads keep getting a per-session number, since the column is `NOT NULL` and removing it would
  rebuild the table; nothing outside the store reads it. Migration 1 is frozen, so its comment at
  `migrations.ts:133-135` stays; a comment beside the store's read-by-id function and
  `docs/architecture.md` "Database" say what the number now serves.
- **References.** `messages.message_references` keeps storing
  `{label, thread: <per-session number>}` (`threads.ts:255`), one stored form for old and new
  messages, translated at one write site and one read site. Writing takes `thread_id`, checks that
  the thread is in the writer's session as `checkReferences` does (`threads.ts:347-358`, the same
  `invalid_input` for an unknown and another session's thread), and stores its number; reading
  (`thread-reads.ts:645-647`) joins the number to `threads.id` within the message's session and
  answers `thread_id`. The stored key `thread` means the per-session number, which the comment
  beside `checkReferences` records.
- **Write digests.** `writeDigest` keeps hashing `{session, thread: <per-session number>}`
  (`threads.ts:706-710`, `817-821`), taken from the thread's row. A write's references are hashed
  too (`apps/server/src/store/digest.ts:22`), and today the digest is taken before references are
  stored (`threads.ts:593`, `706`, `255`), so creating and sending first turn each reference's
  `thread_id` into the stored form, `thread` with its per-session number within the authorized
  session, and hash and store that one form. A request id retried after the upgrade then keeps its
  original answer whichever API version sent it (E2); `replayed` rebuilds the answer from rows
  (`threads.ts:126-150`), now with `thread_id`.
- **List cursors** keep their ties on `session_id, number`
  (`apps/server/src/store/thread-lists.ts:272-306`), which are internal and say nothing about other
  sessions.

## Routes

The thread operations every mount shares (`apps/server/src/http/thread-operations.ts`) move from
`/s/:agent/:session/threads/:thread` to `/t/:id`:

| Today                                                               | After                                                  |
| ------------------------------------------------------------------- | ------------------------------------------------------ |
| `GET /s/:agent/:session/threads/:thread`                            | `GET /t/:id`                                           |
| `POST .../threads/:thread/messages`, `/read`, `/unread`, `/archive` | `POST /t/:id/messages`, `/read`, `/unread`, `/archive` |
| `GET .../threads/:thread/files`, `.../messages/:seq/files/:name`    | `GET /t/:id/files`, `/t/:id/messages/:seq/files/:name` |
| `GET /s/:agent/:session/threads/:thread/neighbors` (operator)       | `GET /t/:id/neighbors`                                 |

Session-level routes keep their paths: creating a thread, listing and waiting on a session's
threads, and uploads, under `/s/:agent/:session`. The old thread routes are gone, so a request to
one answers `not_found` on every mount, as an unknown route does
(`apps/server/src/http/app.ts:195-196`).

**Resolving and authorizing.** A `threadIdParams` schema replaces `threadParams`
(`packages/api/src/routes.ts:15`). The store's operations take `{id}`; one store step reads the
thread with its session and agent and calls `authorize` on that session
(`apps/server/src/identity.ts:172-187`) inside the operation's transaction. An unknown id and
another session's id both fail as `not_found` before any of the thread's content is read (N10).
Every store operation addressing an existing thread moves to it: the 9 `requireThread` calls, the 16
uses of `target.thread`, and the `authorizeSession` calls among them. Operations that address a
session, such as creating a thread, listing, waiting, and updating the session's status, keep
`authorizeSession`.

**The old-address lookup**, on the web mount only: `GET /s/:agent/:session/threads/:number/id`
answers `{id}` for a thread the operator may read, and `not_found` otherwise. It serves old web
addresses, notifications from old service workers, and the draft move (N8, E2), until the cleanup
release below.

**Bulk and action targets** (`packages/api/src/thread-lists.ts:559-670`): `{agent, session, thread}`
becomes `{thread_id}`, in requests and results, and `/threads/actions/matching` answers `thread_id`.
The API's schemas drop fields they do not know, so an old `{agent, session, thread}` target is
refused for its missing `thread_id`.

## Answers

- `threadSummary.number` becomes `id` (`packages/api/src/threads.ts:582`), and `writeResult` becomes
  `{thread_id, seq}` (`:617-619`), since it names a message, not a thread.
- A reference answers `thread_id` in place of `thread` (`packages/api/src/references.ts:46-53`).
- The push payload (`packages/api/src/notifications.ts:96-108`) gains `thread_id` and keeps `agent`,
  `session`, and `thread`, the per-session number, so a device whose service worker predates the
  change still shows and opens the thread (N8). The larger payload no longer fits the fixed record
  (`apps/server/src/push/encryption.ts:12`, its largest-payload test at
  `encryption.test.ts:94-104`), so `paddedLength` grows from 1024 to 1088 bytes, still one size for
  every message and well within the smallest push service limit. The old fields, and the larger
  record, go in the first release more than 30 days after this one (agention#218). Thirty days
  bounds how long the fields stay, not how long old workers live: an updated worker takes over only
  once every web UI window the old one controls has closed, so a device whose web UI stays open
  throughout can keep an old worker past it. Such a worker cannot read the newer payload, so it
  shows its generic notification, which opens the inbox rather than the thread, until the operator
  closes every web UI window and opens one again.
- `docs/api/openapi.json` is regenerated; its `info.version` names agent API 9 and the operator
  API's version.

## The agent API

- **Version 9, oldest 9** (`packages/api/src/agent-api.ts:12`). `requireServedAgentApiVersion`
  (`apps/server/src/http/agent-api-version.ts:37-62`) refuses an older version with the answer to
  update the plugin, before authentication; `agent-api-oldest.test.ts` already proves the mechanism
  with a mocked oldest.
- **Dead version gates go.** The three constants the `added[]` table uses
  (`codeLinksAgentApiVersion`, `summaryLinksAgentApiVersion`, `settledAgentApiVersion`,
  `agent-api.ts:21-30`) and their uses in `openapi.ts` and the tests are deleted. With version and
  oldest both 9, no answer needs reshaping, so the `added[]` table and `answerAsStatedVersion`
  (`agent-api-version.ts:64-139`) go too; version validation stays. The next field added while
  `oldest` stays at 9 brings the mechanism back, which `CONTRIBUTING.md` "The agent API" describes.
- **The rule changes.** `CONTRIBUTING.md` "The agent API" and review check A12 say that the agent
  routes accept what every released bridge at or above `oldest` sends, that older ones are refused
  with the update answer, and that the gate checks both.
- **The compatibility suite** (`apps/bridge/src/released-bridges.compat.ts`) decides per release
  from the version the bridge states (`:430-433`): below `oldest`, one check that it is refused with
  the update answer; at or above, the full drive, with a second session's threads created first so
  its numbers differ from 1, 2, 3. The suite's branches for tools and fields older releases lack
  (`:87`, `304-497`) go, since every release at or above 9 has them. The gate keeps installing the
  nine releases below 9, each for its refusal check.

## The operator API

Version 2, served alone (ruling 6). `operatorApiVersion` becomes 2
(`apps/server/src/http/operator-api.ts:17-21`), so `GET /api/operator` lists only it and
`/api/operator/v1` answers `not_found`. ADR 0003's rule holds unchanged: the new shape is a new
version. Retiring version 1 in the same release, rather than serving it beside version 2 for a
while, is the maintainer's decision of ruling 6; ADR 0003 and review check A19 describe a new
version "beside the old": the check and the comment at `operator-api.ts:12-16` gain "or in place of
it, by a maintainer's decision", and ADR 0003, a historical record, gains a note that ADR 0010
supersedes it in part. The audit log's service name for the operator API
(`apps/server/src/identity.ts:33`, `operator-api.ts:70`) becomes `operator/v2`.

## The bridge

- Every tool that takes a thread takes `thread_id`, described as the thread's system-wide number
  (`#123` is `123`), and calls `/t/:id` (`apps/bridge/src/tools.ts:101`, `316-439`;
  `apps/bridge/src/file-tools.ts:104`, `168`, `191`). References take `thread_id`.
- Answers pass through, now with `id` and `thread_id`.

## Search

In the operator's search (`messageSearch`, `apps/server/src/store/thread-lists.ts:93-107`), each
`#123` or `#123.4` counts as one more word of the search, which takes one of two forms. With other
words, a thread matches when it is thread 123 and the other words match its title or its messages as
today, or when all the words, 123 included, match as today (`ftsQuery`, `:208-214`, already turns
`#123` into the term `123`). With no other words, a thread matches when it is thread 123 or its
title or messages mention 123; this form needs its own branch, since an empty text search is refused
(`:202-206`). So `#123` alone includes thread `#123` and the threads mentioning it (N7), and
`#123 release` keeps those that also hold "release". Agents' title search is unchanged. The operator
API's list filter and saved views share the part.

## The web UI

- **Routes** (`apps/web/src/routes.ts`): `/t/:id` and `/t/:id.:seq`. `threadHref(id, seq?)` replaces
  `threadHref(agent, session, thread)`. The old `/s/:agent/:session/threads/:n` route stays, calls
  the old-address lookup, and replaces the address with `/t/:id`; an unknown one shows the thread
  page's not-found state.
- **Forms** (N5): `ThreadTitle` shows `#{id}` (`apps/web/src/components.tsx:154-161`), the page
  title `#123 Title`, each message's head `#123.4` (`views/thread/Messages.tsx:1013`), the events
  lines ("Answered in #123.5", `Messages.tsx:434-447`, `772`, `1104-1105`), reference links
  (`Messages.tsx:189-207`), and the file list (`views/thread/files/FileList.tsx:278-279`).
- **Opening at a message** (N6, ruling 1): `ThreadView` takes an optional message, and `openingSpan`
  (`views/thread/ThreadView.tsx:117-125`) starts its page so the message is on it; the view scrolls
  to the message's element (`message-<seq>`) and marks it as the address's target. A message number
  past the thread's last opens the thread as usual.
- **Copying a message's address** (ruling 1): each message's options menu gains **Copy address**,
  which writes the absolute `/t/123.4` address to the clipboard and says it did, so every message
  has an options menu.
- **Keys**: list rows, selection, shortcuts, groups, and read-aloud key threads by `id` in place of
  `agent/session/number` (`views/list/selection.tsx:26-27`, `views/list/ThreadRow.tsx:173`, `226`,
  `views/ThreadList.tsx:289-290`, `351`, `views/list/shortcuts.ts:42`, `views/list/ListBar.tsx:57`,
  `304`, `views/list/Groups.tsx:297`, `listing.ts:33`, `Messages.tsx:870`).
- **Drafts** (E2): keys move from `[agent, session, number]` to the thread's id
  (`apps/web/src/device.ts:186-311`). Since answers no longer carry the number, one pass when the
  app starts moves every old `agention.draft.*` key, at most 50 (`device.ts:203`), through the
  old-address lookup, and forgets a draft only when the lookup answers `not_found`; any other
  failure, such as being signed out or offline, keeps the draft for the next start. The pass runs at
  every start, since a page left open across the upgrade keeps writing drafts under old keys until
  it is reloaded, until the cleanup release below.
- **Notifications**: the new service worker tags and opens by `thread_id`, reading old payloads too,
  and its text leads with `#123`. An old service worker lives on beside the new page until every
  window closes, since the app never calls `skipWaiting`: when it opens a window it uses the old
  route, which resolves; when a window is open it posts `open-thread` with
  `{agent, session, thread}` (`sessionOpenThreadMessage`, `packages/api/src/old-format.ts`), so the
  page's listener (`apps/web/src/push/open-thread.ts`) accepts that shape too and resolves it
  through the lookup.
- **The cleanup release** (ruling 8, agention#218), the first more than 30 days after this one,
  removes every reader of the old format: the old-address lookup and its store function, the old
  route and its resolution, the draft move and the page's wait for it, and the old notification and
  window-message shapes with the larger push record. The code keeps them in a few modules that are
  removed whole, with their own tests, and marks each remaining call site with agention#218, so the
  cleanup is mostly deleting files. After it, an old address shows the web UI's Not found page, and
  a draft a browser kept under an old key and never moved is gone.
- **Pages left open across the upgrade** fail safe: their old routes answer `not_found` and their
  old bulk shapes are refused, so they reach no thread, but they stay broken until reloaded. The
  release note says to reload open pages.

## Audit

`ThreadRef` keeps `id` and loses `number` (`apps/server/src/audit/actions.ts:48-53`). A thread's
resource name becomes `#123` and a message's `#123.4` (`:168-180`); uids are already `thread:<id>`
and `message:<id>/<seq>`. A request's recorded path is the routed path, now `/t/123/archive`. Past
events stay as recorded (N13). The operator API's service name becomes `operator/v2` (see "The
operator API").

## Agents' guidance

The usage skill (`apps/agent-plugin/skills/agention/SKILL.md`) says that thread numbers are
system-wide, that outside Agention a thread is "Agention thread #123" since a bare `#123` on GitHub
names an issue, and that after a plugin update the agent lists its threads again rather than trust
numbers it remembers (FRD N4's remaining risk). Its worked example's thread 4 becomes a larger
number. The generated plugins are regenerated.

## Security model additions

- N10 holds by the grant check on the thread's own session; an unused id and another session's
  answer the same `not_found`.
- `SECURITY.md` records that agents see the system-wide count of threads, as N10 accepts.
- Review check A3 gains: a route taking a thread id authorizes the thread's session before reading
  any of its content.

## Release

The feature's commit carries a `BREAKING CHANGE:` footer covering both APIs, so the changelog tells
operators to update the plugin on every agent host along with the server, to reload open pages, and
that operator API programs need the new version's names.

## Testing

Test setups create a second session's threads first by default (store, HTTP, bridge, and web), so a
thread's id differs from its per-session number and a test reading the wrong one fails. Suites whose
subject counts every session, thread, registration, or audit event opt out, each with a comment
saying why.

- **Store:** a thread cannot be deleted; references written by `thread_id` and read back with it,
  old stored references included; the cross-session reference refusal; digests equal for a write
  before and after the change, including a write with references retried through the new API with
  numbers that differ; the search part, alone and with other words.
- **HTTP:** every `/t/:id` route for another session's id and an unused id (one answer); the web
  mount's old thread routes answering `not_found`; the old-address lookup; bulk targets with
  `thread_id`; version 8 refused with the update answer; the push payload at its largest within the
  record; the operator API's served versions.
- **Bridge:** each tool by `thread_id`; the compatibility suite as above.
- **Web:** the forms, `/t/:id`, `/t/:id.:seq` opening at its message, the copy control, the old
  route's redirect, the draft move (including a draft an old open page edited after the upgrade),
  the service worker's old and new payloads, and the page accepting an old worker's `open-thread`.
- **Browser (e2e):** opening by both addresses, copying, searching `#123`, an old address.

## Decision record

ADR 0010, "Threads are numbered across the system": why the system-wide number, why it is the
existing id, the names (`id`, `thread_id`, `/t/:id`), and the hard cutover through the supported
versions of both APIs (agent API oldest 9; operator API version 2 alone). It records that version 1
is retired in the same release by the maintainer's decision, which ADR 0003's amended wording
allows.
