import {
  type DraftDiscard,
  type DraftKeys,
  type DraftKeysQuery,
  type DraftReadQuery,
  type DraftStanding,
  draftBytes,
  isEmptyNewThreadDraft,
  isEmptyThreadDraft,
  maxDraftBytes,
  maxListed,
  type NewThreadDraft,
  type NewThreadDraftRead,
  type NewThreadDraftSave,
  newThreadDraft,
  type Scope,
  type ThreadDraft,
  type ThreadDraftRead,
  type ThreadDraftSave,
  threadDraft,
} from "@wayfarerlabs/agention-api";
import type { Database } from "../database/database.ts";
import { invalidInput } from "../errors.ts";
import { authorizeScope, type Identity } from "../identity.ts";
import {
  checkRevision,
  type DraftKey,
  draftRow,
  spendSend,
  standingOf,
  writeDraft,
} from "./draft-rows.ts";
import type { Store } from "./store.ts";
import {
  authorizeSession,
  authorizeThread,
  type SessionTarget,
  type ThreadTarget,
} from "./threads.ts";

// The operator's drafts, which only the web UI reads and writes: a reply's
// draft for each thread, and a new thread's for each session, each the
// identity's own. A draft is saved whole at the revision it builds on, and a
// save or discard at any other revision is refused as conflict. An empty
// draft is no draft: saving one ends the draft, as a discard does, and both
// move the key on to a new revision even where no draft was live, so a save
// at the revision before, arriving after, is refused (writeDraft). Nothing
// here is recorded in the audit log, since a draft changes nothing anyone else
// sees; the writes that send one are, as ever.

// What each kind of draft is: its schema, which reads it back, since what the
// database holds crossed from an earlier run, and when it is empty.
interface Kind<D> {
  schema: { parse(value: unknown): D };
  isEmpty(draft: D): boolean;
}

const threadKind: Kind<ThreadDraft> = { schema: threadDraft, isEmpty: isEmptyThreadDraft };
const newThreadKind: Kind<NewThreadDraft> = {
  schema: newThreadDraft,
  isEmpty: isEmptyNewThreadDraft,
};

// The key a target names, authorized for the identity with the scope a read
// or a change requires, so an unknown or unreachable thread or session is
// not_found.
type Locate = (db: Database, identity: Identity, scope: Scope, now: number) => DraftKey;

const threadKey =
  (target: ThreadTarget): Locate =>
  (db, identity, scope, now) => ({
    thread: authorizeThread(db, identity, scope, target.id, now).id,
  });
const sessionKey =
  (target: SessionTarget): Locate =>
  (db, identity, scope, now) => ({
    session: authorizeSession(db, identity, scope, target, now),
  });

function read<D>(
  store: Store,
  identity: Identity,
  locate: Locate,
  kind: Kind<D>,
  { known }: DraftReadQuery,
): DraftStanding & { ended_by?: string; draft?: D } {
  const { db } = store;
  return db.readTransaction(() => {
    const key = locate(db, identity, "drafts:read", store.clock());
    const row = draftRow(db, identity.actor, key);
    const standing = standingOf(row);
    if (row?.ended_by != null) {
      return { ...standing, ended_by: row.ended_by };
    }
    if (row?.content == null || known === row.revision) {
      return standing;
    }
    // A stored draft always reads: a release that changes the schema ships a
    // migration of the drafts it holds, as saved views do.
    return { ...standing, draft: kind.schema.parse(JSON.parse(row.content)) };
  });
}

function save<D>(
  store: Store,
  identity: Identity,
  locate: Locate,
  kind: Kind<D>,
  input: { revision: number; draft: D; pending_sends?: string[] | undefined },
): DraftStanding {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    const key = locate(db, identity, "drafts:write", now);
    const row = draftRow(db, identity.actor, key);
    checkRevision(row, input.revision);
    for (const requestId of input.pending_sends ?? []) {
      spendSend(db, identity.actor, requestId);
    }
    if (kind.isEmpty(input.draft)) {
      return writeDraft(db, identity.actor, key, row, null, now);
    }
    if (draftBytes(input.draft) > maxDraftBytes) {
      throw invalidInput("draft", `is larger than the ${maxDraftBytes} bytes a draft holds`);
    }
    return writeDraft(db, identity.actor, key, row, JSON.stringify(input.draft), now);
  });
}

function discard(
  store: Store,
  identity: Identity,
  locate: Locate,
  { revision }: DraftDiscard,
): DraftStanding {
  const { db } = store;
  return db.transaction(() => {
    const now = store.clock();
    const key = locate(db, identity, "drafts:write", now);
    const row = draftRow(db, identity.actor, key);
    checkRevision(row, revision);
    return writeDraft(db, identity.actor, key, row, null, now);
  });
}

export const readThreadDraft = (
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  query: DraftReadQuery,
): ThreadDraftRead => read(store, identity, threadKey(target), threadKind, query);

export const saveThreadDraft = (
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  input: ThreadDraftSave,
): DraftStanding => save(store, identity, threadKey(target), threadKind, input);

export const discardThreadDraft = (
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  input: DraftDiscard,
): DraftStanding => discard(store, identity, threadKey(target), input);

export const readNewThreadDraft = (
  store: Store,
  identity: Identity,
  target: SessionTarget,
  query: DraftReadQuery,
): NewThreadDraftRead => read(store, identity, sessionKey(target), newThreadKind, query);

export const saveNewThreadDraft = (
  store: Store,
  identity: Identity,
  target: SessionTarget,
  input: NewThreadDraftSave,
): DraftStanding => save(store, identity, sessionKey(target), newThreadKind, input);

export const discardNewThreadDraft = (
  store: Store,
  identity: Identity,
  target: SessionTarget,
  input: DraftDiscard,
): DraftStanding => discard(store, identity, sessionKey(target), input);

// listDrafts lists the keys of the identity's live drafts, latest first, at
// most maxListed of each kind, saying when it left any out; or, given threads
// or sessions (draftKeysQuery), which of those have one, all of them.
export function listDrafts(
  store: Store,
  identity: Identity,
  query: DraftKeysQuery = {},
): DraftKeys {
  const { db } = store;
  return db.readTransaction(() => {
    authorizeScope(db, identity, "drafts:read", store.clock());
    if (query.thread !== undefined || query.session !== undefined) {
      return lookUpDrafts(db, identity.actor, query);
    }
    const threads = db
      .prepare(
        `SELECT thread_id AS id FROM drafts
         WHERE actor_id = ? AND thread_id IS NOT NULL AND content IS NOT NULL
         ORDER BY updated_at DESC, drafts.id DESC LIMIT ?`,
      )
      .all(identity.actor, maxListed + 1) as { id: number }[];
    const sessions = db
      .prepare(
        `SELECT a.name AS agent, s.name AS session FROM drafts d
         JOIN sessions s ON s.id = d.session_id JOIN agents a ON a.id = s.agent_id
         WHERE d.actor_id = ? AND d.content IS NOT NULL
         ORDER BY d.updated_at DESC, d.id DESC LIMIT ?`,
      )
      .all(identity.actor, maxListed + 1) as { agent: string; session: string }[];
    return {
      threads: threads.slice(0, maxListed).map((row) => row.id),
      sessions: sessions.slice(0, maxListed).map(({ agent, session }) => ({ agent, session })),
      truncated: threads.length > maxListed || sessions.length > maxListed,
    };
  });
}

// lookUpDrafts answers which of the threads and sessions a query names have
// a live draft of the actor's, in no particular order.
function lookUpDrafts(db: Database, actor: number, query: DraftKeysQuery): DraftKeys {
  const ids = query.thread ?? [];
  const threads =
    ids.length === 0
      ? []
      : (db
          .prepare(
            `SELECT thread_id AS id FROM drafts
             WHERE actor_id = ? AND content IS NOT NULL
               AND thread_id IN (${ids.map(() => "?").join(", ")})`,
          )
          .all(actor, ...ids) as { id: number }[]);
  const session = db.prepare(
    `SELECT 1 FROM drafts d
     JOIN sessions s ON s.id = d.session_id JOIN agents a ON a.id = s.agent_id
     WHERE d.actor_id = ? AND d.content IS NOT NULL AND a.name = ? AND s.name = ?`,
  );
  const sessions = (query.session ?? []).flatMap((path) => {
    const [agent = "", name = ""] = path.split("/");
    return session.get(actor, agent, name) === undefined ? [] : [{ agent, session: name }];
  });
  return { threads: threads.map((row) => row.id), sessions, truncated: false };
}
