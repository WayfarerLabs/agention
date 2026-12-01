# Drafts on the server: LLD

- Status: Reviewed by the lead, the first box of P1.
- Date: 2026-11-29
- Requirements: [FRD](frd.md) D1 to D9, E1, E2, and its rulings; architecture: [HLA](hla.md); plan:
  [plan](plan.md)
- Line numbers are at `feat/drafts-server` bd48e20e.

This settles what the HLA leaves open for building P1. Code and permanent docs written from it state
behavior in their own words, without requirement numbers or pointers here. Tests read
`migrations.length` and the bounds this design exports rather than hard-coding them. Threads that
hold still and the read rule (H1 to H4, R1 to R5) are P2's; P1 keeps today's stale write and today's
reading, and only reserves the draft's part for H3.

## The draft document

All in a new `packages/api/src/drafts.ts`, exported from `index.ts`, which the store and the web UI
share. Field names are the API's, in snake case. The web UI's composer types become these types
(below), so what the page holds and what the server keeps are one value.

### Text in a draft

A draft holds whatever the composer holds, and the composer never cuts what is typed or pasted
(`apps/web/src/views/thread/writer.ts:151-156`), so a draft's text is not held to a message's
bounds:

```ts
// Text a draft holds: valid Unicode without NUL, of any length the draft's own bound allows.
const draftText = multilineText({ min: 0, max: maxDraftBytes });
```

A code point is at least one byte, so this bound never binds before the document's (below); it is
there so every text field passes the same Unicode checks as message text
(`packages/api/src/text.ts:30-49`).

### A thread's draft (D1)

```ts
threadDraft = z.object({
  text: draftText, //                      the message box
  detail: draftText, //                    the Details box
  details_open: z.boolean(), //            whether Details shows
  settles: z.boolean(), //                 Settle the thread
  basis: sequence, //                      the point the draft was written against
  staged: staged.optional(), //            answers on asks' cards, a change of answers, or an edit
  files: z.array(draftFile).max(maxAttachments),
});
```

- `staged` mirrors the composer's types (`writer.ts:32-75`) exactly, as a discriminated union on
  `kind`:
  - `answers`: `answers`, 1 to `maxAnswers` (`packages/api/src/threads.ts:211`) staged answers, each
    `{ask, seq, labels, answer: {picks, other, words, declined}}` (the ask's number, the message
    carrying it, its suggested answers' labels, and the card's state: picks 0 to 9, at most 10,
    "Other", the Notes words, which are the notes or the "Other" words, and the decline); optional
    `replaces`, `kept` and `dropped` for a change of answers.
  - `edit`: `replaces` and `kept`.
  - `kept` is the parts the composer has no box for, carried again by a replacement: the
    `references` of the message it replaces, by the schema a message reads with
    (`threads.ts:495-513`), bounded as a message's are at 20. Its pull requests and branches load
    into the draft's own lists, which the composer edits (the links LLD, "P3: the operator writes
    them").
- `draftFile` is a discriminated union on `kind`:
  - `uploaded`: `{upload, name, size, type, expires_at}`, a file the operator added whose upload
    finished, as the upload answered it (`packages/api/src/files.ts:323-330`).
  - `kept`: `{name, size}`, a file of the message a staged replacement replaces, by its name there.

  Files still waiting, uploading, failed, or refused are the page's alone (they hold a `File`) and
  join the draft once their upload finishes (below, "Files").

- The words H3 keeps for asks and messages that changed are no part of P1's draft: P2 adds them with
  a default, so a draft P1 saved still reads, and counts them in emptiness then. The rule for every
  later change to the document holds as "Read" below says: a stored draft always reads, and a change
  that would refuse one ships with a migration rewriting the stored drafts.

### A new thread's draft (D2)

```ts
newThreadDraft = z.object({
  title: draftText,
  text: draftText,
  detail: draftText,
  files: z.array(uploadedDraftFile).max(maxAttachments), // uploads only: nothing is replaced
});
```

### Empty, and the same

- `isEmptyThreadDraft`: the text and detail blank (only white space), nothing staged, no files, not
  and not settling. `details_open` and `basis` say how the draft shows, not what it holds. This is
  the composer's own test for showing **Discard draft** (`Composer.tsx:306, 741`), now one shared
  predicate.
- `isEmptyNewThreadDraft`: the title, text, and detail blank, and no files.
- `sameThreadDraft` and `sameNewThreadDraft` compare two documents as parsed by the schema, leaving
  out `details_open` and `basis`, so two copies holding the same words merge whatever point they
  were written against.

The store treats an empty document as no draft (below), so no live draft is ever empty. A row with
no content is a draft that ended, or a key an end moved on before any draft was written, as a
discard or an empty save does to fence a page's earlier saves (below): it is never listed, and reads
as no draft at its revision. That is the one place the server reads a draft's parts; the HLA's "the
server interprets nothing inside it" otherwise holds.

### The bound

`maxDraftBytes` is 1 MiB (1,048,576 bytes) of the document as the store serializes it,
`Buffer.byteLength(JSON.stringify(document))`.

- Each field counts in the characters that take the most bytes there. Text that may span lines
  accepts control characters, which JSON writes as six-byte escapes (`\u0001`); a single line and a
  URL refuse them, so a four-byte character, the most UTF-8 takes, is their widest. A URL is not
  bound to ASCII: `isLinkableUrl` takes raw non-ASCII, up to 2,048 code points.
- The largest reply the composer can send holds 61,000 code points of words: text 1,000, detail
  20,000 (`threads.ts:71-72`), and ten answers' words at 4,000 each (`threads.ts:166, 211`), 366,000
  bytes as escapes. Ten answers' labels add at most 40,000; a staged replacement's twenty kept
  references and the draft's twenty of each link, with their URLs at their bound
  (`packages/api/src/references.ts:5, 64-65`; `packages/api/src/code-links.ts:99`), about 545,000;
  ten files about 10,000. The worst sendable draft is about 960,000 bytes, which a test builds and
  measures (`packages/api/src/drafts.test.ts`), so 1 MiB keeps every sendable draft, with room for
  text pasted over a box's bound while the operator trims it.
- It is half the request body limit (`apps/server/src/http/app.ts:30-34`), so a save's body, the
  document, its revision, and the sends it spends, always fits, and the database's own check (below)
  holds the same number.
- A draft over it is refused as `invalid_input` on `draft`, and the page keeps the copy on the
  device and says it is too large to save (below).

A refresh never sends an unchanged draft again (`known`, below), so the bound costs the poll
nothing.

### Standing, reads, and inputs

```ts
// Where a draft stands: its revision, and whether a live draft is held at it.
draftStanding = z.object({ revision: sequence, live: z.boolean() });
// While a draft stays ended by a write that sent it, that write's request id.
const draftRead = draftStanding.extend({ ended_by: requestId.optional() });
threadDraftRead = draftRead.extend({ draft: threadDraft.optional() });
newThreadDraftRead = draftRead.extend({ draft: newThreadDraft.optional() });
draftReadQuery = z.object({ known: queryNumber(sequence).optional() });
// The request ids of sends of these words that did not land, as far as the page knows.
const pendingSends = z.array(requestId).max(maxPendingSends).optional();
threadDraftSave = z.object({ revision: sequence, draft: threadDraft, pending_sends: pendingSends });
newThreadDraftSave = z.object({
  revision: sequence,
  draft: newThreadDraft,
  pending_sends: pendingSends,
});
draftDiscard = z.object({ revision: sequence });
draftKeys = z.object({
  threads: z.array(threadId).max(maxListed),
  sessions: z.array(sessionParams).max(maxListed),
  truncated: z.boolean(),
});
```

A read leaves `draft` out when none is live, and when `known` equals the current revision, so a
refresh carries only the standing until something changed. While a draft stays ended by a write that
sent it, the read carries that write's request id as `ended_by`. A save names, as `pending_sends`,
the sends of its words that did not land as far as the page knows (16 at most), which it spends:
once it lands, none of them lands stating an older revision (below). A key that never had a draft
stands at revision 0, not live.

### The web UI's writes

```ts
const draftRevision = sequence.describe("The revision of the draft this was written from.");
webMessageSendInput = messageFields
  .extend({ draft_revision: draftRevision.optional() })
  .superRefine(needsText)
  .superRefine(needsAPart);
webThreadStartInput = threadStartInput.extend({ draft_revision: draftRevision.optional() });
webWriteResult = writeResult.extend({ draft: draftStanding });
```

From `messageFields`, `needsText`, `needsAPart`, `threadStartInput`, and `writeResult`
(`threads.ts:279-300, 322-328, 336-356, 393-405, 622`). The answer's `draft` is the gap the HLA
leaves: the page must learn the revision a send left its draft at, since guessing one past its own
could match a save another device made meanwhile and overwrite it silently, the very thing revisions
prevent. The draft a write ends keeps the write's own `request_id` (`ended_by`), which the writer
reuses only to send the same content again and a replay never ends a draft with, so `ended_by`
naming a write means that write ended the draft, and a copy kept as the send went is judged by its
own write and no other (below). The general API's inputs and answers stay as they are, and its
document with them.

## Migration 17

Migrations are an append-only array whose length is `PRAGMA user_version`
(`apps/server/src/database/migrations.ts:7-15`; `database.ts:128-161`); it holds 16, the last
recording the API version each session's bridge last stated. The new one, the seventeenth, with its
hash in `migrations.test.ts`:

```sql
-- The operator's drafts: what they write in the web UI and have not sent, one
-- for each thread (thread_id) and one for a new thread in each session
-- (session_id), exactly one of the two. content is the draft as the web UI
-- wrote it, a JSON object, or null once it ended, sent, discarded, or emptied;
-- ended_by is the request id of the write that sent and ended it, while it
-- stays ended; the row stays, so its key's revision only ever rises and a
-- revision is never given twice. Nothing sweeps a draft: it lasts until it
-- ends.
CREATE TABLE drafts (
  id INTEGER PRIMARY KEY,
  actor_id INTEGER NOT NULL REFERENCES actors (id),
  thread_id INTEGER REFERENCES threads (id),
  session_id INTEGER REFERENCES sessions (id),
  content TEXT CHECK (content IS NULL OR (json_valid(content) AND json_type(content) = 'object'
    AND length(CAST(content AS BLOB)) <= 1048576)),
  ended_by TEXT CHECK (ended_by IS NULL OR (content IS NULL AND length(ended_by) <= 64)),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  updated_at INTEGER NOT NULL,
  CHECK ((thread_id IS NULL) <> (session_id IS NULL))
) STRICT;
CREATE UNIQUE INDEX drafts_threads ON drafts (actor_id, thread_id) WHERE thread_id IS NOT NULL;
CREATE UNIQUE INDEX drafts_sessions ON drafts (actor_id, session_id) WHERE session_id IS NOT NULL;
CREATE INDEX drafts_live ON drafts (actor_id, updated_at) WHERE content IS NOT NULL;

CREATE TRIGGER drafts_revision_rises BEFORE UPDATE ON drafts
WHEN new.revision <= old.revision OR new.id IS NOT old.id OR new.actor_id IS NOT old.actor_id
  OR new.thread_id IS NOT old.thread_id OR new.session_id IS NOT old.session_id
BEGIN
  SELECT RAISE(ABORT, 'a draft keeps its key, and its revision only rises');
END;
CREATE TRIGGER drafts_kept BEFORE DELETE ON drafts
BEGIN
  SELECT RAISE(ABORT, 'a draft''s row stays once written');
END;

-- The request ids of sends whose words a save of the web UI kept as a draft
-- in their place, the sends not having landed as far as the page knew: one
-- whose answer was lost may land yet, and arriving later, stating an older
-- revision than its draft's, it is refused, so the words are never both
-- sent and a draft. Each actor's own. Nothing removes a row: each is one
-- small row for a send that did not land and was followed by a save, and
-- messages keep every request id for good already.
CREATE TABLE draft_spent_sends (
  actor_id INTEGER NOT NULL REFERENCES actors (id),
  request_id TEXT NOT NULL CHECK (length(request_id) <= 64),
  PRIMARY KEY (actor_id, request_id)
) STRICT, WITHOUT ROWID;
```

- Plain foreign keys, as the schema has (`thread_marks`, `migrations.ts:325-331`; `files`,
  `:451-466`), since threads, sessions, and actors are never deleted.
- The triggers enforce the never-repeated revision in the database, as `files_fixed` holds a file's
  identity (`migrations.ts:470-480`), so no later code can lower a revision or reuse a key's row.
- `drafts_threads` serves the filter's lookup by viewer and thread; `drafts_live` serves
  `GET /drafts`, newest first.
- Backups copy the whole database file (`apps/server/src/database/backup.ts:41-50`), so drafts are
  in them with no change.

## The store

A new `apps/server/src/store/drafts.ts`, exported through `store/index.ts`. A draft's key is
`{thread: id}` or `{session: id}`, always with the identity's actor, so drafts are the actor's own
by construction: an agent's identity would reach only its own, which no route lets it write. Each
function opens one transaction, reads the clock, and authorizes the thread (`authorizeThread`,
`apps/server/src/store/threads.ts:107-128`) or the session (`authorizeSession`, `:71-81`) with
`drafts:read` for a read and `drafts:write` for a change, so an unknown or unreachable thread or
session is `not_found`. None records an audit event.

| Function                                                            | Answers                       | Refuses                                  |
| ------------------------------------------------------------------- | ----------------------------- | ---------------------------------------- |
| `listDrafts(store, identity)`                                       | `DraftKeys`                   |                                          |
| `readThreadDraft(store, identity, target, query)`                   | `ThreadDraftRead`             | `not_found`                              |
| `saveThreadDraft(store, identity, target, input)`                   | `DraftStanding`               | `not_found`, `conflict`, `invalid_input` |
| `discardThreadDraft(store, identity, target, input)`                | `DraftStanding`               | `not_found`, `conflict`                  |
| `readNewThreadDraft`, `saveNewThreadDraft`, `discardNewThreadDraft` | the same, by a session target | the same                                 |

- **Read.** The row's revision, or 0 with no row; live when its content is not null. Stored content
  is persisted state, so it is parsed with the key's schema on the way out, failing loudly as a
  server error, as saved views do (`apps/server/src/store/saved-views.ts:35-42`); a change to the
  schema that would refuse a stored draft ships with a migration rewriting them.
- **Save at a revision.** The current revision (0 with no row) must equal the input's, or the save
  is refused as `conflict` on `revision` ("the draft changed since this revision; read it again").
  The document is measured against `maxDraftBytes` (`invalid_input` on `draft`). An empty document
  ends the draft as a discard does; any other is written with the revision one past the current,
  inserting the row at 1 for a key that never had one. A save that lands spends the sends it names
  (`spendSend`).
- **Discard at a revision.** The same comparison and refusal; the draft ends (content null, revision
  one past). Ending always moves the key on, even a draft already ended or a key that never had one,
  which gains a row ended at 1, so a save stated at the revision before, sent before the end and
  arriving after it, is refused rather than bringing words back (`writeDraft`).
- **Ending in a write** (`endDraft(db, actor, key, revision, requestId, now)`, internal). At that
  revision, it moves the key on to the next revision, ended, keeping the write's request id as
  `ended_by`: a live draft ends, an ended one rises by one, and a key with no row gains one, ended
  at revision 1, so a copy kept as the send went is known to have been sent by the draft ending with
  that write's id. A save of content clears `ended_by`; an end of a draft already ended, by a
  discard or an empty save, keeps it, since that write still ended it. At any other revision it does
  nothing. Either way it reads the standing. It runs inside the write's transaction, after the
  message is appended, so it rolls back with a refused write.
- **Conflict.** `conflict` (`packages/api/src/errors.ts:26-28`) today means a name already taken;
  its comment gains "or a draft's revision that is no longer current", which the web mount alone
  answers.

### Sending and starting end the draft

- `sendMessage` (`threads.ts:741-846`) and `addThread` (`:625-695`) each gain an internal optional
  `Drafted`, the draft revision, and two exports carry it:
  `sendDraftedMessage(store, identity, target, input, drafted)` and
  `startDraftedThread(store, identity, target, input, drafted)`, which answer `WebWriteResult`.
  `sendMessage` and `startThread` keep their signatures and answers, so the general API is
  unchanged.
- The revision never enters the write: the web handler takes `draft_revision` off the body before
  the store sees it, since the store digests what it is given (`threads.ts:762-767`), so a retry
  stating a newer revision is still the same write.
- A write that appends ends the thread's draft (or, for a start, the session's) at the stated
  revision with `endDraft`. A replay (`replayed`, `threads.ts:164-187`) ends nothing; both answer
  the key's standing as it is after the transaction, so a page always learns where its draft stands,
  whether this request ended it, another device saved since, or neither.
- A write a save has spent (`checkUnspent`), stating a revision older than its draft's, is refused
  as `conflict` on `draft_revision` and appends nothing: the save kept its words as the draft, so
  landing too would leave them both sent and a draft. Stating the current revision, as the page that
  saved them does when it sends them again with the same request id, it lands and ends the draft as
  any send does. A replay is answered first, so a write that landed before the save is never
  refused.

## Draft operations

The drafts are general operations, `draftOperations` in `apps/server/src/http/draft-operations.ts`,
which the general list ends with, beside `settingsOperations`. Each declares its path with the route
parameter schemas (`packages/api/src/routes.ts:12, 16`), its query or body, and its answer:

| Operation               | Route                                   | Input                | Answer               |
| ----------------------- | --------------------------------------- | -------------------- | -------------------- |
| `listDrafts`            | `GET /drafts`                           |                      | `draftKeys`          |
| `readThreadDraft`       | `GET /t/:id/draft`                      | `draftReadQuery`     | `threadDraftRead`    |
| `saveThreadDraft`       | `POST /t/:id/draft`                     | `threadDraftSave`    | `draftStanding`      |
| `discardThreadDraft`    | `POST /t/:id/draft/discard`             | `draftDiscard`       | `draftStanding`      |
| `readNewThreadDraft`    | `GET /s/:agent/:session/draft`          | `draftReadQuery`     | `newThreadDraftRead` |
| `saveNewThreadDraft`    | `POST /s/:agent/:session/draft`         | `newThreadDraftSave` | `draftStanding`      |
| `discardNewThreadDraft` | `POST /s/:agent/:session/draft/discard` | `draftDiscard`       | `draftStanding`      |

- `GET /drafts` lists the keys of live drafts, newest first by `updated_at`, at most `maxListed`
  (`packages/api/src/bounds.ts:34`) of each kind, with `truncated` when it leaves any out, as whole
  lists do; past that the filter still finds every one. Given `thread` or `session`
  (`draftKeysQuery`), at most `maxDraftLookup`, the largest page of the thread list, of each, it
  answers instead which of those have a live draft, all of them, `truncated` false, so the marks of
  the rows a list shows never depend on how many drafts there are.
- Reading requires `drafts:read`, and saving and discarding `drafts:write`, which the store confirms
  inside its transaction as it authorizes the thread or session. They are scopes of their own
  (`packages/api/src/scopes.ts`), the write including the read, and `grantableScopes` keeps both off
  every key, since no operation a key may call requires either; the browser session holds them as it
  holds every scope. They land inside the unreleased general API version 10. The authorization
  policy keeps each to a passkey's sign-in (`browser`, `apps/server/src/policy.ts`), as managing
  keys and Settings are, so no API key or agent reaches one: either is refused as `not_found`. The
  OpenAPI document lists them, as it lists those.
- **Audit coverage.** The four POSTs are writes, so the coverage test fails until each has a driver;
  each joins its `declarations` recording no events, driven on the web mount, the only one the
  policy lets call them: a save, a save that ends by emptying, and a discard of a thread's draft,
  and of a new thread's.

### The web mount's send and start

- `threadOperationsWith` (`apps/server/src/http/thread-operations.ts`) takes the send declaration
  whole, `{body, response, write}`, so each list gives its own: the general API
  `agentMessageSendInput` with `sendMessage`, answering `writeResult` (`generalOperations`), and the
  web mount `webMessageSendInput` with `sendDraftedMessage`, answering `webWriteResult`.
- The general list becomes `generalOperationsFor({send, start})`
  (`apps/server/src/http/general-operations.ts`), the start built the same way, and
  `generalOperations` stays what the general API, its document, and its parity test read: its start
  starts a session's thread as `createThread` and the operator's as `startThread`. The web mount
  serves `webOperations = generalOperationsFor(webWrites)` (`web-operations.ts`) in place of
  `generalOperations`, under the same names, so the policy's general rules admit them and every
  other operation stays one declaration on both. `webMessageSendInput` and `webThreadStartInput`
  take what the general API's `agentMessageSendInput` and `threadCreateInput` take, and the
  revision.
- The coverage test's browser mount reads `webOperations`, as the policy admits a passkey, and
  `sendMessage` and `startThread` each gain a driver carrying `draft_revision` with a live draft,
  recording exactly `sendMessage` or `startThread`: ending a draft adds nothing to the event, and
  through an API key the field is dropped and records the same.

## The web UI

### Device copies (D4, D9)

A new `apps/web/src/drafts/device.ts` takes the draft half of `apps/web/src/device.ts`, which is
over 500 lines and keeps its choices and notifications.

- A **copy on the device** is a draft the server has not confirmed, one for each page that holds the
  key: under `agention.draft-pending.<key>@<page>`, `<key>` being `t.<id>` or `s.<agent>/<session>`
  and `<page>` the page's name, the record `{base, draft, at, sends?, sent?, maybeSaved?}`: the
  revision it builds on, the document, and when it was kept; the request ids of sends of its words
  that did not land as far as the page knew, the last last, with what the last took; and the drafts
  of the page's saves that may have landed without an answer, the one on its way included, at most
  four. A copy naming them otherwise than in that shape is read as a plain copy. It is written only
  while the browser has not signed out since the page read the sign-out mark
  (`device.ts:196-198, 249-253`), as drafts are today. It is read back with the draft's shape
  without the server's bound on text, so a draft too large to save is still recovered from it.
- A **legacy copy** is a record under `agention.draft.<id>`, after `moveDrafts`
  (`apps/web/src/old-format/drafts.ts`) has moved older keys to it. It reads, by `parseDraft` and
  its 30 days, as a thread draft of its text and detail, `details_open` when its detail is not
  blank, its basis, and nothing else, built on revision 0. Its `leftBehind` hint retires with it:
  the composer said so when it was kept. Its reader, `parseDraft` with `legacyCopy`, `legacyIds`,
  `forgetLegacy`, and `forgetLegacyDrafts`, is a module of its own, `apps/web/src/drafts/legacy.ts`,
  removed whole in the first release more than 30 days after the one that ships P1. Each call into
  it carries the comment `Browser drafts (remove 30 days after P1 ships)`, and the move, which
  agention#218 removes earlier with the rest of the old format, takes `draftKey`, `draftPrefix`, and
  `parseDraft` from it.
- `forgetDrafts` forgets every copy and, through `forgetLegacyDrafts`, every legacy record before it
  writes the new sign-out mark, so signing out from Settings or by removing the passkey clears every
  copy (`SignOut.tsx:25`; `Passkeys.tsx:155`).
- **A page is named** once, as its draft's holder starts, with a random id, and keeps the name for
  the holder's life (`apps/web/src/drafts/pages.ts`). A reload or a new tab is a new page, which
  takes up the copy the old one left (below); a page restored from the back-forward cache is the
  same page, its holder and name intact. A name kept for the tab in `sessionStorage` instead would
  let a reload find its copy by name, but a duplicated tab copies `sessionStorage`, so two open tabs
  would share one name, and one copy, again.
- **A page open holds a Web Lock** named for it, `agention.draft-page.<page>`, from its start to its
  stop; the browser lets the lock go as the page closes, reloads, or crashes, with no heartbeat to
  keep, and a page restored from the back-forward cache asks for it again. `navigator.locks.query()`
  then tells a page open, in any tab, its lock held or asked for, from a page gone. Storage events
  or a `BroadcastChannel` could tell the same only by a page answering for itself, which a crashed
  or frozen page never does, so the lock is the simplest mechanism that is right. Every page that
  holds a draft is a secure page, signed in with a passkey over HTTPS, and every browser the web UI
  supports has Web Locks there (its WebAuthn JSON helpers need Chrome and Edge 129, Firefox 119, or
  Safari 18.4); without a lock list, every other page's copy counts as gone.
- **Each page writes only its own copy** (`CopyPlace`, `apps/web/src/drafts/copy-place.ts`), and
  nothing ever replaces another page's: two tabs of one key keep their words apart, and to the
  server each is a page with its own base, as two devices are, so they meet through the conflict
  choice (D5), never by trading copies. The copy of a page gone is **taken up** by the next page of
  its key as that page starts, or by the retry (below): the latest such copy becomes the taking
  page's own, kept in its place before it goes from the gone page's, so neither going loses it, and
  it shows and meets the server's draft as a copy the page opened with. A page takes one only while
  it holds no change of its own, no conflict, operation, or save on its way, and no send of its
  words that may yet land, whose spending a save of the taken copy would drop; the rest wait for the
  next time.
- **One page takes at a time.** Taking a copy over holds the key's take lock,
  `agention.draft-take.<key>`, from listing the gone copies to removing the one taken, and checks
  that the copy is still there just before taking it, so two pages that open together, as in a
  restored session, never both take the same copy. Turning a legacy record into a copy holds the
  same lock, so two tabs never both turn it, and so does saving a gone page's copy, by the retry or
  by the page itself after it went, from reading the copy to forgetting it, so no page takes a copy
  whose save is on its way and then sends from the revision that save moves on from. A page opening
  meanwhile waits for that save before it takes or reads, which `requestTimeout` bounds for each of
  the save's requests.
- **A page in conflict with no change of its own keeps no copy.** It shows words the server already
  held, and a copy of them would later be offered back as the page's own. A copy that names a send
  not yet spent is the exception: it carries the duty to spend that send, so it stays, and a
  conflict met after it is offered back when the draft next opens.
- **A page restored from the back-forward cache** whose copy another page took over meanwhile holds
  unsaved changes that the other page now holds, so it drops them and loads the server's draft as
  though it had just opened, rather than writing its copy again.

### One store of saves

A new `apps/web/src/drafts/sync.ts` holds the drafts' requests for the whole app, so a save started
on a page finishes after the page goes, and the app retries copies whatever page is open. Saves need
no queue of their own: the server's revision check orders every race between them, the loser meeting
the winner as any conflict.

- **The retry takes up the copies of pages gone.** The copies of a page open, in any tab, are that
  page's alone. A key a page of this tab holds (`own`, while its holder runs) is that page's to
  meet: the retry hands it the key, and the page takes the latest copy if it may (above). Of two
  pages of this tab holding one key, the last to start is the one asked. Any other key's copies of
  pages gone the retry saves itself, the latest first, so the server takes the latest unasked where
  it can, and the rest stay for the key's next page to offer, one after another. The app retries
  once more 5 seconds after each retry (`retryAgain`), which hands over a copy a page here was too
  busy to take as it opened.
- **The retry** runs once signed in, after `moveDrafts` settles (`App.tsx:77-82`), and on the
  window's `online` event. For each copy of a page gone that it saves it first reads the draft,
  since a page that went sent its `keepalive` save as it went, which may have landed: when the two
  are the same the copy goes; when the server has moved past the copy's base the copy stays for the
  thread's page to offer, unless it holds one of the copy's own saves in doubt, which the copy then
  saves over at its revision; and otherwise only while the server is still on that base does it
  save. Confirmed, the copy goes, only while it is still the copy read, compared by its content, so
  one written since in the same millisecond stays; `conflict`, it reads and compares again;
  `not_found`, the copy goes, as `moveDrafts` forgets one (`device.ts:408-412`); any other failure,
  it stays for the next retry. So the copies of pages gone do not pile up: the retry removes each
  the server confirmed, or whose words a send took (`sentFrom`), and the next page of the key takes
  up each it did not, which leaves only copies the operator has yet to see; no bound on copies for
  each key is needed.
- **A legacy copy** becomes, in the retry, a copy on the device built on revision 0 that a page gone
  left, under a new name, then the legacy record is forgotten, then it is taken up as any such copy
  is; a thread's page, once the thread has loaded, turns a record moved under its number since it
  opened into such a copy and takes it over (`claimLegacy`). The server takes it without asking only
  where its key never had a draft, the one case revision 0 matches. Meeting a live draft it merges
  when the same and otherwise waits for the operator's choice; meeting a draft that has since ended,
  a row whose content is gone, it gets the same one offer, so words already sent or discarded never
  come back silently. The browser keeps it until the operator chooses.
- **Announcing.** `request` tells the page a change landed after every write (`api.ts:87, 112-114`),
  which reloads the counts and the list beside a thread (`attention.tsx:29`; `ThreadList.tsx:268`).
  A save every second would reload both each second, so saves pass a new `RequestOptions.quiet`
  (`api.ts:41-47`), but for one that starts a draft, the draft turning live, which the page
  announces once, so the marks read again as the copy that marked it goes. A discard announces
  itself as any write does.

### `useDraft`

`useDraft(key, kind)` in `apps/web/src/drafts/use-draft.ts`, over a `DraftHolder` (`holder.ts`), for
the thread page and the new-thread sheet, gives the document, `change(update)`, the status, and the
actions below. It reads the draft every ten seconds while the page is visible and on focus, as
`useResource` refreshes (`apps/web/src/data.ts:52-119`), stating `known`, but on its own interval:
it must not meet a read while one of its saves, or a send, is on its way, whose answer says where
the draft stands instead. `ready` derives from the status: anything but loading.

**Opening.** The page shows its draft once the first read answers, or after at most three seconds
(`readWait`, the wait the thread page gave `moveDrafts`): from the server's draft, or this device's
copy of the key, whichever the comparison below settles; the thread page then claims a legacy copy
of the thread (`claimLegacy`) once the thread has loaded. A first read that lands after the page
showed replaces what it shows, files included, as any draft loaded from elsewhere does. A page that
opened without the server's answer holds what it showed on the copy's base, or on revision 0 with no
copy, and compares once the answer arrives.

**Statuses.** The page shows one, beside **Discard draft**:

| Status   | When                                                                          | Shown as                                     |
| -------- | ----------------------------------------------------------------------------- | -------------------------------------------- |
| saved    | the server holds what the page shows, or there is no draft                    | Saved, or nothing with no draft              |
| saving   | a change waits for its save, or one is on its way                             | Saving                                       |
| pending  | a save failed or got no answer, was refused as too large, or awaits a sign-in | Not saved yet: kept on this device, with why |
| conflict | the server's draft is not the one the page's copy builds on                   | the offer below                              |

**Saving.** A change saves a second after the last one. The copy on the device follows each change
within a quarter of a second, and goes once a save of exactly that content is confirmed, by a
counter of the page's changes, so a change made during a save keeps its copy. A pending draft
retries on its next change, on `online`, and on the store's retry.

**One conflict state.** A copy here built on revision R meets the server at revision S, whether the
page learned it from a refresh, a refused save, its copy on opening, a legacy copy, or a send's
answer:

- S is R: no conflict; the page saves if it holds unsaved changes.
- The server's draft is the same as the page's (`sameThreadDraft`): the page takes S, and the copy
  goes.
- The page holds nothing (an empty document): it loads the server's draft, or stays empty when that
  ended, and says it changed elsewhere. Nothing of the operator's is on the page to keep.
- The page holds no unsaved change and the server's draft ended: it empties, saying the draft was
  sent or discarded elsewhere. Its words were the server's at R, which the operator then sent or
  discarded, so keeping them would bring sent words back.
- Otherwise the page enters conflict, keeping its own words and its copy on base R, and stops
  saving. It says the draft changed elsewhere, or was sent or discarded elsewhere when it ended, and
  offers **Load it**, which takes the server's draft at S, or empty when it ended, and **Keep
  mine**, which saves the page's at S. Changes go on meanwhile, kept on the device.

**Sending.** Before a send the page cancels the save waiting on its timer and waits for one on its
way, then states the revision it holds as `draft_revision` (`forSend`, for the write's request id):
words about to be sent need no save, and the send ends the draft. In conflict it states its base, so
the newer draft survives and the page meets it again from the send's answer. The answer's `draft` is
the standing after the send: what the operator typed during the send is a new draft, saved on that
revision, since the composer clears only what was sent, as today (`Composer.tsx:438-464`), and the
files the send carried leave the draft before what is left is judged. From the revision it states
until the answer, nothing saves, and leaving the page writes the copy alone, naming the write's
request id in `sends`, with `sent`, the draft as the send took it. Sending ends what was sent (D4),
and only that: the composer stays editable while the send is on its way, so the copy can hold words
the send never carried. A page that went meanwhile still hears the answer: the words it sent leave
the copy, which is forgotten when nothing is left, and what is left is saved without the page at the
revision the send left, in the page's own place only while it still holds what the page left there:
a page that has taken the copy up since keeps it. A page whose tab closed hears nothing, so `sent`
judges the copy when it next opens, or in the retry, and only on evidence that the send landed: a
draft that is ended with the write's own request id as `ended_by` was ended by that send
(`sentFrom`), whatever ends moved it on since, since `ended_by` stays through them, and each part of
the copy that is still as the send took it goes, as the composer clears it (`leftAfterSend`); what
was written after the send stays, a new draft saved at the revision the send left, and a copy with
nothing left goes without an offer. A draft ended any other way, by a discard or another send, says
nothing of this send, which may never have landed, so the copy is the draft as ever: it saves while
the server is still at its base, and otherwise the page offers the choice. A send that fails keeps
the draft, and saving resumes.

A send that did not land as far as the page knows, one refused or failed, its answer lost or not, or
still on its way as the page went, is kept in the page's list of such sends (`resumed`), and named
in the page's copy from the moment it goes (`forSend`), words the server already held included, so a
page that goes before its answer, as browser Back takes the new-thread sheet away, leaves it for the
next page to spend before those words can go as a new write. That next page's send settles it before
stating a revision, whatever the page shows and whether its first read answered (`settleOwed`
through `#fence`): a save of the words at the page's base spends every send owed, and the send
states the revision it left; refused, a read finding the draft ended by the last send owed proves it
landed, so the send stops with `SentBefore` and the page settles as that send landed, the sheet
closing with nothing more sent when nothing is left, and otherwise staying open with the words
changed since and the refusal, unless this send is that one again, which the server answers as the
same write; the page's own words found newer, as another tab saved them, it saves there once more,
and should they have moved on again it stops (`changedMeanwhile`), the page meeting the latest read;
a newer draft from elsewhere is met with the choice and the send stops (`changedElsewhere`), since
the send owed could not be spent without saving over it; unanswered, the send stops as offline, the
copy still naming it. A page that went while its send waited on any of this, or whose copy another
page took meanwhile, issues nothing when the wait ends (`PageWent`): the send was never named in its
copy, and what it owed went with the copy to the page holding the words now, which sends them if the
operator does; the copy not taken, the gone page's own `resumed` keeps its copy at the revision the
settling left and saves it. A page restored from the back-forward cache to find its copy taken
counts as handed off for the rest of that send (`#handoffs`, which `stop` and `#restored` both
move). A send owed thus never waits on a save timer, a dirty page, or a first read. The reply
composer shares this path: a second reply was already refused as stale, the first having added a
message, and its owed send is now spent first as well. A send stays owed, since one whose answer was
lost may yet land, and its words are saved as the draft meanwhile, by the page or the retry, even
words the server already held: the send keeps the page unconfirmed until a save spends it or a read
shows it landed, whatever the server holds, so a read finding the very words, as another tab saved
them, settles nothing, and the copy naming it is never forgotten for matching the server, which the
retry saves though it holds the same; a page closed first still spends the send: were the send to
land after that save, stating the revision before it, the words would be both sent and a draft, and
Send would send them twice. So each save names those sends (`pending_sends`, from the page's own
list or the copy's `sends`), and the server spends them as the save lands: a spent send stating an
older revision than its draft's is refused and appends nothing. Either the send lands first, ending
the draft with its request id, and the save is refused as stale and the copy is judged as above; or
the save lands first, and the send never lands. The page that saved them sends the words again with
the same request id, stating the revision it now holds, which lands as any send does; a send the
page answered as landed, or one a save has spent, leaves the list. Refused because the draft changed
after the save that spent it, so the page's revision is stale, the page reads the draft again,
meeting the newer one with the usual choice, and sends the words as a new write, since the spent
request id lands only stating the revision the draft is at now. Nothing removes a spent send's row:
it is one small row for each send that did not land and was followed by a save, and messages keep
every request id already.

The page forgets only its own copy on the device, when it is the copy the page last kept, or one
holding what the server now holds, as the retry may leave in its place once it went; another page's
copy, in this tab or another, is never the page's to forget. Each answer, a read's, a save's, a
send's, or a discard's, raises the greatest revision the page has learned, offers included, and a
read answered with an older revision is passed over, so an answer arriving late never undoes what
the page learned since. **Keep mine** counts as a change of its own, so a page with nothing unsaved
still saves its words over the other draft.

An upload the page removed while a save naming it was on its way waits for the next save, without
it, to land.

**Leaving.** On `visibilitychange` to hidden, `pagehide`, and unmount, a page with unsaved changes
first writes its copy to the device synchronously, in a conflict too. Hidden, the page then saves as
any save does, adopting the answer, since it may stay open: a save whose answer the page never read
would leave its base stale, so its next save would conflict with the operator's own words, and a
send or discard would state a stale revision. On `pagehide`, the page going, it sends the save with
`fetch(..., { keepalive: true })` and never reads the answer, unless the save on its way carries
every change already; a browser refuses a keepalive body over 64 KiB, which leaves the copy to the
retry. On unmount the save goes on without the page. A keepalive save that lands leaves the copy
behind it, which the next comparison finds the same and drops. In a conflict, or while a send is on
its way, nothing is sent.

**Discarding.** **Discard draft** asks first (its `ConfirmButton` in `Composer.tsx`), then empties
the page at once and discards at the page's revision. The composer stays editable meanwhile, so what
the operator writes while the discard is on its way is a draft of its own, which the discard leaves:
nothing saves, and no read is met, until the answer, and the page reads again after it if a read
came meanwhile. Once the discard lands, the page removes the uploads the discarded draft held and
the page does not, and what was written meanwhile saves at the revision the discard left;
unanswered, what the page holds, empty or not, saves later in the discarded draft's place. A file
the operator removes goes from the server only once a save of the draft without it lands, so no
saved draft names an upload already gone. **Load it** removes the uploads only the page's draft
held, and keeps the page's uploads still under way; **Keep mine** leaves the page's draft and files
as they are, and removes the uploads only the other draft held once its save lands. Refused as
`conflict`, it removes nothing, since a newer draft may hold them, and meets the server's draft as
above, the page's copy being empty. Emptying every part saves an empty document, which ends the
draft the same way, without asking, and removes nothing it did not remove as each part went.

**Four rules hold every answer that lands after a wait.** The holder (`DraftHolder`) keeps them for
whatever calls it, so a caller cannot step around them:

1. **A page writes and forgets only its own copy.** Each page keeps its copy in its own place, which
   no other page writes, so nothing ever replaces another page's copy. A page open writes the words
   it holds there, as does a page as it goes; once it has gone, as when an answer it awaited lands
   after, it writes only while its place still holds what it left there, so a copy a page has taken
   up since (Device copies) is not made again. `#keepCopy` is the one way the holder writes its
   copy, through its `CopyPlace`; the device's `forgetCopy`, as the retry's, forgets a copy only
   while it is still the one given (`sameCopy`).
2. **One operation ending the draft at a time.** A send and a discard never overlap: a send waits
   for a discard on its way, and a discard is refused while a send is, and the page holds the
   competing control meanwhile (Send while discarding, saying why, and Discard while sending). A
   send's wait for the save on its way is part of its operation, so nothing saves meanwhile, and a
   send's operation ends only by its answer (`sent` or `resumed`), which the thread page and the
   sheet call in a `finally` should anything else fail.
3. **What landed is what was submitted.** Once a send or a start lands, only its submitted snapshot
   leaves the draft, part by part (`keepUnsent`, by `leftAfterSend`); whatever changed since stays
   as the next draft. The thread page and the new-thread sheet both settle a landed send by it, and
   neither empties the draft after the wait. A discard keeps what was written while it was on its
   way the same way.
4. **A base in doubt is fenced before it is stated.** A save whose answer was lost, or the keepalive
   save sent as the page went, which a page kept in the back-forward cache outlives, may have
   landed, or may still land, though the page's base did not move: the page holds those drafts
   (`#maybeSaved`) until an answered write settles them. A read cannot, since it shows the server
   only as it was, and such a save may commit just after it; nor does a read at the page's own base
   show one of them, since a save in doubt may match the draft before it in all a match compares. So
   a send first saves the words it sends at the page's base (`#fenceBase`), and a discard is its own
   fence: landed, either moves the key on, every end included, so any earlier save at that base is
   refused when it arrives. Refused, the server moved on: to one of the page's own saves, whose
   revision becomes the base, which the send then ends and the discarded page, emptied, saves over;
   or to another page's draft, newer, which the send or discard meets as any, never writing over it.
   Unanswered, a send is refused and a discard left as unanswered, the unanswered fence counting as
   one more of the page's saves that may have landed; a fence refused otherwise, which no message
   the page can send meets, refuses the send with its own failure. A discard that lands settles the
   doubt, the key having moved past every such save. The page's saves in doubt are a bounded list,
   so the fence's read also takes a live draft holding exactly the words being sent as the page's
   own, whose revision becomes the base: those words are the page's, however many saves ago it wrote
   them, and the send then ends them rather than leaving them a draft. An empty draft counts as a
   change while a draft may be live, the server having said so or a save of the page's, on its way
   or answered with nothing, still able to make it so: emptying the words then saves an empty draft,
   which fences the same way, through a hide, a departure, or a reopening. The page's copy names its
   saves in doubt, the one on its way included, so the save without the page, or the page that next
   takes the copy, recognizes a live draft holding one of them as the page's own and ends it at its
   revision; a save landing after the empty end is refused. An empty copy taken over, as a discard
   made offline leaves, ends whatever is live at its base, as the retry does, and nothing is live
   there unless the page that kept it emptied it, so the page that takes it ends the draft as that
   page would have, rather than loading it back. The keepalive save as the page goes is named among
   the saves in doubt before the copy is kept, and a gone copy's save the retry sent unanswered
   joins the copy's. Meeting a newer live draft that none of its saves in doubt holds, while that
   bounded list is full and so may have let one go, an end not yet made cannot tell whether the
   draft is the page's own, so it offers the choice rather than loading it; with fewer it loads it,
   as before. The choice keeps the saves in doubt, through reads and a reopening, until Load it or
   Keep mine settles them. What a page owes thus settles in three ways only: an answered write, a
   draft ended by the send in question, and, for saves in doubt, a read past the base they stated,
   which none of them can land after. A background read holding one of the page's own saves moves
   the base, so the page saves over its own words rather than offering them as another device's.

### The thread page and the sheet

- `ThreadView` takes text, detail, `detailsShown`, `settles`, `staged`, and the files from
  `useDraft` in place of its own state and the kept draft (`ThreadView.tsx:426-443, 449`), and the
  composer's basis (`Composer.tsx:303-314`) is the draft's `basis`, taken as today: the last message
  shown when the operator starts, and at most what the page shows when a draft opens.
  `kept-draft.ts` and the left-behind hint (`Composer.tsx:315-343, 609-615`) go.
- `writer.ts`'s `AnswerDraft`, `Staged`, `StagedAnswer`, and `KeptParts` become the API's types.
- The new-thread sheet (`NewThreadSheet.tsx:80-83`) keeps title, text, detail, and files in
  `useDraft` for its session. Its **Cancel** becomes **Close**, since closing keeps the draft, and
  **Discard draft** joins it while a draft holds anything. Its start states `draft_revision`
  (`:135-172`).

### Files (D7)

- `useDraftFiles` (`apps/web/src/attach/attach.ts:278-536`) shows the draft's `files` beside the
  page's own: files waiting, uploading, failed, or refused, each holding its `File` (`:44-55`). An
  upload that finishes joins the draft's `files` at once, so a draft holds every finished upload.
  Entries are keyed by upload reference, or by name for kept files.
- **Leaving keeps a draft's files.** Leaving the page or closing the sheet stops the upload under
  way, which is removed should it finish, as today, and removes nothing the draft holds: the cleanup
  that removes every finished upload no send carries (`attach.ts:312-321, 387-405`) applies only to
  uploads no draft holds.
- **Removed:** a file the operator removes, as today; the uploads a discarded draft held, once the
  discard lands; the page's own uploads absent from the server's draft when the operator loads it;
  and the server's draft's uploads absent from the page's when they keep theirs. An upload held by a
  draft that another device's **Keep mine** replaced stays until its day passes.
- **Expired.** A file whose `expires_at` has passed shows as expired from the draft alone, and one a
  send's refusal names is marked expired as today (`attach.ts:140-150`). Without its `File`, as on
  another device or after a reload, it offers only **Remove**, to attach it again; with it, Retry as
  today. Send waits while one remains (`attach.ts:152-198`).
- Uploading and removing stay audited (`apps/server/src/store/files.ts:55-84`); saving the draft
  that names them is not. The caps of 20 pending files and 1 GiB per actor
  (`packages/api/src/files.ts:19-22`) are shared by every draft.

### Marks (D2, D6)

- `DraftMarksProvider` (`apps/web/src/drafts/marks.tsx`) reads `GET /drafts` once for all the rows
  of the Threads and Sessions tabs with `useResource`, which keeps an older answer from landing
  last, refreshed as views refresh and once a change lands. A row is marked when the server lists
  its key or this device holds a copy of it holding something, so a draft not yet saved is marked
  here too, and an empty copy, as a discard made offline leaves, is not. Each row records its key as
  shown while it is there (`useDraftMark`); when the answer is `truncated`, the provider looks up
  the keys shown that it does not name, a page of each kind at a time, and marks those found.
- The thread list's row takes it in place of `readDraft`
  (`apps/web/src/views/list/ThreadRow.tsx:234`); a session's row in the Sessions tab gains the same
  Draft mark for its new thread's draft.

## Finding drafts (D6)

- **Filter.** `draftFilter = z.enum(["only", "hide"])`, described for the general API as the threads
  the operator has a draft of in the web UI, joins `listFilters` after `unread`
  (`packages/api/src/thread-lists.ts:245-263`), whose order the list's address keeps. In the store
  it is one part of `listParts` (`apps/server/src/store/thread-lists.ts:121-170`):

  ```ts
  draft: {
    keeps: `IIF(:draft = 'only', th.id IN (${liveDrafts}), th.id NOT IN (${liveDrafts}))`,
    on: (query) => query.draft !== undefined,
  },
  // liveDrafts: SELECT thread_id FROM drafts
  //   WHERE actor_id = :viewer AND thread_id IS NOT NULL AND content IS NOT NULL
  ```

  bound by `parametersOf` (`:288-312`). `draft: only` includes archived threads itself: the
  not-archived part is off while it is on (`not_archived.on` reads
  `!query.include_archived && query.draft !== "only"`), so the filter finds every draft for the web
  UI and a general API program alike, as the status choices turn the ask filters off
  (`store/thread-lists.ts:918-922`). `hide` follows `include_archived` as every filter does.

- **Counts.** `threadCounts` gains `draft: valueCounts(draftFilter.options)`
  (`thread-lists.ts:379-418`), and `countThreads` counts it as it counts settled
  (`store/thread-lists.ts:928-931`). `only` is counted as the list gives it, archived threads
  included, so it matches the list choosing it shows, and `any` is no longer `only` plus `hide` when
  archived threads hold drafts.
- **The web UI.** The filter sheet offers Draft beside Settled
  (`apps/web/src/views/list/FilterSheet.tsx:546-552`) as Show, Only, and Hide, and its chip joins
  the list's chips. While Only is on, Include archived shows as on and inactive, since it changes
  nothing; nothing else is paired, so the address and saved views carry `draft=only` alone.
- **No change needed:** the address reads and writes the new filter by its schema
  (`apps/web/src/router.tsx:15-58`); saved views store their list whole and read it strictly, and an
  optional filter left out reads as before (`store/saved-views.ts:35-42`), so no migration; a
  notifying view may use it, since it changes only by the operator's own acts, not with time
  (`packages/api/src/notifications.ts:13-18`), and is matched through `threadKept`
  (`store/thread-lists.ts:627-641`).
- **Agents.** The store's session list spreads `listParts` (`store/thread-lists.ts:176`), so the
  part is there, but a session's query has no `draft` (`packages/api/src/thread-lists.ts:120-130`),
  so it is never on, and `:viewer` is the agent's actor, which holds no drafts. What a session's
  calls answer is unchanged, so P1 adds nothing an agent sees.

## Tests (E2, D1 to D9)

At the levels E2 names, each item naming its own: **store**, the store and HTTP through the server's
harness (`apps/server/src/http/test-harness.ts`); **web**, the web UI's units with the API stub; and
**browser**, the browser tests in `apps/web/e2e/`. No test asserts wording.

- **D1.** Store: every part of a thread draft (each staged kind, both file kinds) and of a new
  thread's round-trips equal; the bound refuses one byte over and takes a draft at it. Web: the
  composer restores each part from a read: answers on their cards, the change or edit, settles,
  Details open, and files. Browser: a reply written on one device with an answer, notes, and a file,
  finished on another.
- **D2.** Store: one new thread's draft per session; starting the thread ends it. Web: the sheet
  restores it, Close keeps it, Discard draft drops it and its uploads, and the session's row marks
  it. Browser: started, closed, and reopened on another device.
- **D3.** Store: every draft operation, called with a valid input by a key holding every grantable
  scope and by an agent's signed request, refused as `not_found`; an agent's thread read, list, and
  wait answer the same with and without a draft; an API key's send carrying `draft_revision` leaves
  the draft in place.
- **D4.** Store: each draft operation, and the web send with `draft_revision`, record exactly their
  events (coverage); a refused send leaves the draft. Web: the statuses through saving, saved, and
  pending; the copy written on each change and kept until confirmed; hiding writes the copy
  synchronously, then saves and adopts the answer, so a later save and a send state the current
  revision; going sends the save with keepalive; nothing saves while a send is on its way; a
  conflict keeps the last words on the device as the page goes; the app's retry on start and on
  `online`, saving a copy a reload just left at once, leaving an open page's copy however old,
  retrying once more a few seconds later, and keeping a copy written again while it saved; a reload
  finds its words; a page restored from the back-forward cache holds its copy again, and drops its
  words to load the server's draft when another page took its copy meanwhile; two pages opening
  together take a gone copy once, and wait while another tab holds the take lock; sign-out clears
  copies, and a page opened before it keeps none. Browser: typing offline is kept on the device and
  saves once online; a copy kept across sign-out is gone after signing in again.
- **D5.** Store: a stale revision is refused as `conflict` and leaves the draft; a revision never
  matches after a discard and a new draft (save at 0, discard at 1, save at 2, then a save at 1
  refused); the triggers refuse a lower revision, a changed key, and a delete; a send at the current
  revision ends the draft, at an older one leaves it, and a replay ends nothing, each answering the
  standing; a send keeps its request id on the draft it ends until the draft is written again, and
  one that ended nothing leaves none; a save spends every send it names, after which one stating an
  older revision is refused and one stating the current lands, a stale save spends nothing, and a
  send that landed before the save naming it is answered as a replay. Web: the conflict state from a
  refresh, a refused save, a copy, and a send's answer; Load it and Keep mine; the same copy merges;
  an empty page loads; a saved page empties when the draft ended elsewhere; a copy kept as its send
  went, whose draft a discard ended instead, is offered on opening and kept by the retry; a page
  gone whose send is answered late leaves another page's copy and writes none once its own was taken
  up; two tabs that typed offline into one key, one crashing and the other closing, offer both words
  on reopening; two open tabs never take each other's words, and meet on the server once, the retry
  changing nothing after; a page holding its own change, or a send that may yet land, takes no other
  page's copy; a page in conflict with nothing of its own unsaved leaves no copy to offer back; the
  retry removes the copies of pages gone that the server confirmed or a send took, and a copy kept
  as its send went is judged sent after a discard elsewhere too; words written while a discard is on
  its way stay, whether it lands or gets no answer, and a read or a refused save meanwhile neither
  brings the discarded words back nor discards a newer draft; words a send took that did not land as
  far as the page knew, saved by the retry or the page, are never sent as well by the send landing
  late, and send once sent again; and a resend of a write whose answer was lost leaves no offer once
  the write proves to have landed; and a resend refused because the draft changed after its words
  were saved meets the newer draft and goes as a new write; words cleared from a new draft whose
  page leaves before its first save is answered end the draft that save made, whether it lands
  first, answered or not, or after the empty end, and on reopening when the save the page left
  behind failed; and a send whose fence finds the very words it sends states their revision, though
  the save that wrote them is no longer among those the page remembers. Browser: of two tabs, the
  older offers and keeps its words until chosen; two tabs that typed offline and closed without a
  word offer both words to a new tab; two open tabs meet once and trade no words over several
  retries; and a tab that met a newer draft with nothing unsaved, closed, leaves the other tab's
  words alone on its reload.
- **D6.** Store: `draft` only, which keeps archived threads, and hide, with and without archived
  threads; its counts; `GET /drafts` newest first, ended drafts left out, truncated past the bound,
  and its lookup naming threads and sessions past the bound; a saved view keeps it; a notifying view
  with it notifies for an agent's message in a drafted thread. Web: the row's mark from the server's
  keys and from a device copy, and from a lookup of the rows shown when the keys leave some out, for
  threads and sessions; Include archived shows on and inactive while Only is on. Browser: the filter
  in the address finds a draft on an archived thread.
- **D7.** Store: a send naming an expired upload is refused as today. Web: leaving keeps the uploads
  a draft holds and removes the one under way; a removed file's upload goes only once a save without
  it lands; discarding removes them once it lands, and not when refused; Load it removes the uploads
  only the page's draft held, and Keep mine those only the other held; a first read landing after
  the page showed brings its files; an expired file shows as expired, offering Remove alone.
- **D8.** Store: the sweep leaves an old draft as it is.
- **D9.** Web: a legacy copy saves at revision 0; meeting the same live draft it merges; meeting a
  different one it stays until chosen; meeting an ended draft it offers, as an ordinary revision-0
  copy does. Browser: two devices moving different copies: the first saves, and the second offers
  and keeps its copy.

The migration's hash joins `migrations.test.ts`, and a schema test beside `files-schema.test.ts`
holds the table's checks. `packages/api` tests the emptiness and sameness predicates and the bound
at its edge. The README's list screenshot shows a draft's mark from a draft saved through the web
mount (`apps/web/e2e/readme-screenshots.ts`).

## Settled questions

1. **A saved page whose draft ended elsewhere** empties without an offer, and an empty page loads a
   draft started elsewhere without one (above). D5 asks for an offer when a page holds an older
   copy; these two hold nothing of the operator's that the server did not already have. Settled: no
   offer in either.
2. **Sign-out with copies not yet saved** clears them, as D4 says. Settings could say how many it
   will lose before signing out; settled as out of scope.

## Known limits

- **Back and forward may reload a page in Chrome.** An open page holds its Web Lock for its whole
  life, and Chrome may keep a page holding a lock out of its back/forward cache, so returning to a
  thread could load the app again rather than restore it. Nothing is lost either way, since a
  restored page asks for its lock again and a reloaded one takes up its copy. The headless Chromium
  the browser tests use never caches a page at all, so this waits for a check in desktop Chrome or
  Edge (DevTools, Application, Back/forward cache) during device acceptance.
- **A discarded draft's uploads**, when the page's own save that may have landed did land first, go
  only when they expire: the discard is refused, and the page's emptied words end the draft by a
  save, which removes nothing the page did not remove.
- **An upload removed from a draft** whose page goes before the save without it lands is left on the
  server, and expires as any pending upload does.
- **A keepalive skipped on `pagehide`** because the save the hidden page started carries every
  change already may itself be cut off as a browser freezes the page. The copy on the device keeps
  the words, and other devices see them once this browser next starts and its retry saves them.
- **A copy kept as its send was on its way**, for a tab that closed before the answer, meets a draft
  another device wrote after the send landed, and before this browser opens again, as any copy does:
  the sent words come back as an offer, which the operator answers as for any other copy.
