import {
  type MessageSendInput,
  type Ask,
  type DraftStanding,
  type Answer,
  type Attachment,
  carriesAPart,
  generalApi,
  generalApiAddedIn,
  maxAnswers,
  maxListedAsks,
  pageLimit,
  parseTimestamp,
  type Reference,
  type Scope,
  type ThreadCreateInput,
  type ThreadGetQuery,
  type ThreadGetResult,
  type Withdrawal,
  type WriteResult,
  type WriteStatus,
  type WebWriteResult,
} from "@wayfarerlabs/agention-api";
import { randomUUID } from "node:crypto";
import type { LoggedStatus, MessageEntry, ThreadRef } from "../audit/actions.ts";
import { recordAudit } from "../audit/record.ts";
import type { Database } from "../database/database.ts";
import { ApiError, invalidInput, notAllowed, notFound } from "../errors.ts";
import {
  authorize,
  type Identity,
  type Method,
  seesAskTypes,
  seesSnoozes,
  seesTests,
} from "../identity.ts";
import {
  checkAttachments,
  insertAttachments,
  type ResolvedAttachment,
  threadFileTotals,
} from "./attachments.ts";
import { insertLinks, type MessageLinks, threadLinks } from "./code-links.ts";
import { findOperator, resolveSession, sessionActorId } from "./directory.ts";
import { writeDigest } from "./digest.ts";
import { checkUnspent, type DraftKey, draftRow, endDraft, standingOf } from "./draft-rows.ts";
import { clearsNotified } from "./notified.ts";
import { checkStateGiven, checkWriteStatus, statusOnWrite } from "./sessions.ts";
import type { AgentMessage, Store } from "./store.ts";
import {
  marksOf,
  participantsOf,
  readMessages,
  readThread,
  type StoredReference,
  testThread,
  viewingOf,
} from "./thread-reads.ts";

// Store operations take inputs their schema has already parsed, so bounds and
// shape are checked before any transaction opens. Each write reads the clock
// and authorizes inside its transaction, then runs its checks in a fixed
// order: replay of a request id, roles, staleness, then the rules that depend
// on the thread's messages, the files it attaches last. A write that lands
// then applies what it says of its session's status (statusOnWrite), in the
// same transaction, so a write that fails changes no status. A replay changes
// nothing: the write it repeats applied its status with it.

export interface SessionTarget {
  agent: string;
  session: string;
}

// A thread, by its number across the system, its id.
export interface ThreadTarget {
  id: number;
}

// The messages a stale write returns, at most a default page; a writer that
// missed more is stale again on its next attempt and sees the rest.
const missedLimit = pageLimit.parse(undefined);

// checkSeenThrough refuses a write stating the latest message its writer saw
// of a thread when the thread holds a later one, as stale, carrying the
// messages missed as the writer reads them, and one stating a message beyond
// its latest as invalid.
export function checkSeenThrough(
  db: Database,
  identity: Identity,
  thread: StoredThread,
  seenThrough: number,
): void {
  if (seenThrough > thread.last_seq) {
    throw invalidInput("seen_through", "is beyond the thread's latest message");
  }
  if (seenThrough < thread.last_seq) {
    throw new ApiError("stale", "other messages landed after the latest one you saw", {
      missed: readMessages(db, thread.id, seenThrough, missedLimit, seesAskTypes(identity)),
    });
  }
}

// authorizeSession resolves a session target and authorizes the identity for
// it with the scope the operation requires, so an unknown session and someone
// else's look the same.
export function authorizeSession(
  db: Database,
  identity: Identity,
  scope: Scope,
  target: SessionTarget,
  now: number,
  field?: string,
): number {
  const sessionId = resolveSession(db, target.agent, target.session);
  return authorize(db, identity, scope, sessionId, now, field);
}

// A thread as the store reads it to act on it, with its session's names.
// number is the thread's number within its session, which counts from 1 in
// each session. Nothing either API answers or accepts carries it: a thread is
// named by its id. The store keeps it for what has always recorded it, a
// message's stored references to threads of its session (storedReferences,
// answeredReferences) and a write's digest (writeDigest).
// Old format (agention#218): store/old-format.ts reads it too. test is 1 for
// a test thread (testThread).
export interface StoredThread {
  id: number;
  session_id: number;
  number: number;
  requester_actor_id: number;
  audience_actor_id: number;
  last_seq: number;
  agent: string;
  session: string;
  test: number;
}

// authorizeThread reads a thread by its id with its session, and authorizes
// the identity for that session with the scope the operation requires, before
// anything reads the thread's content. An unknown id and another session's
// thread both fail as not_found, naming field when the thread is one of
// several, so trying numbers tells a caller nothing about other sessions. A
// test thread fails the same way for every identity that does not see test
// threads (seesTests), the operator's above all, so nothing tells them one
// exists.
export function authorizeThread(
  db: Database,
  identity: Identity,
  scope: Scope,
  id: number,
  now: number,
  field?: string,
): StoredThread {
  const thread = db.one<StoredThread>(
    `SELECT t.id, t.session_id, t.number, t.requester_actor_id, t.audience_actor_id,
       t.last_seq, a.name AS agent, s.name AS session, ${testThread("t")} AS test
     FROM threads t JOIN sessions s ON s.id = t.session_id JOIN agents a ON a.id = s.agent_id
     WHERE t.id = ?`,
    id,
  );
  authorize(db, identity, scope, thread?.session_id, now, field);
  if (thread === undefined || (thread.test === 1 && !seesTests(identity))) {
    throw notFound(field);
  }
  return thread;
}

// threadRef names a stored thread for an audit event.
export function threadRef(thread: StoredThread): ThreadRef {
  return { id: thread.id, agent: thread.agent, session: thread.session };
}

// Who writes a message: its actor, the registration behind a session's
// message or a test message, and the method of the credential it was written
// with.
export interface Writer {
  actor: number;
  registrationId: number | null;
  method: Method;
}

// writerOf is the writer of a message an identity writes.
function writerOf(identity: Identity): Writer {
  return {
    actor: identity.actor,
    registrationId:
      identity.credential.kind === "registration" ? identity.credential.registrationId : null,
    method: identity.method,
  };
}

// Replay: an earlier message by the same actor with the same request id is the
// same write when its digest matches, and a conflict otherwise. The same write
// answers with its original result, which names only that message.
function replayed(
  db: Database,
  actor: number,
  requestId: string,
  digest: Uint8Array,
): WriteResult | undefined {
  const prior = db.one<{ seq: number; digest: Uint8Array; thread_id: number }>(
    `SELECT m.seq, m.digest, m.thread_id
     FROM messages m WHERE m.actor_id = ? AND m.request_id = ?`,
    actor,
    requestId,
  );
  if (prior === undefined) {
    return undefined;
  }
  if (!Buffer.from(prior.digest).equals(digest)) {
    throw new ApiError(
      "request_id_conflict",
      "this request id was already used for a different write",
      { field: "request_id" },
    );
  }
  return { thread_id: prior.thread_id, seq: prior.seq };
}

// The parts a message carries, its references as it stores them.
interface Parts extends MessageLinks {
  text?: string | undefined;
  detail?: string | undefined;
  references?: StoredReference[] | undefined;
  attachments?: Attachment[] | undefined;
  asks?: Ask[] | undefined;
  answers?: Answer[] | undefined;
  withdrawals?: Withdrawal[] | undefined;
  topic?: string | undefined;
  settles?: true | undefined;
  replaces?: number | undefined;
}

// raiseReadMark moves an actor's read cursor on a thread forward to through;
// it never moves back. Reading through the message that last notified the
// operator clears its mark, so the thread's next agent message notifies
// again, even once it is marked unread, and closes its notification on the
// operator's devices once the transaction commits (notified.ts); only the
// operator's marks hold one.
export function raiseReadMark(store: Store, actor: number, threadId: number, through: number) {
  clearsNotified(store, actor, threadId, "read_seq", through);
  store.db
    .prepare(
      `INSERT INTO thread_marks (actor_id, thread_id, read_seq) VALUES (?, ?, ?)
     ON CONFLICT (actor_id, thread_id) DO UPDATE SET read_seq = max(read_seq, excluded.read_seq)`,
    )
    .run(actor, threadId, through);
}

// keepArchived moves an actor's archive mark on a thread to its own new
// message when the thread was archived for it, so writing keeps a thread
// archived. A thread is archived while the mark reaches its latest message,
// which before this one was seq - 1.
function keepArchived(db: Database, actor: number, threadId: number, seq: number) {
  db.prepare(
    `UPDATE thread_marks SET archived_seq = :seq
     WHERE actor_id = :actor AND thread_id = :thread AND archived_seq > 0
       AND archived_seq = :seq - 1`,
  ).run({ seq, actor, thread: threadId });
}

// What a write's transaction did: appended a message to a thread, or found
// the request already written and appended nothing, answering its first
// result, and, for a write the web UI sent from a draft, where that draft
// stands after it.
type Written = { sessionId: number; result: WriteResult; draft?: DraftStanding } & (
  { appended: false } | { appended: true; threadId: number }
);

// The draft a web UI write was sent from: the revision the page held, if any.
// The write ends the draft while it is still that revision, in its own
// transaction, keeping the write's request id on it, so a page closed as it
// sends leaves no sent words behind as a draft; a newer revision is a draft
// written elsewhere since, and stays. A replay ends nothing. Either way the
// write answers where the draft stands. A write whose words a save kept as
// the draft in its place lands only stating the current revision
// (checkUnspent). The revision is no part of the write: a retry stating
// another is the same write.
export interface Drafted {
  revision: number | undefined;
}

// draftAfter says where a write's draft stands, ending it when the write
// appended.
function draftAfter(
  db: Database,
  identity: Identity,
  key: DraftKey,
  requestId: string,
  drafted: Drafted | undefined,
  appended: boolean,
  now: number,
): { draft?: DraftStanding } {
  if (drafted === undefined) {
    return {};
  }
  return {
    draft: appended
      ? endDraft(db, identity.actor, key, drafted.revision, requestId, now)
      : standingOf(draftRow(db, identity.actor, key)),
  };
}

// withDraft gives a drafted write's answer: its result and where its draft
// stands.
function withDraft(outcome: Written): WebWriteResult {
  if (outcome.draft === undefined) {
    throw new Error("a drafted write answers where its draft stands");
  }
  return { ...outcome.result, draft: outcome.draft };
}

// afterWrite runs once a write that appended a message has committed: it
// wakes the session's long polls and, for an agent's message, the check of
// whether its thread now notifies the operator. A replay appended nothing,
// and the operator's own writes, through a browser or an API key, never
// notify.
function afterWrite(store: Store, identity: Identity, sessionId: number, message: AgentMessage) {
  store.notifier.notify(sessionId);
  if (identity.credential.kind === "registration") {
    store.afterAgentMessage(message);
  }
}

// appendMessage writes a message at the thread's next sequence and the
// session's next position, whether it settles the thread, with its asks,
// numbered on from the thread's highest, its answers, its withdrawals, its
// pull requests and branches, and its attachments, which marks each file it
// names attached, and raises the writer's read cursor to how far they read,
// readThrough, or else through the message itself. Answering reads the asks
// answered, so a readThrough short of a message whose asks the write answers
// or declines reads through that message all the same. Either way the
// message is never unread to its writer, since unread counts only the other
// party's messages (thread-reads.ts). A writer for whom the thread is
// archived keeps it archived. Its caller's transaction holds it all, so a
// message and its rows land together or not at all.
export function appendMessage(
  store: Store,
  thread: { id: number; session_id: number },
  seq: number,
  writer: Writer,
  write: {
    requestId: string;
    digest: Uint8Array;
    parts: Parts;
    attachments: ResolvedAttachment[];
    now: number;
    readThrough?: number | undefined;
  },
): number[] {
  const { db } = store;
  const { parts } = write;
  const asked: number[] = [];
  const { last_pos: position } = db.mustOne<{ last_pos: number }>(
    "UPDATE sessions SET last_pos = last_pos + 1 WHERE id = ? RETURNING last_pos",
    thread.session_id,
  );
  db.prepare(
    `INSERT INTO messages (thread_id, seq, session_id, session_pos, actor_id, registration_id,
       method, created_at, request_id, digest, text, detail, message_references, replaces_seq,
       topic, settles)
     VALUES (:thread_id, :seq, :session_id, :session_pos, :actor_id, :registration_id,
       :method, :created_at, :request_id, :digest, :text, :detail, :message_references,
       :replaces_seq, :topic, :settles)`,
  ).run({
    thread_id: thread.id,
    seq,
    session_id: thread.session_id,
    session_pos: position,
    actor_id: writer.actor,
    registration_id: writer.registrationId,
    method: writer.method,
    created_at: write.now,
    request_id: write.requestId,
    digest: write.digest,
    text: parts.text ?? null,
    detail: parts.detail ?? null,
    message_references: parts.references === undefined ? null : JSON.stringify(parts.references),
    replaces_seq: parts.replaces ?? null,
    topic: parts.topic ?? null,
    settles: Number(parts.settles === true),
  });
  if (parts.asks !== undefined) {
    const { highest } = db.mustOne<{ highest: number }>(
      "SELECT COALESCE(MAX(number), 0) AS highest FROM asks WHERE thread_id = ?",
      thread.id,
    );
    const insert = db.prepare(
      `INSERT INTO asks (thread_id, number, seq, question, suggestions, multiple, type, impact,
         priority, effort, answer_by, fallback)
       VALUES (:thread_id, :number, :seq, :question, :suggestions, :multiple, :type, :impact,
         :priority, :effort, :answer_by, :fallback)`,
    );
    parts.asks.forEach((ask, index) => {
      asked.push(highest + index + 1);
      insert.run({
        thread_id: thread.id,
        number: highest + index + 1,
        seq,
        question: ask.question,
        suggestions: JSON.stringify(ask.suggestions),
        multiple: Number(ask.multiple),
        type: ask.type ?? "decision",
        impact: ask.impact,
        priority: ask.priority,
        effort: ask.effort ?? null,
        answer_by: ask.answer_by === undefined ? null : parseTimestamp(ask.answer_by),
        fallback: ask.fallback ?? null,
      });
    });
  }
  if (parts.answers !== undefined) {
    const insert = db.prepare(
      `INSERT INTO answers (thread_id, seq, ask, declined, picks, text)
       VALUES (:thread_id, :seq, :ask, :declined, :picks, :text)`,
    );
    for (const answer of parts.answers) {
      insert.run({
        thread_id: thread.id,
        seq,
        ask: answer.ask,
        declined: Number(answer.declined),
        picks: answer.picks === undefined ? null : JSON.stringify(answer.picks),
        text: answer.text ?? null,
      });
    }
  }
  if (parts.withdrawals !== undefined) {
    const insert = db.prepare(
      `INSERT INTO withdrawals (thread_id, seq, ask, reason) VALUES (:thread_id, :seq, :ask, :reason)`,
    );
    for (const withdrawal of parts.withdrawals) {
      insert.run({ thread_id: thread.id, seq, ask: withdrawal.ask, reason: withdrawal.reason });
    }
  }
  insertLinks(db, thread.id, seq, parts);
  insertAttachments(db, thread.id, seq, write.attachments);
  db.prepare("UPDATE threads SET last_seq = ? WHERE id = ?").run(seq, thread.id);
  const readTo =
    write.readThrough === undefined
      ? seq
      : Math.max(write.readThrough, answeredThrough(db, thread.id, parts));
  // A write that reads nothing leaves its writer's marks as they were.
  if (readTo > 0) {
    raiseReadMark(store, writer.actor, thread.id, readTo);
  }
  keepArchived(db, writer.actor, thread.id, seq);
  return asked;
}

// readingStated gives how far a message that reads only what it states reads
// the thread, undefined for through itself, as appendMessage takes it: nothing
// when it states nothing, and through itself when it states all its writer has
// seen, which a write that is not stale has as the thread's latest message, so
// its writer has read everything before it.
function readingStated(readThrough: number | undefined, seenThrough: number): number | undefined {
  return readThrough === seenThrough ? undefined : (readThrough ?? 0);
}

// answeredThrough gives the latest message carrying an ask the parts answer
// or decline, or 0 when they answer none. checkParts found each ask, and
// every such message is at most the write's seen_through, which a write that
// is not stale states as the thread's latest.
function answeredThrough(db: Database, threadId: number, parts: Parts): number {
  const asks = (parts.answers ?? []).map((answer) => answer.ask);
  if (asks.length === 0) {
    return 0;
  }
  const { through } = db.mustOne<{ through: number }>(
    `SELECT MAX(seq) AS through FROM asks
     WHERE thread_id = ? AND number IN (${asks.map(() => "?").join(", ")})`,
    threadId,
    ...asks,
  );
  return through;
}

// messageEntry describes a message a write appended, for its audit event:
// the numbers of the asks it put, answered, declined and withdrew, the files
// it carries, what it replaces, whether it settles the thread, and the status
// the write logged.
export function messageEntry(
  thread: ThreadRef,
  seq: number,
  parts: Pick<Parts, "answers" | "withdrawals" | "replaces" | "settles">,
  asked: number[],
  attachments: ResolvedAttachment[],
  status: LoggedStatus | null,
): MessageEntry {
  const answers = parts.answers ?? [];
  return {
    thread,
    seq,
    asks: asked,
    answers: answers.filter((answer) => !answer.declined).map((answer) => answer.ask),
    declined: answers.filter((answer) => answer.declined).map((answer) => answer.ask),
    withdrawals: (parts.withdrawals ?? []).map((withdrawal) => withdrawal.ask),
    files: attachments.map((attachment) => attachment.fileId),
    replaces: parts.replaces ?? null,
    settles: parts.settles === true,
    status,
  };
}

// storedReferences turns a write's references into the form its message
// stores and its digest hashes, refusing a reference to a thread that is not
// in the session, unknown or another session's alike, and to a test thread,
// which no message names, since the operator reads every message of a thread
// that is not one and never sees a test thread. A stored reference
// names a thread by its number within the session, under thread, as every
// message has stored one, so one stored form serves old and new messages
// alike, and a write retried with its request id hashes as it first did.
function storedReferences(
  db: Database,
  identity: Identity,
  sessionId: number,
  references: Reference[] | undefined,
): StoredReference[] | undefined {
  return references?.map(({ thread_id: id, ...reference }, index) => {
    if (id === undefined) {
      return reference;
    }
    const field = `references.${index}.thread_id`;
    const row = db.one<{ number: number; test: number }>(
      `SELECT number, ${testThread("t")} AS test FROM threads t WHERE id = ? AND session_id = ?`,
      id,
      sessionId,
    );
    if (row?.test === 1 && seesTests(identity)) {
      throw invalidInput(field, "names a test thread, which no message may reference");
    }
    if (row === undefined || row.test === 1) {
      throw invalidInput(field, "names no thread in this session");
    }
    return { ...reference, thread: row.number };
  });
}

interface StoredMessage {
  seq: number;
  actor_id: number;
  live: number;
}

function findMessage(db: Database, threadId: number, seq: number): StoredMessage | undefined {
  return db.one<StoredMessage>(
    `SELECT m.seq, m.actor_id,
       EXISTS (SELECT 1 FROM live_messages l WHERE l.thread_id = m.thread_id AND l.seq = m.seq)
         AS live
     FROM messages m WHERE m.thread_id = ? AND m.seq = ?`,
    threadId,
    seq,
  );
}

interface StoredAsk {
  number: number;
  suggestions: string;
  multiple: number;
  live: number;
  open: number;
}

function findAsk(db: Database, threadId: number, number: number): StoredAsk | undefined {
  return db.one<StoredAsk>(
    `SELECT a.number, a.suggestions, a.multiple,
       EXISTS (SELECT 1 FROM live_messages l WHERE l.thread_id = a.thread_id AND l.seq = a.seq)
         AS live,
       EXISTS (SELECT 1 FROM open_asks o WHERE o.thread_id = a.thread_id AND o.number = a.number)
         AS open
     FROM asks a WHERE a.thread_id = ? AND a.number = ?`,
    threadId,
    number,
  );
}

// checkAskTypes refuses an ask stating a type from a request stating a version
// of the general API from before types, whose server would ignore it
// (generalApiAddedIn).
function checkAskTypes(identity: Identity, asks: readonly Ask[] | undefined): void {
  const typed = asks?.findIndex((ask) => ask.type !== undefined) ?? -1;
  if (typed !== -1 && !seesAskTypes(identity)) {
    throw invalidInput(
      `asks.${typed}.type`,
      `is new in version ${generalApiAddedIn.askTypes} of the general API; ` +
        "state that version to give an ask a type",
    );
  }
}

// numbered names asks by number in a sentence: "ask 3", "asks 3 and 4".
function numbered(asks: number[]): string {
  const last = asks.at(-1);
  return asks.length === 1 ? `ask ${last}` : `asks ${asks.slice(0, -1).join(", ")} and ${last}`;
}

// checkParts applies the rules that depend on the thread's messages: what a
// message replaces, what it answers and withdraws, and what it references.
function checkParts(db: Database, thread: StoredThread, actor: number, parts: Parts): void {
  let answeredAgain: number[] = [];
  let withdrawnAgain: number[] = [];
  let stillOpen: number[] = [];
  if (parts.replaces !== undefined) {
    const replaced = findMessage(db, thread.id, parts.replaces);
    if (replaced === undefined) {
      throw invalidInput("replaces", "names no message in this thread");
    }
    if (replaced.actor_id !== actor) {
      throw notAllowed("replaces", "only a message's author replaces it");
    }
    if (replaced.live !== 1) {
      throw invalidInput("replaces", "names a message another message already replaced");
    }
    answeredAgain = db
      .all<{ ask: number }>(
        `SELECT n.ask FROM answers n
         JOIN asks a ON a.thread_id = n.thread_id AND a.number = n.ask
         JOIN live_messages l ON l.thread_id = a.thread_id AND l.seq = a.seq
         WHERE n.thread_id = ? AND n.seq = ? ORDER BY n.ask`,
        thread.id,
        parts.replaces,
      )
      .map((row) => row.ask);
    withdrawnAgain = db
      .all<{ ask: number }>(
        "SELECT ask FROM withdrawals WHERE thread_id = ? AND seq = ? ORDER BY ask",
        thread.id,
        parts.replaces,
      )
      .map((row) => row.ask);
    stillOpen = db
      .all<{ number: number }>(
        "SELECT number FROM open_asks WHERE thread_id = ? AND seq = ? ORDER BY number",
        thread.id,
        parts.replaces,
      )
      .map((row) => row.number);
  }

  // Each answer names an open ask, except that a replacement answers again
  // every ask the message it replaces answered that is still live: an answer
  // is changed, never retracted. One to an ask its requester since revised
  // or retracted goes with the message it rode in. A replacement may answer
  // open asks besides.
  const answers = parts.answers ?? [];
  for (const number of answeredAgain) {
    if (!answers.some((answer) => answer.ask === number)) {
      throw invalidInput(
        "answers",
        `replaces a message that answered ask ${number}, so it must answer it again`,
      );
    }
  }
  answers.forEach((answer, index) => {
    const field = `answers.${index}`;
    const asked = findAsk(db, thread.id, answer.ask);
    if (asked !== undefined && asked.live !== 1) {
      throw invalidInput(`${field}.ask`, "names an ask its requester since revised or retracted");
    }
    if (asked === undefined || (asked.open !== 1 && !answeredAgain.includes(answer.ask))) {
      throw invalidInput(`${field}.ask`, "names no open ask in this thread");
    }
    checkAnswer(answer, asked, field);
  });

  // Each withdrawal names an open ask, the replaced message's own included,
  // except that a replacement withdraws again every ask the message it
  // replaces withdrew, with the same reason or a new one, whether or not the
  // ask's own message is still live: a withdrawal is never undone, and the
  // thread's status counts an ask a live message withdraws.
  const withdrawals = parts.withdrawals ?? [];
  const missing = withdrawnAgain.filter(
    (number) => !withdrawals.some((withdrawal) => withdrawal.ask === number),
  );
  if (missing.length > 0) {
    throw invalidInput(
      "withdrawals",
      `replaces a message that withdrew ${numbered(missing)}, so it must withdraw ` +
        `${missing.length === 1 ? "it" : "them"} again`,
    );
  }
  withdrawals.forEach((withdrawal, index) => {
    if (withdrawnAgain.includes(withdrawal.ask)) {
      return;
    }
    if (findAsk(db, thread.id, withdrawal.ask)?.open !== 1) {
      throw invalidInput(`withdrawals.${index}.ask`, "names no open ask in this thread");
    }
  });

  // A replacement of a message holding open asks asks each again or
  // withdraws it by name, so none is dropped unexplained: its asks and its
  // withdrawals of those asks number at least as many as it holds open. Its
  // asks are numbered anew, so the count is what can be checked.
  const withdrawnHere = withdrawals.filter((withdrawal) => stillOpen.includes(withdrawal.ask));
  if ((parts.asks?.length ?? 0) + withdrawnHere.length < stillOpen.length) {
    throw invalidInput(
      "asks",
      stillOpen.length === 1
        ? `replaces a message holding open ${numbered(stillOpen)}, so it must ask it again or ` +
            "withdraw it"
        : `replaces a message holding open ${numbered(stillOpen)}, so its asks and its ` +
            `withdrawals of them must number at least ${stillOpen.length}, asking each again ` +
            "or withdrawing it",
    );
  }
}

// checkNothingWaiting refuses a settling message that leaves an ask of the
// thread open, since a Settled thread waits on no one. It runs once the
// message is written, so what the message itself answers, declines,
// withdraws, or asks again by replacing is counted by the view every other
// reader uses, and the refusal rolls the message back with the transaction.
// It names the asks, the first maxListedAsks of them, since a thread may hold
// many more, and says what the writer can do: the requester withdraws them,
// and the audience answers or declines them.
function checkNothingWaiting(db: Database, threadId: number, requester: boolean): void {
  const open = db
    .all<{ number: number }>(
      "SELECT number FROM open_asks WHERE thread_id = ? ORDER BY number LIMIT ?",
      threadId,
      maxListedAsks + 1,
    )
    .map((row) => row.number);
  if (open.length === 0) {
    return;
  }
  const named = open.slice(0, maxListedAsks);
  const asks = open.length > maxListedAsks ? `${numbered(named)}, among others,` : numbered(named);
  const them = open.length === 1 ? "it" : "them";
  throw invalidInput(
    "settles",
    `${asks} ${open.length === 1 ? "is" : "are"} open; ` +
      `${requester ? `withdraw ${them}` : `answer or decline ${them}`}, in this message or before`,
  );
}

// checkAnswer fits an answer to its ask: picks that are distinct and among
// the ask's suggested answers, none on an ask that suggests none, and at most
// one on an ask that allows a single answer. The audience's words go beside
// any picks as notes, or are the whole answer without them. A decline fits
// every ask.
function checkAnswer(answer: Answer, asked: StoredAsk, field: string): void {
  const { picks } = answer;
  if (picks === undefined) {
    return;
  }
  const offered = (JSON.parse(asked.suggestions) as unknown[]).length;
  if (offered === 0) {
    throw invalidInput(`${field}.picks`, "the ask suggests no answers; answer in your own words");
  }
  if (new Set(picks).size !== picks.length) {
    throw invalidInput(`${field}.picks`, "picks the same suggested answer twice");
  }
  if (picks.some((pick) => pick >= offered)) {
    throw invalidInput(`${field}.picks`, "picks an answer the ask does not suggest");
  }
  if (asked.multiple !== 1 && picks.length > 1) {
    throw invalidInput(`${field}.picks`, "picks several answers, but the ask allows only one");
  }
}

// The parties of a thread, by their actors.
interface Roles {
  requester: number;
  audience: number;
}

// addThread starts a thread in a session with its first message, for either
// party that starts threads. Inside the transaction, once the request is
// authorized and is no replay of an earlier one, roles decides who the
// requester and the audience are, and throws notAllowed for an identity that
// may not start this thread. The thread takes the session's next number, its
// first message raises the writer's read mark through it, and the session's
// long polls wake once it commits. The status the input reports is part of
// the write, its digest included.
function addThread(
  store: Store,
  identity: Identity,
  target: SessionTarget,
  operation: { digest: string; action: "createThread" | "startThread" },
  input: Omit<Parts, "references"> &
    WriteStatus & { request_id: string; title: string; references?: Reference[] | undefined },
  roles: (db: Database, sessionId: number) => Roles,
  drafted?: Drafted,
): Written {
  const { db } = store;
  const {
    request_id: requestId,
    title,
    state,
    outcome: stoppedWith,
    note,
    references,
    ...given
  } = input;
  checkAskTypes(identity, input.asks);
  const report = { state, outcome: stoppedWith, note };
  const outcome = db.transaction((): Written => {
    const now = store.clock();
    const sessionId = authorizeSession(db, identity, "threads:write", target, now);
    const parts: Parts = {
      ...given,
      references: storedReferences(db, identity, sessionId, references),
    };
    const digest = writeDigest(
      operation.digest,
      { session: sessionId },
      { title, ...parts, ...report },
    );
    const prior = replayed(db, identity.actor, requestId, digest);
    if (prior !== undefined) {
      return {
        sessionId,
        appended: false,
        result: prior,
        ...draftAfter(db, identity, { session: sessionId }, requestId, drafted, false, now),
      };
    }
    if (drafted !== undefined) {
      checkUnspent(db, identity.actor, { session: sessionId }, requestId, drafted.revision);
    }
    checkWriteStatus(db, identity, sessionId, report);
    checkStateGiven(db, identity, sessionId, report);
    const { requester, audience } = roles(db, sessionId);
    const attachments = checkAttachments(
      db,
      { sessionId, replaced: undefined, actor: identity.actor, now },
      parts.attachments,
    );
    const { number } = db.mustOne<{ number: number }>(
      "SELECT COALESCE(MAX(number), 0) + 1 AS number FROM threads WHERE session_id = ?",
      sessionId,
    );
    const { id } = db.mustOne<{ id: number }>(
      `INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
         created_at, last_seq)
       VALUES (?, ?, ?, ?, ?, ?, 1) RETURNING id`,
      sessionId,
      number,
      requester,
      audience,
      title,
      now,
    );
    const asked = appendMessage(store, { id, session_id: sessionId }, 1, writerOf(identity), {
      requestId,
      digest,
      parts,
      attachments,
      now,
    });
    const status = statusOnWrite(db, identity, sessionId, report, now);
    const session = { id: sessionId, agent: target.agent, session: target.session };
    const thread = { ...session, id };
    recordAudit(store, now, { kind: "identity", identity }, operation.action, {
      session,
      thread,
      message: messageEntry(thread, 1, parts, asked, attachments, status),
    });
    return {
      sessionId,
      threadId: id,
      appended: true,
      result: { thread_id: id, seq: 1 },
      ...draftAfter(db, identity, { session: sessionId }, requestId, drafted, true, now),
    };
  });
  if (outcome.appended) {
    afterWrite(store, identity, outcome.sessionId, { threadId: outcome.threadId, seq: 1 });
  }
  return outcome;
}

// createThread starts a thread in the session the identity is acting as, with
// its first message: the session is the requester and the operator the
// audience.
export function createThread(
  store: Store,
  identity: Identity,
  target: SessionTarget,
  input: ThreadCreateInput,
): WriteResult {
  const operation = { digest: "thread_create", action: "createThread" } as const;
  return addThread(store, identity, target, operation, input, (db, sessionId) => {
    if (identity.actor !== sessionActorId(db, sessionId)) {
      throw notAllowed(undefined, "only a session starts threads, and only in itself");
    }
    const operator = findOperator(db);
    if (operator === undefined) {
      throw new Error("an agent holds a credential, but no operator exists");
    }
    return { requester: identity.actor, audience: operator.actorId };
  }).result;
}

// startThread starts a thread on a session for the operator, with their first
// message, which needs a part, as a reply does: the session stays the
// requester and the operator the audience, so the operator writes what the
// session reads as their words and replies to, and the requester's parts, asks
// and a topic, never come from them, nor does a status, which only the session
// reports. The thread starts whether or not the session is there to read it.
export function startThread(
  store: Store,
  identity: Identity,
  target: SessionTarget,
  input: ThreadCreateInput,
): WriteResult {
  return addOperatorThread(store, identity, target, input).result;
}

// startDraftedThread starts a thread as startThread does, from the session's
// new thread draft at the revision the web UI held, which it ends (Drafted).
export function startDraftedThread(
  store: Store,
  identity: Identity,
  target: SessionTarget,
  input: ThreadCreateInput,
  drafted: Drafted,
): WebWriteResult {
  return withDraft(addOperatorThread(store, identity, target, input, drafted));
}

function addOperatorThread(
  store: Store,
  identity: Identity,
  target: SessionTarget,
  input: ThreadCreateInput,
  drafted?: Drafted,
): Written {
  const operation = { digest: "thread_start", action: "startThread" } as const;
  return addThread(
    store,
    identity,
    target,
    operation,
    input,
    (db, sessionId) => {
      if (identity.actor !== findOperator(db)?.actorId) {
        throw notAllowed(undefined, "only the operator starts threads on a session");
      }
      if (input.asks !== undefined) {
        throw notAllowed("asks", "only the requester asks");
      }
      if (input.topic !== undefined) {
        throw notAllowed("topic", "only the requester sets the topic");
      }
      // With asks and a topic refused, the parts left are the ones named here.
      if (!carriesAPart(input)) {
        throw invalidInput(
          undefined,
          "a thread's first message needs text, references, pull requests, branches, or attachments",
        );
      }
      return { requester: sessionActorId(db, sessionId), audience: identity.actor };
    },
    drafted,
  );
}

// sendMessage appends a message to a thread, with what it reports of its
// session's status, which only the session itself may send.
export function sendMessage(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  input: MessageSendInput,
): WriteResult {
  return writeMessage(store, identity, target, input).result;
}

// sendDraftedMessage appends the operator's message as sendMessage does, from
// the thread's draft at the revision the web UI held, which it ends (Drafted).
export function sendDraftedMessage(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  input: MessageSendInput,
  drafted: Drafted,
): WebWriteResult {
  return withDraft(writeMessage(store, identity, target, input, drafted));
}

// writeMessage appends a message, and, for a write sent from a draft, ends
// the draft (Drafted). read_through is new in version 13 of the general API,
// and refused from a request stating an older one, whose server would ignore
// it and read the thread through the new message. From the version with
// acknowledgments on, a message without it raises no mark but for the asks it
// answers, so a client that writes says nothing of what it has handled; an
// older version's, and the web UI's, still reads through itself.
// readingStated gives how far such a message reads.
function writeMessage(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  input: MessageSendInput,
  drafted?: Drafted,
): Written {
  const { db } = store;
  const {
    seen_through: seenThrough,
    read_through: readThrough,
    request_id: requestId,
    state,
    outcome: stoppedWith,
    note,
    references,
    ...given
  } = input;
  if (
    readThrough !== undefined &&
    (identity.origin.generalApiVersion ?? generalApi.version) < generalApiAddedIn.readThrough
  ) {
    throw invalidInput(
      "read_through",
      `is new in version ${generalApiAddedIn.readThrough} of the general API; ` +
        "state that version to read the thread only as far as given",
    );
  }
  checkAskTypes(identity, input.asks);
  const statesReading =
    (identity.origin.generalApiVersion ?? 0) >= generalApiAddedIn.acknowledgments;
  const report = { state, outcome: stoppedWith, note };
  const outcome = db.transaction((): Written => {
    const now = store.clock();
    const thread = authorizeThread(db, identity, "threads:write", target.id, now);
    const sessionId = thread.session_id;
    const parts: Parts = {
      ...given,
      references: storedReferences(db, identity, sessionId, references),
    };
    const digest = writeDigest(
      "message_send",
      { session: sessionId, thread: thread.number },
      { ...parts, ...report },
    );
    const prior = replayed(db, identity.actor, requestId, digest);
    if (prior !== undefined) {
      return {
        sessionId,
        appended: false,
        result: prior,
        ...draftAfter(db, identity, { thread: thread.id }, requestId, drafted, false, now),
      };
    }
    if (drafted !== undefined) {
      checkUnspent(db, identity.actor, { thread: thread.id }, requestId, drafted.revision);
    }

    // Roles, which depend on who the actor is, not on the thread's messages.
    // A test thread's audience is its session's test actor, which no one
    // writes as: the server delivers its messages (test-messages.ts).
    if (thread.test === 1) {
      throw notAllowed(undefined, "a test thread holds only the test messages you schedule");
    }
    const requester = identity.actor === thread.requester_actor_id;
    const audience = identity.actor === thread.audience_actor_id;
    if (!requester && !audience) {
      throw notAllowed(undefined, "only the thread's requester and audience write to it");
    }
    if (parts.asks !== undefined && !requester) {
      throw notAllowed("asks", "only the requester asks");
    }
    if (parts.topic !== undefined && !requester) {
      throw notAllowed("topic", "only the requester sets the topic");
    }
    if (parts.answers !== undefined && !audience) {
      throw notAllowed("answers", "only the audience answers");
    }
    if (parts.withdrawals !== undefined && !requester) {
      throw notAllowed("withdrawals", "only the requester withdraws asks");
    }
    checkWriteStatus(db, identity, sessionId, report);

    // Staleness, before the message rules, so a write another message
    // overtook always fails as stale and its writer sees what it missed.
    checkSeenThrough(db, identity, thread, seenThrough);
    checkStateGiven(db, identity, sessionId, report);
    if (readThrough !== undefined && readThrough > seenThrough) {
      throw invalidInput("read_through", "is beyond seen_through, the latest message you saw");
    }

    checkParts(db, thread, identity.actor, parts);
    const attachments = checkAttachments(
      db,
      {
        sessionId: thread.session_id,
        replaced:
          parts.replaces === undefined ? undefined : { threadId: thread.id, seq: parts.replaces },
        actor: identity.actor,
        now,
      },
      parts.attachments,
    );
    const seq = thread.last_seq + 1;
    const asked = appendMessage(store, thread, seq, writerOf(identity), {
      requestId,
      digest,
      parts,
      attachments,
      now,
      readThrough: statesReading ? readingStated(readThrough, seenThrough) : readThrough,
    });
    if (parts.settles === true) {
      checkNothingWaiting(db, thread.id, requester);
    }
    const status = statusOnWrite(db, identity, sessionId, report, now);
    const ref = threadRef(thread);
    recordAudit(store, now, { kind: "identity", identity }, "sendMessage", {
      thread: ref,
      message: messageEntry(ref, seq, parts, asked, attachments, status),
    });
    return {
      sessionId,
      threadId: thread.id,
      appended: true,
      result: { thread_id: thread.id, seq },
      ...draftAfter(db, identity, { thread: thread.id }, requestId, drafted, true, now),
    };
  });
  if (outcome.appended) {
    afterWrite(store, identity, outcome.sessionId, {
      threadId: outcome.threadId,
      seq: outcome.result.seq,
    });
  }
  return outcome;
}

// declineAsks appends messages from the identity declining the asks given,
// in their order, at most maxAnswers to a message as any message holds, so
// each stays one its author can replace, and returns the last one's
// sequence, with each message's and the asks it declines. Its one caller, the
// operator's action on many threads (thread-actions.ts), holds the
// transaction and guarantees what sendMessage
// would check: it found the thread through an authorized session, the
// identity is the thread's audience, which the operator always is, each ask
// is open to it, and nothing is newer than the message it acts through, so
// the declines answer only what the operator saw. It writes no status, which
// only a session's own writes report or infer. Each message takes a request
// id the server makes, as ADR 0001 records.
export function declineAsks(
  store: Store,
  identity: Identity,
  thread: StoredThread,
  asks: readonly number[],
  now: number,
): { seq: number; messages: { seq: number; declined: number[] }[] } {
  let seq = thread.last_seq;
  const messages: { seq: number; declined: number[] }[] = [];
  for (let start = 0; start < asks.length; start += maxAnswers) {
    const declined = asks.slice(start, start + maxAnswers);
    const parts: Parts = {
      answers: declined.map((ask) => ({ ask, declined: true })),
    };
    const digest = writeDigest(
      "message_send",
      { session: thread.session_id, thread: thread.number },
      parts,
    );
    seq += 1;
    appendMessage(store, thread, seq, writerOf(identity), {
      requestId: `bulk-${randomUUID()}`,
      digest,
      parts,
      attachments: [],
      now,
    });
    messages.push({ seq, declined });
  }
  return { seq, messages };
}

// getThread reads a thread, a page of its messages, both parties' read
// cursors, the caller's own marks, the totals of the thread's files and the
// roll-up of the pull requests and branches its live messages name.
export function getThread(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  query: ThreadGetQuery,
): ThreadGetResult {
  const { db } = store;
  return db.readTransaction(() => {
    const now = store.clock();
    const stored = authorizeThread(db, identity, "threads:read", target.id, now);
    return {
      thread: readThread(store, stored.id, viewingOf(store, identity, now), now),
      messages: readMessages(db, stored.id, query.after, query.limit, seesAskTypes(identity)),
      participants: participantsOf(db, stored, seesSnoozes(identity)),
      marks: marksOf(db, identity.actor, stored.id),
      files: threadFileTotals(db, stored.id),
      ...threadLinks(db, stored.id),
    };
  });
}
