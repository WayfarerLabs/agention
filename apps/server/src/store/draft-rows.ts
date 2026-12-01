import type { DraftStanding } from "@wayfarerlabs/agention-api";
import type { Database } from "../database/database.ts";
import { ApiError } from "../errors.ts";

// A draft's rows: one for each key, a thread or a session, of an actor. The
// row stays once written, its content null once the draft ended, so its
// revision only rises and none is given twice (the drafts table's triggers
// hold it). The caller's transaction holds each of these.

// A draft's key: a thread's reply, or a session's new thread.
export type DraftKey = { thread: number } | { session: number };

interface DraftRow {
  id: number;
  content: string | null;
  ended_by: string | null;
  revision: number;
}

const keyColumn = (key: DraftKey) => ("thread" in key ? "thread_id" : "session_id");
const keyValue = (key: DraftKey) => ("thread" in key ? key.thread : key.session);

// draftRow reads a key's row, if it has one.
export function draftRow(db: Database, actor: number, key: DraftKey): DraftRow | undefined {
  return db
    .prepare(
      `SELECT id, content, ended_by, revision FROM drafts WHERE actor_id = ? AND ${keyColumn(key)} = ?`,
    )
    .get(actor, keyValue(key)) as DraftRow | undefined;
}

// standingOf says where a key's draft stands: at revision 0, not live, when
// it was never written.
export function standingOf(row: DraftRow | undefined): DraftStanding {
  return { revision: row?.revision ?? 0, live: row !== undefined && row.content !== null };
}

// checkRevision refuses a change stated at a revision that is no longer the
// key's current one, so a page holding an older copy never overwrites a newer
// draft: it reads the draft again.
export function checkRevision(row: DraftRow | undefined, revision: number): void {
  if (revision !== (row?.revision ?? 0)) {
    throw new ApiError("conflict", "the draft changed since this revision: read it again", {
      field: "revision",
    });
  }
}

// writeDraft writes a key's content, or null to end it, at the revision one
// past its current one, always: ending a draft that is not live, or a key
// that never had one, still moves it on to a new revision, ended, so a save
// stated at the revision before, perhaps sent before this write and arriving
// after it, is refused rather than bringing words back.
export function writeDraft(
  db: Database,
  actor: number,
  key: DraftKey,
  row: DraftRow | undefined,
  content: string | null,
  now: number,
): DraftStanding {
  if (row === undefined) {
    db.prepare(
      `INSERT INTO drafts (actor_id, ${keyColumn(key)}, content, revision, updated_at)
       VALUES (?, ?, ?, 1, ?)`,
    ).run(actor, keyValue(key), content, now);
    return { revision: 1, live: content !== null };
  }
  // Content clears the write that sent the draft; an end of a draft already
  // ended keeps it, since that write still ended it.
  db.prepare(
    `UPDATE drafts SET content = ?, ended_by = CASE WHEN ? IS NULL THEN ended_by END,
       revision = ?, updated_at = ? WHERE id = ?`,
  ).run(content, content, row.revision + 1, now, row.id);
  return { revision: row.revision + 1, live: content !== null };
}

// endDraft ends a key's draft as a write that sends it does: at the revision
// the write states, and not otherwise, since a newer revision is a draft
// written elsewhere since. The key always moves on to the next revision,
// ended, even where no draft was live, as when the page sent before its first
// save, keeping the write's request id, so a copy the page kept as the send
// went is known to have been sent by the draft ending with that write's id.
// It answers where the draft stands after.
export function endDraft(
  db: Database,
  actor: number,
  key: DraftKey,
  revision: number | undefined,
  requestId: string,
  now: number,
): DraftStanding {
  const row = draftRow(db, actor, key);
  if (revision === undefined || (row?.revision ?? 0) !== revision) {
    return standingOf(row);
  }
  if (row === undefined) {
    db.prepare(
      `INSERT INTO drafts (actor_id, ${keyColumn(key)}, content, ended_by, revision, updated_at)
       VALUES (?, ?, NULL, ?, 1, ?)`,
    ).run(actor, keyValue(key), requestId, now);
    return { revision: 1, live: false };
  }
  db.prepare(
    "UPDATE drafts SET content = NULL, ended_by = ?, revision = ?, updated_at = ? WHERE id = ?",
  ).run(requestId, row.revision + 1, now, row.id);
  return { revision: row.revision + 1, live: false };
}

// spendSend records that a save kept a send's words as a draft in its place,
// the send not having landed as far as the page knew (checkUnspent).
export function spendSend(db: Database, actor: number, requestId: string): void {
  db.prepare("INSERT OR IGNORE INTO draft_spent_sends (actor_id, request_id) VALUES (?, ?)").run(
    actor,
    requestId,
  );
}

// checkUnspent refuses a send from a draft whose words a save has since kept
// as the draft in its place, stating a revision older than the draft's: had
// it landed then, the words would be both sent and a draft. Stating the
// current revision, as the page that saved them does when it sends them
// again, it lands and ends the draft as any send does.
export function checkUnspent(
  db: Database,
  actor: number,
  key: DraftKey,
  requestId: string,
  revision: number | undefined,
): void {
  const spent = db
    .prepare("SELECT 1 FROM draft_spent_sends WHERE actor_id = ? AND request_id = ?")
    .get(actor, requestId);
  if (spent !== undefined && revision !== (draftRow(db, actor, key)?.revision ?? 0)) {
    throw new ApiError(
      "conflict",
      "this send's words were saved as a draft that has changed since: send again",
      {
        field: "draft_revision",
      },
    );
  }
}
