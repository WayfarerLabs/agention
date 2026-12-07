# Drafts and live threads: High-Level Architecture

- Requirements: [FRD](frd.md), accepted 2026-11-30 with its rulings; research:
  [prior art](prior-art-research.md); plan: [plan](plan.md)
- Paths are relative to the repository root; line numbers are at `feat/thread-numbers` 4beabc65,
  which this effort builds on, since drafts key on a thread's system-wide number.

## Decisions at a glance

- **One draft record per thread, and one per session for a new thread,** kept by the server in a new
  table, owned by the operator's actor. Its contents are a JSON document the web UI writes and reads
  whole, validated against a schema of its parts and a size bound. The server reads only whether a
  draft is empty, since saving an empty draft ends it; a send validates the uploads it carries, as
  today.
- **General operations kept to a passkey.** The drafts are general operations under scopes of their
  own, `drafts:read` and `drafts:write`, which no key may hold, and the authorization policy keeps
  them to a passkey's sign-in, so only the web UI reaches them. A key gains only the has-draft
  filter and its counts (D3, D6). Agent responses gain nothing.
- **Revisions, never repeated.** Every draft key carries a revision that only ever rises, across
  discards and sends. A save states the revision it builds on, and the server refuses one that is
  not current, so two pages never overwrite each other silently (D5). The same comparison carries an
  offline copy (D4) and a browser draft moved to the server (D9).
- **The thread at a point.** Holding (H1) is a pure function over the messages the page already
  loads: given them and a point, it renders the messages as they stood at that point. The page shows
  that view while a draft exists, and the held count is the messages after the point.
- **Reading is a client-side observation.** Each message's end is watched on screen, and the page
  records the operator's own input. The read mark advances by the rule in R1 and ruling 3. The
  server's read operation does not change; what calls it does.
- **The read mark's new meaning ships inside the general API's version 10** (R5, ruling 6), which
  agents' bridges call and which is not yet released, so its version does not move.

## Storage

- **Migration 17 adds `drafts`:**
  - `actor_id`, and exactly one of `thread_id` (a reply's draft) and `session_id` (a new thread's),
    enforced by a check, each unique per actor by its own index; plain foreign keys, as the rest of
    the schema has, since threads, sessions, and actors are never deleted.
  - `content`, the JSON document, null once the draft is discarded or sent.
  - `revision`, an integer the server raises on every save, discard, and send. The row stays when a
    draft ends, with its content null, so a revision is never given twice for one key and a page
    holding an old revision can never match a new draft.
  - `updated_at`.
- Migrations are an append-only array whose count is `PRAGMA user_version`
  (`apps/server/src/database/migrations.ts:7-15`, `database.ts:128-161`), now at 16 (`:916-936`).
- **Backups** copy the whole database file (`apps/server/src/database/backup.ts`), so drafts are in
  them with no change (D3). `SECURITY.md` and `docs/architecture.md` "Database" say so.
- **Drafts last until sent or discarded** (D8, ruling 2): nothing sweeps them. A draft's uploads
  keep their own lifetime (D7).

## The draft document

One schema in `packages/api` defines a draft's parts, so the web UI writes what the server accepts
and reads back what it wrote:

- **Thread draft (D1):** the reply's text and details and whether details are open; the settles
  toggle; the staged answers, each with its picks, "Other" words, notes, or decline, and the ask it
  answers by message and number; a staged change of answers or edit of a message; the files, each as
  its upload reference, name, size, and expiry; and the point it was written against (`basis`). P2
  adds the words H3 keeps for asks and messages that changed (below), with a default, so a draft P1
  saved still reads.
- **New-thread draft (D2):** title, text, details, and files.
- **Bound:** a draft is refused past a size the LLD sets from the composer's own limits, within the
  request body limit (`apps/server/src/http/app.ts:34`).

The composer state this replaces is spread over `ThreadView` (text, details, settles, staged, files;
`apps/web/src/views/thread/ThreadView.tsx:423-443`), the ask cards' staged answers
(`apps/web/src/views/thread/writer.ts:32-70`), and `Composer` (basis and the stale notice;
`Composer.tsx:303-318`). Today only the text, details, and basis are kept, in `localStorage`
(`apps/web/src/device.ts:181-207`). The new-thread sheet keeps nothing
(`apps/web/src/views/sessions/NewThreadSheet.tsx:80-83`). One `useDraft` hook replaces those pieces
of state with the draft document, so what the page shows and what the server keeps are the same
value.

## Operations (the browser session's only)

The drafts are general operations (`apps/server/src/http/draft-operations.ts`) under `drafts:read`
and `drafts:write`, scopes no key may hold, that the authorization policy keeps to a passkey's
sign-in, as managing keys and Settings are, so only the web UI reaches them; an API key or an agent
is refused as `not_found`. Every write is a POST, as everywhere in the server (`Declaration.method`
is GET or POST; `apps/server/src/http/operations.ts:64`), with the action in the path where needed:

- `GET /drafts` answers the keys of the operator's live drafts: thread ids and session names. The
  thread list and the Sessions list mark rows from it (D2, D6), replacing the per-row `localStorage`
  read (`apps/web/src/views/list/ThreadRow.tsx:234`), and no general API answer gains a field.
- `GET /t/:id/draft` and `GET /s/:agent/:session/draft` answer the draft and its revision, or none
  with the revision it ended at.
- `POST /t/:id/draft` saves a whole draft, stating the revision it builds on (0 for a key that never
  had one). A revision that is not current is refused with the existing `conflict` code (409;
  `packages/api/src/errors.ts:28`), and the page reads the current draft with the GET.
- `POST /t/:id/draft/discard` ends a draft at a stated revision, with the same refusal.
- The same pair under `/s/:agent/:session/` for a new thread's draft.
- Each route authorizes the thread or session for the operator as every thread operation does
  (`authorizeThread`, in this branch's store). They record nothing in the audit log: D4 is the
  maintainer's decision that A20 asks for. Each write gets a driver in the coverage test's
  declarations, recording no events (`apps/server/src/audit/coverage.test.ts`).

## Sending ends the draft

- In the same transaction as the write, the server ends the draft the page sent from, if it is still
  at the revision the page states, so a send never leaves its words behind as a draft when the page
  is killed right after it (as on a phone switching apps). A newer revision from another device
  survives, and that page learns of the send at its next check (D4, D5).
- The web mount serves the general API's declarations under their names, so the policy's general
  rules admit them, but builds its own send and start-thread with inputs that add the draft
  revision: `threadOperationsWith(send)` and `generalOperationsFor({send, start})`
  (`apps/server/src/http/thread-operations.ts`, `general-operations.ts`), assembled in
  `web-operations.ts`. The general API's own inputs, and its OpenAPI document, stay as they are, so
  a program's send never touches a draft. A test pins that an API key's send leaves the operator's
  draft in place.
- The web mount's send and start-thread answers add where the draft stands (its revision, and
  whether it is still live), so the page never guesses a revision another device may have taken.
- Before sending, the page flushes or cancels its pending save, so the revision it states is the one
  the server holds.

## Saving (D4) and two pages (D5)

- `useDraft` saves about a second after the last change. When the page is hidden, it writes the
  pending copy to the device synchronously, then saves as usual and adopts the answer, so its
  revision stays current. When the page goes (`pagehide`), it writes the copy, then tries a
  `keepalive` save, whose answer nobody reads, so a draft the browser will not send that way is
  still kept on the device. While a send is on its way, the page writes copies but sends no save.
  The page shows Saving, Saved, or Not saved yet.
- **A copy on the device.** A save not yet confirmed is kept with the revision it builds on, one
  copy for each page at `agention.draft-pending.<key>@<page>`, a lock each open page holds telling
  its copy from that of a page gone. The app retries every pending copy when it starts and when the
  browser comes back online, not only when that thread opens, so other devices and the filter see it
  (D3, D6). Sign-out clears these keys with today's drafts (`device.ts:434-439`) and keeps the
  existing sign-out mark, so a page opened before signing out keeps nothing (`:196-198`).
- **One conflict state.** Whether the page learns of a newer draft from its refresh, from a refused
  save, from a pending copy, or from a moved browser draft, it is one comparison: a copy here built
  on revision R, and the server at S. `useDraft` models it as one state: the page says the draft
  changed elsewhere and offers to load it, keeping its own words until the operator chooses. When
  the two are identical, it simply takes the server's revision. Only a key that never had a draft
  takes a copy without asking. A copy meeting a draft that has since ended, a moved browser draft on
  revision 0 included, gets the same offer, since the ended revision proves the copy stale, so words
  already sent or discarded never come back silently.
- **Refresh.** `useDraft` reads the draft every ten seconds while visible and on focus, as
  `useResource` refreshes (`apps/web/src/data.ts:10-12, 101-118`), so a desktop tab offers the draft
  written on the phone before the operator types over it. It polls on its own rather than through
  `useResource`, since it must not meet a read while one of its saves, or a send, is on its way:
  that answer says where the draft stands instead.
- **Discard** ends the draft at the page's revision, asking first on a thread's page, and at once
  for a new thread's draft (ruling 10). Emptying every part also ends it, since an empty draft is no
  draft.

## Files (D7)

- Uploads stay as they are: per actor and session, a day's lifetime, and today's per-actor caps of
  20 waiting files and 1 GiB (`packages/api/src/files.ts:13-26`,
  `apps/server/src/store/files.ts:63-84`). A draft records its uploads; the server keeps nothing
  more.
- **Leaving keeps a draft's files.** Today leaving the writer removes every finished upload no
  in-flight send carries (`apps/web/src/attach/attach.ts:387-405`). That now applies only to uploads
  no draft holds. Discarding a draft removes its uploads, as leaving did before.
- **An expired file** shows as expired in the draft, from the expiry it recorded, and the operator
  attaches it again. A send naming it is refused as today
  (`apps/server/src/store/attachments.ts:70-91`), and the page marks it expired
  (`attach.ts:143-150`).
- Uploading and removing a file stay audited, since they are writes others can see in the files
  list; saving the draft that names them is not.
- The caps are shared across every draft, which a day's lifetime keeps small.

## Finding drafts (D6)

- **Filter.** `draft: only | hide` joins the thread filters in `packages/api/src/thread-lists.ts`
  (beside `settled` and `unread`, `:70-81`), with counts `draft {any, only, hide}` (`:380-388`). In
  the store it is one predicate over the operator's live drafts in `listParts`
  (`apps/server/src/store/thread-lists.ts:116-170`).
- **Archived threads.** `draft: only` includes archived threads itself, so the filter finds every
  draft (D6) for the web UI and a general API program alike, and its count matches the list it
  gives. One filter overriding another has precedent: the status choices turn the ask filters off
  (`thread-lists.ts:918-922`). While it is on, showing archived threads changes nothing, so the web
  UI shows that toggle as on and inactive, and the `any` count is no longer `only` plus `hide`.
- **Flows with no other change:** the list's address (`apps/web/src/router.tsx:15-58`), saved views
  (an added optional field needs no migration; `apps/server/src/store/saved-views.ts:36-42`), and
  notifying views (`thread-lists.ts:627-641`), which may use it. Agents' sessions lists share the
  store's list parts (`thread-lists.ts:176`), but their query has no draft field and their actor
  holds no drafts, so the filter never reaches them.

## Moving browser drafts (D9)

- A record under `agention.draft.<id>`, after the existing pass that moves drafts to id keys
  (`moveDrafts`, `apps/web/src/device.ts:378-429`), is treated as a copy on the device built on
  revision 0. The app's retry of pending copies saves it; a server that already has a draft for the
  thread meets it in the one conflict state, where an identical copy simply merges. No pass of its
  own is needed.
- The old key readers end after 30 days, as the operator ruled for every old format (ruling 8 of the
  thread numbers SDD). `moveDrafts` and the per-session key shape go in agention#218's cleanup, with
  the old-address lookup they rely on. The reader of `agention.draft.<id>` records goes in the first
  release more than 30 days after the one that ships P1, with the same accepted cost: a draft a
  browser kept there and never moved, because that browser did not open the web UI in that time, is
  gone. Each reader sits in a module removed whole on its own date: the move with the other
  old-format readers (`apps/web/src/old-format/`), and the id-key reader in
  `apps/web/src/drafts/legacy.ts`, its call sites marked for its removal.

## Threads that hold still (H1 to H4)

- **The thread at a point.** `threadAt(messages, point)` applies, to the messages at or before the
  point, the two rules every thread read comes from (`live_messages` and `open_asks`,
  `apps/server/src/database/migrations.ts:299-320`):
  - a message is live at the point when no message at or before the point replaces it;
  - an ask is open at the point when its message is live then and no message live then answers or
    withdraws it, read from those messages' own `answers` and `withdrawals`.

  The loaded span runs unbroken from its start, and while a draft exists the page keeps it through
  the latest message (the existing `extend`, since a span opened at a message or at the first unread
  can end before it; `ThreadView.tsx:115-130`). An answer always follows its ask, so every ask the
  page shows has its answers in the span. It is pure, so it holds across reloads and devices: the
  point is in the draft.

- **What it owns.** The messages and their cards, and the jumps between them
  (`ThreadView.tsx:234-276`), which stop at the point. The thread's head keeps the server's current
  roll-ups (open asks, status, files, links), which are computed over the whole thread
  (`packages/api/src/threads.ts:579-648`) and would otherwise be rebuilt in the browser; a count
  there can change while messages are held, but nothing in the conversation moves.
- **Loading is unchanged.** The page loads the thread as today, polling every ten seconds
  (`ThreadView.tsx:146-219`). While a draft exists, it renders `threadAt(messages, draft.basis)` and
  offers "N new messages", N being the messages after the point. With no draft, the point follows
  the latest message, as today. When a draft ends, the point stays in the page until the operator
  shows what arrived (H1); a reload then shows everything, since no draft holds a point.
- **What showing would clear (H2).** Showing moves the point to the newest message. First, the
  existing stale-change logic (`staleChange`, `writer.ts:304-370`) works out everything the move
  would change in the draft, across all three of its branches: a staged edit whose message was
  replaced (`:310-314`), a change of answers whose message was replaced or whose asks went
  (`:316-342`), and new answers whose ask was revised, withdrawn, or answered (`:344-369`). When it
  would clear or move anything of the operator's, the page says what, and the operator shows or
  keeps writing.
- **Words for a changed ask or message (H3).** Where `staleChange` today drops staged work, it now
  clears only picks and declines, and moves the words (notes, "Other" words, and an edit's text) to
  the draft's kept words, each recording what it was written for. The composer lists them, each
  offering to move it to an open ask, or into the reply, or to remove it, and Send waits while any
  remain.
- **Sending with messages held (H4).** The send states the draft's point as `seen_through`, as the
  page does today (`Composer.tsx:410-417`), so the server refuses it as stale
  (`apps/server/src/store/threads.ts:791-801`). The page keeps the draft and offers what arrived,
  with H2's notice, in place of today's inline missed messages and their "Mark these read and send
  again" (`Composer.tsx:585-607`). The count is the held messages, so it shows the true number, not
  the refusal's page of 50.
- **Archiving while messages are held** archives through the point, as the page shows it, so held
  messages are neither read nor archived (R3); Archive all on the thread page
  (`apps/web/src/views/thread/leaving.ts:126, 201-223`) does the same.

## Reading (R1 to R5)

- **What the page observes.** A zero-height marker at the end of each message, outside any folded
  part (a replaced message is a folded line; `Messages.tsx:1141-1171`), watched by one
  `IntersectionObserver` whose bottom margin leaves out the thread's bar while it floats over the
  messages (`--thread-bar-height`); the bar's height changes, and it rests while a text field has
  focus, so the observer is rebuilt when either does. The page records the operator's own input:
  `wheel`, `touchstart`, `touchmove`, `keydown`, and `pointerdown`, while it is visible and has
  focus. A `scroll` event does not count, since the page scrolls itself on a jump, a focus move, or
  new content.
- **The rule (ruling 3).** A message is seen once its end has been on screen for a second while the
  page was visible and focused, and the operator gave input while it was on screen. Input counts for
  a message whose end comes on screen within half a second after it, since a wheel or key moves the
  page only after its event, and so a press that brings a message on screen (Jump to unread, `n`, a
  file's link) reads it as the scroll it causes would; a message added to the page after the input,
  as on opening or as new messages show, never counts by it (ruling 5). The read mark advances
  through the end of the unbroken run of seen messages after the current mark. Several short
  messages share the screen, so a steady reader reads them all; a jump or a fling past messages
  reads none of them. Folded archived messages and held messages are never on screen, so they are
  never read (R3).
- **Where it runs.** `useReading` (`apps/web/src/data.ts:283-345`) keeps its sending and retrying
  but takes the seen mark instead of the last loaded message (`ThreadView.tsx:298-317`). The session
  log, which also uses it (`views/sessions/SessionDetail.tsx:144`), is not a thread and keeps
  today's rule.
- **Acting reads (R2)** as today: a send raises the writer's mark through its message
  (`threads.ts:351`), and a send lands only when nothing is held. Archiving takes the point, above,
  and reads through the message it archives through in the same step, as the list's Read and archive
  does.
- **Mark read on the thread (R4).** The thread page gains Mark read, which reads through the newest
  message the page shows (the point, while messages are held). Marking from the list and by
  archiving stay as they are (`apps/web/src/views/list/ListBar.tsx:338-342`).
- **Notifications.** A thread notifies again only after the operator reads past its notified message
  (`apps/server/src/store/notifications.ts:382-428`), so a stricter rule delays the next
  notification of an unread thread, as the FRD accepts. Nothing changes in the server.
- **The APIs (R5, ruling 6).** The operator's read mark is the audience's `read_through` among a
  thread's participants on the general API (`packages/api/src/threads.ts`, `participant`), which the
  operator's programs read, and agents too, through the bridge, which calls the general API since
  the actor API's cutover. Its meaning changes from loaded to seen, which ships inside the general
  API's version 10: no release has served that version, so it does not move (the actor API's rulings
  11 and 12). A program still sets the mark explicitly; only when the web UI moves it changes. The
  field's description, the usage skill, and the bridge's `thread_get`, `thread_read`, and
  `message_wait` descriptions (`apps/bridge/src/tools.ts`) say what the mark means, and the plugins
  and the OpenAPI document are regenerated.

## Collateral

`docs/web-ui.md` (drafts, holding, reading, Mark read), `docs/architecture.md` (drafts table, web
routes), `docs/operator-guide.md`, `docs/operator-api.md` and the regenerated
`docs/api/openapi.json` (filter and counts), `SECURITY.md` (drafts on the server and in backups,
replacing "Drafts stay in the browser's storage"; the audit entries), `docs/live-testing.md` (hunts
for cross-device drafts, holding, and the read rule), the review checklist's draft checks, the list
and phone-thread screenshots, the agents' usage skill with the plugins regenerated, and a decision
record saying why drafts live on the server.

## Risks

- **A draft read every ten seconds** per open thread page. It is small and stops when the page is
  hidden.
- **Input listeners on a phone** must not fight scrolling: they are passive and only record a time.
- **Files held across drafts** count against the per-actor caps; the day's lifetime bounds it.
- **A draft larger than the bound** is refused, with the page saying so and the copy kept on the
  device.
