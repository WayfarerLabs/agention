# Thread numbers: High-Level Architecture

<!-- cspell:ignore cutover uids -->

- Requirements: [FRD](frd.md), accepted 2026-11-29 with its rulings; research:
  [prior art](prior-art-research.md); plan: [plan](plan.md)
- Paths are relative to the repository root; line numbers are at `main` 57e46703.

## Decisions at a glance

- **The number is `threads.id`.** It is already system-wide, given in creation order, and never
  changed (`apps/server/src/database/migrations.ts:136-147`); no column is added and nothing is
  renumbered (N1, N2). A trigger refusing deletes makes "never given again" hold by construction
  rather than by the comment at `migrations.ts:152`.
- **Names.** A thread object carries its number as `id`; a field pointing at a thread is
  `thread_id`; a thread's routes are `/t/:id`. The per-session `number` leaves both APIs and the web
  UI, and stays in the database only to resolve old web addresses (N8) and to store references as
  they are stored today (N11).
- **A hard cutover** (ruling 4). The agent API's version and its oldest served version both become
  9, so a released bridge is refused with the existing "update your plugin" answer and never sends a
  per-session number to the new routes (N4). The operator API changes on version 1 in place, marked
  breaking; the decision record amends ADR 0005 to let a change of shape land in place before 1.0,
  as ruling 4 directs.
- **One lookup** turns an old web address into a thread's number, for N8; it is the only place a
  per-session number is still read.
- **Storage keeps its forms.** References stay stored as per-session numbers in append-only JSON and
  are translated at the store's edges; the write digest keeps hashing the per-session target, so it
  is unchanged for every thread.

## Storage

- **No new column.** `threads.id` is an `INTEGER PRIMARY KEY`, assigned by SQLite as one more than
  the largest (`apps/server/src/store/threads.ts:612-618` never sets it), so ids are dense and in
  creation order today.
- **`threads_no_delete`**, a new trigger beside `messages_no_delete` (`migrations.ts:213`), refuses
  `DELETE FROM threads`. Without it, deleting the newest thread would let SQLite give its id again,
  since the key is not `AUTOINCREMENT`. Deleting threads, if it comes, removes the trigger and
  brings its own answer (FRD N1). The migration adds the trigger and its frozen hash.
- **References.** `messages.message_references` keeps `{label, thread: <per-session number>}`
  (`threads.ts:255`, `thread-reads.ts:645-647`). Reading joins each reference's number to
  `threads.id` within the message's session and answers `thread_id`; writing takes `thread_id`,
  checks that the thread is in the writer's session as `checkReferences` does today
  (`threads.ts:347-358`, same not-found answer), and stores its per-session number. One stored form
  for old and new references, and no rewrite of append-only rows.
- **Write digests.** `writeDigest` hashes `{session, thread: <per-session number>}`
  (`threads.ts:706-710`, `817-821`). The `/t/:id` routes resolve the id to the same target before
  the store runs, so the digest of a write is the same whichever route carried it, and a retried
  request id keeps its original answer (E2). References in a digest are hashed as stored.
- **List cursors** keep their ties on `session_id, number`
  (`apps/server/src/store/thread-lists.ts:272-306`), which are internal and already say nothing
  about other sessions.

## Routes

The thread operations every mount shares (`apps/server/src/http/thread-operations.ts`) move from
`/s/:agent/:session/threads/:thread` to `/t/:id`:

| Today                                                             | After                                                  |
| ----------------------------------------------------------------- | ------------------------------------------------------ |
| `GET /s/:agent/:session/threads/:thread`                          | `GET /t/:id`                                           |
| `POST …/threads/:thread/messages`, `/read`, `/unread`, `/archive` | `POST /t/:id/messages`, `/read`, `/unread`, `/archive` |
| `GET …/threads/:thread/files`, `…/messages/:seq/files/:name`      | `GET /t/:id/files`, `/t/:id/messages/:seq/files/:name` |
| `GET /s/:agent/:session/threads/:thread/neighbors` (operator)     | `GET /t/:id/neighbors`                                 |

Session-level routes keep their paths: creating a thread, listing and waiting on a session's
threads, and uploads, under `/s/:agent/:session`.

**Resolving an id.** A `threadIdParams` schema replaces `threadParams`
(`packages/api/src/routes.ts:15`). Each handler first resolves the id to the thread's
`{agent, session, thread}` target, then calls the store operation it calls today, inside the same
transaction. `authorizeSession` then grants or refuses the session as it does now
(`apps/server/src/identity.ts:172-187`): an unknown id and another session's id both fail as
`not_found`, before anything of the thread is read (N10). The store's operations keep taking a
target, so their checks, digests, and audit events stay where they are.

**The old-address lookup.** `GET /s/:agent/:session/threads/:number/id`, on the web and operator
mounts, answers `{id}` for a thread the caller may read, and `not_found` otherwise. The web UI's old
routes call it once and replace the address (N8).

**Bulk and action targets** (`packages/api/src/thread-lists.ts:559-670`): `{agent, session, thread}`
becomes `{thread_id}`, in requests and results alike, and `/threads/actions/matching` answers
`thread_id`. The API's schemas drop fields they do not know, so an old program's
`{agent, session, thread}` target is refused for its missing `thread_id`, never read as an id.

## Answers

- `threadSummary.number` becomes `id` (`packages/api/src/threads.ts:582`), and `writeResult` becomes
  `{id, seq}` (`:617-619`), on every mount.
- A reference answers `thread_id` in place of `thread` (`packages/api/src/references.ts:46-53`). An
  old program sending `thread` in a reference has it dropped as an unknown field, leaving a
  label-only reference: it points nowhere rather than at a wrong thread.
- The push payload (`packages/api/src/notifications.ts:96-108`) gains `thread_id` and keeps `agent`,
  `session`, and `thread`, the per-session number, so a device whose service worker predates the
  change still shows and opens the thread (N8). The old fields go when the per-session number leaves
  the database.
- `docs/api/openapi.json` is regenerated; its `info.version` names agent API 9.

## The agent API

- **Version 9, oldest 9** (`packages/api/src/agent-api.ts:12`). `requireServedAgentApiVersion`
  (`apps/server/src/http/agent-api-version.ts:37-62`) already refuses an older version with a
  message to update the plugin, so a released bridge fails on its first call and never reaches a
  thread.
- **The `added[]` table empties.** Every entry gates a field added at version 8 or earlier
  (`agent-api-version.ts:76-115`), so with oldest 9 none applies; the table and
  `answerAsStatedVersion` stay as the mechanism for the next addition.
- **The compatibility suite** (`apps/bridge/src/released-bridges.compat.ts`) has no released bridge
  at version 9 or later until this ships, so the gate checks that each released bridge is refused
  with the update answer. Once a version-9 bridge is released, the suite drives it as it drives
  every release, with a second session's threads created first so that its numbers are not 1, 2, 3.

## The bridge

- Every tool that takes a thread takes `thread_id`, described as the thread's system-wide number
  (`#123` is `123`), and calls `/t/:id` (`apps/bridge/src/tools.ts:101`, `316-439`;
  `apps/bridge/src/file-tools.ts:104`, `168`, `191`). References take `thread_id`.
- Answers pass through as today, now with `id` and `thread_id`.
- The descriptions that say "this session's threads" keep saying so; the number they name is
  system-wide.

## Search

The operator's search (`messageSearch`, `apps/server/src/store/thread-lists.ts:93-107`) adds the
threads whose id a search names: each `#123` or `#123.4` in the search, matched as a whole word,
adds `th.id = 123` beside the title and message matches (N7). The FTS tokenizer already splits
`#123` into `123`, so the threads whose messages mention it match as they do today. Agents' title
search (`titleSearch`) is unchanged. The operator API's list filter and saved views share the same
part, so they gain it with no change of their own.

## The web UI

- **Routes** (`apps/web/src/routes.ts`): `/t/:id` and `/t/:id.:seq`. `threadHref(id, seq?)` replaces
  `threadHref(agent, session, thread)`. The old `/s/:agent/:session/threads/:n` route stays, calls
  the old-address lookup, and replaces the address with `/t/:id`; an unknown one shows the thread
  page's not-found state.
- **Forms** (N5): `ThreadTitle` shows `#{id}` (`apps/web/src/components.tsx:154-161`), the page
  title `#123 Title`, each message's head `#123.4` (`views/thread/Messages.tsx:1013`), the events
  lines ("Answered in #123.5", `Messages.tsx:434-447`, `772`, `1104-1105`), reference links
  (`Messages.tsx:189-207`), and the file list (`views/thread/files/FileList.tsx:278-279`).
- **Opening at a message** (N6, ruling 1): `ThreadView` takes an optional message. `openingSpan`
  (`views/thread/ThreadView.tsx:117-125`) then starts its page so the message is on it, the view
  scrolls to the message's existing element (`message-<seq>`), and marks it until the operator
  scrolls. A message beyond the thread's last answers like an unknown thread.
- **Copying a message's address** (ruling 1): each message's head gains a copy control that writes
  the absolute `/t/123.4` address to the clipboard and says it did.
- **Keys**: list rows, selection, shortcuts, groups, and read-aloud key threads by `id` in place of
  `agent/session/number` (`views/list/selection.tsx:26-27` and the uses the inventory lists). Drafts
  move from `[agent, session, number]` to the thread's id (`device.ts:186-311`): reading a thread's
  draft takes the new key, else moves the old one, so an unsent draft survives (E2).
- **Notifications**: the service worker tags and opens by `thread_id`
  (`apps/web/src/service-worker/*`), and its text leads with `#123`. A notification shown before the
  change carries the old fields, which open the old route and resolve (N8).

## Audit

`ThreadRef` keeps `id` and loses `number` (`apps/server/src/audit/actions.ts:48-53`). A thread's
resource name becomes `#123` and a message's `#123.4` (`:168-180`); uids are already `thread:<id>`
and `message:<id>/<seq>`, so they do not change. A request's recorded path is the routed path, now
`/t/123/archive`. Past events stay as recorded (N13).

## Agents' guidance

The usage skill (`apps/agent-plugin/skills/agention/SKILL.md`) says that thread numbers are
system-wide, that outside Agention a thread is "Agention thread #123" since a bare `#123` on GitHub
names an issue, and that after a plugin update the agent lists its threads again rather than trust
numbers it remembers (FRD N4's remaining risk). Its worked example's thread 4 becomes a larger
number. The generated plugins are regenerated.

## Security model additions

- N10 holds by the existing grant check after resolving the id; the same `not_found` answers an
  unused id and another session's.
- `SECURITY.md` records that agents see the system-wide count of threads, as N10 accepts.
- Review check A3 gains: a route taking a thread id resolves it and authorizes its session before
  reading anything of it.

## Testing

- **Store:** numbering, the delete trigger, references written by `thread_id` and read back with it
  (old stored references included), the cross-session reference refusal, digests equal across
  routes, the search part.
- **HTTP:** every `/t/:id` route for another session's id and an unused id (one answer), the
  old-address lookup, bulk targets with `thread_id` and the old shape refused, version 8 refused
  with the update answer, the push payload's fields.
- **Bridge:** each tool by `thread_id`; the compatibility suite as above.
- **Web:** the forms, `/t/:id`, `/t/:id.:seq` opening at its message, the copy control, the old
  route's redirect, drafts surviving the key move, the service worker's old and new payloads.
- **Browser (e2e):** opening by both addresses, copying, searching `#123`, an old address.

## Decision record

ADR 0010, "Threads are numbered across the system": why the system-wide number, why it is the
existing id, the names (`id`, `thread_id`, `/t/:id`), the hard cutover with the agent API's oldest
version at 9, and the amendment of ADR 0005 letting a change of shape land in place on the operator
API before 1.0 by a maintainer's decision, marked breaking.
