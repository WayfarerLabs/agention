# 14. Drafts live on the server

Date: 2026-11-30

## Status

Accepted. The web UI no longer reads the drafts browsers kept before the server did, whose 30 days
are over.

## Context

The web UI kept the operator's drafts in each browser's local storage: a reply's text and details,
under the thread's number, for 30 days. The operator works across devices, a laptop and a phone at
least, and a reply begun on one could not be finished on the other. Everything else a reply holds,
the answers staged on an ask's card, the files attached, **Settle the thread**, was not kept at all,
so leaving the page lost it. Two tabs of one thread overwrote each other's draft silently, the one
typed last standing. A browser that refuses storage, as a private window may, kept nothing.

Keeping drafts on the server raises questions local storage never did: who can read them, what the
audit log records of them, how two devices writing one draft avoid losing words, and what happens to
the drafts browsers already hold.

## Decision

- **The server keeps one draft per thread, and one per session for a new thread,** for the operator,
  in a table of its own. A draft is the whole of what the composer or the new-thread sheet holds, as
  one JSON document the API's schema checks, bounded at 1 MiB. Files join a draft once their upload
  finishes, so leaving the page keeps them.
- **Revisions keep two writers from overwriting each other.** Each save states the revision it
  builds on, and one that is not current is refused as a conflict, which the page meets with one
  offer: load the other draft, or keep its own. A draft that ends, sent or discarded, keeps its row
  with no content, so its revision is never reused and a stale save cannot bring sent words back.
  This holds for drafts browsers kept before: they move to the server as copies on revision 0, which
  only a key that never had a draft takes without asking.
- **Sending ends the draft in the same transaction,** when the web UI's write states the revision it
  holds, so a message that landed never leaves its draft behind on another device, and a newer draft
  written elsewhere meanwhile survives.
- **Drafts are the browser session's alone.** Their operations are general operations under
  `drafts:read` and `drafts:write`, scopes no key may hold, which the authorization policy keeps to
  a passkey's sign-in, as managing keys and Settings are; no API key or agent can read or write a
  draft, and an agent sees nothing of one until it is sent. The operator's thread list can narrow to
  threads with a draft, which says only that one exists.
- **Saving a draft records no audit event.** It changes nothing anyone else sees, and saves come
  every few seconds while the operator types; the message a draft becomes is recorded as any is.
- **The browser keeps a copy only until the server confirms it,** so words written offline, or as
  the page closes, are not lost, and every copy is retried whatever page is open. Signing out
  forgets those copies.

## Consequences

- A reply, and a new thread, can be started on one device and finished on another, with everything
  they hold, and a draft on an archived thread is found through the list's Draft filter.
- Drafts are in the database and so in every backup, which holds what the operator was still
  writing. That is one more reason backups are private files.
- The server stores one row per thread or session the operator ever drafted for, including ended
  drafts' empty rows, which the sweep leaves; at one row per key this stays small.
- An upload a draft holds still expires as any pending upload does, and the page then shows it
  expired. Keeping uploads for drafts longer would need its own bound on the space they take.
- Saving is a request every few seconds while the operator types, which spends no rate budget and
  records nothing, and the page reads its draft on focus and every ten seconds to learn of changes
  elsewhere.
- A page from before drafts moved to the server can stay open and keep writing a draft in the
  browser, so the reader of those drafts stays until the first release more than 30 days after the
  one that moved them, in a module of its own that release removes whole. Drafts kept under the
  per-session key shape go earlier, with the rest of that format
  ([ADR 0010](0010-threads-numbered-across-the-system.md)), since they first move to the thread's
  number.
