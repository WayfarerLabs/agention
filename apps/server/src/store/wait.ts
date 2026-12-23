import {
  generalApiAddedIn,
  type OperatorWaitQuery,
  type OperatorWaitResult,
  type WaitQuery,
  type WaitResult,
} from "@wayfarerlabs/agention-api";
import { performance } from "node:perf_hooks";
import { invalidInput } from "../errors.ts";
import { authorizeScope, type Identity, sessionScope, speaksAcknowledgments } from "../identity.ts";
import { type Channel, everySession } from "./notifier.ts";
import { decodeCursor, encodeCursor } from "./opaque-cursors.ts";
import type { Store } from "./store.ts";
import { inSession, reached } from "./thread-filters.ts";
import {
  latestPosition,
  pageOf,
  summariesOf,
  type ThreadRow,
  threadsSeen,
  viewingOf,
} from "./thread-reads.ts";
import { authorizeSession, type SessionTarget } from "./threads.ts";

// latestUnread is the sequence of the latest message of a thread of seen that
// waits for the viewer: live, another actor's, and past the viewer's marks, as
// unread counts them, or null with none.
const latestUnread = `(
  SELECT l.seq FROM live_messages l
  WHERE l.thread_id = seen.id AND l.actor_id <> :viewer
    AND l.seq > max(seen.read_seq, seen.archived_seq)
  ORDER BY l.seq DESC LIMIT 1
)`;

// pollThreads reads, in one transaction, the session's threads whose latest
// unread message is past `since`, the oldest such message first, and the
// position the result covers: that message of the last thread returned when the
// page is full, else the session's latest position. Going by that message, not
// the thread's latest, the session's own message in a thread it left unread
// wakes no wait. A version of the general API from before acknowledgments, whose
// writes read what they follow, goes by the thread's latest, as its server did.
// Passing the position back waits only for newer messages, so an agent that
// leaves a thread unread is not woken for it again, and a full page continues
// with the threads it left out. A since beyond the session's latest position is
// not one this session gave out, so it counts as none and everything unread is
// delivered again rather than silently skipped. Its test threads are among them
// when the identity sees them (seesTests).
export function pollThreads(
  store: Store,
  identity: Identity,
  target: SessionTarget,
  since: number,
  limit: number,
): { sessionId: number; result: WaitResult } {
  const { db } = store;
  return db.readTransaction(() => {
    const now = store.clock();
    const sessionId = authorizeSession(db, identity, "threads:read", target, now);
    const { last_pos: latest } = db.mustOne<{ last_pos: number }>(
      "SELECT last_pos FROM sessions WHERE id = ?",
      sessionId,
    );
    const waited = speaksAcknowledgments(identity) ? latestUnread : "seen.last_seq";
    // A thread's latest message is never before its latest unread one, so
    // latest_pos passes over most threads before the rest of them is read.
    const rows = db.all<ThreadRow & { position: number }>(
      `${threadsSeen(inSession(identity), undefined, "th.latest_pos > :since")}
       SELECT seen.*, m.session_pos AS position FROM seen
       JOIN messages m ON m.thread_id = seen.id AND m.seq = ${waited}
       WHERE seen.unread > 0 AND m.session_pos > :since
       ORDER BY m.session_pos LIMIT :limit`,
      {
        session_id: sessionId,
        since: since > latest ? 0 : since,
        limit: limit + 1,
        ...viewingOf(store, identity, now),
      },
    );
    const page = pageOf(rows, limit);
    const last = page.rows.at(-1);
    const covered = page.more && last !== undefined ? last.position : latest;
    return {
      sessionId,
      result: {
        threads: summariesOf(db, page.rows, now),
        since: encodeCursor("since", [covered]),
      },
    };
  });
}

// What one poll of a long poll found: the answer as it stands, the channel
// whose notification may change it, and when the credential it was
// authorized with expires, if it does.
interface Polled<R> {
  result: R;
  channel: Channel;
  expiresAt?: number | undefined;
}

// longPoll runs a long poll of waitSeconds. It answers at once when poll finds
// threads; otherwise it waits on poll's channel and polls again after each
// notification there, until threads appear, the wait ends or signal aborts.
// It also polls again once the credential expires, so an expiry ends the wait
// as a revocation does. Every poll authorizes, so a credential revoked while
// waiting ends the wait with its refusal as soon as revocation wakes it.
export async function longPoll<R extends { threads: readonly unknown[] }>(
  store: Store,
  waitSeconds: number,
  poll: () => Polled<R>,
  signal: AbortSignal | undefined,
): Promise<R> {
  const deadline = performance.now() + waitSeconds * 1000;
  for (;;) {
    const { result, channel, expiresAt } = poll();
    const remaining = deadline - performance.now();
    if (result.threads.length > 0 || remaining <= 0 || signal?.aborted) {
      return result;
    }
    const untilExpiry = expiresAt === undefined ? Infinity : expiresAt - store.clock();
    const outcome = await store.notifier.wait(channel, Math.min(remaining, untilExpiry), signal);
    if (outcome === "aborted" || (outcome === "timeout" && untilExpiry >= remaining)) {
      return result;
    }
  }
}

// waitForThreads is an agent's long poll on its own session, over
// pollThreads, woken by the session's notifications.
export async function waitForThreads(
  store: Store,
  identity: Identity,
  target: SessionTarget,
  query: WaitQuery,
  signal?: AbortSignal,
): Promise<WaitResult> {
  const [since] =
    query.since === undefined
      ? [0]
      : (decodeCursor("since", query.since, ["number"], "since") as [number]);
  return longPoll(
    store,
    query.wait,
    () => {
      const { sessionId, result } = pollThreads(store, identity, target, since, query.limit);
      return { result, channel: sessionId };
    },
    signal,
  );
}

// The list name of the cursor the wait across sessions gives out, so a
// session's own since is never taken for one.
const everySessionSince = "every_session_since";

// pollEverySession reads, in one transaction, the threads of every session the
// identity reaches that hold messages the viewer has not read and whose latest
// message is past since, oldest activity first, as a session's wait did before
// version 14. Here since is a position among every session's messages at once,
// from message_positions. The position the result covers is that of the last
// thread's latest message when the page is full, else the latest message's
// outside a test thread (latestPosition), and a since beyond the latest counts
// as none, as pollThreads counts its own. It answers too when the credential
// expires.
export function pollEverySession(
  store: Store,
  identity: Identity,
  since: number,
  limit: number,
): { result: OperatorWaitResult; expiresAt: number | undefined } {
  const { db } = store;
  return db.readTransaction(() => {
    const now = store.clock();
    const expiresAt = authorizeScope(db, identity, "threads:read", now);
    const latest = latestPosition(db);
    // Positions only grow, so a thread holds a message past since exactly when
    // its latest message is past it, and the scope reads only the newer ones.
    const rows = db.all<ThreadRow & { position: number }>(
      `${threadsSeen(
        `${reached} AND t.id IN (SELECT thread_id FROM message_positions WHERE pos > :since)`,
      )}
       SELECT seen.*, p.pos AS position FROM seen
       JOIN message_positions p ON p.thread_id = seen.id AND p.seq = seen.last_seq
       WHERE seen.unread > 0
       ORDER BY p.pos LIMIT :limit`,
      {
        since: since > latest ? 0 : since,
        limit: limit + 1,
        ...sessionScope(identity),
        ...viewingOf(store, identity, now),
      },
    );
    const page = pageOf(rows, limit);
    const last = page.rows.at(-1);
    const covered = page.more && last !== undefined ? last.position : latest;
    return {
      result: {
        threads: summariesOf(db, page.rows, now),
        since: encodeCursor(everySessionSince, [covered]),
      },
      expiresAt,
    };
  });
}

// checkReadMarkWait refuses the wait across sessions to an API key stating a
// version of the general API with deliveries: this wait goes by the operator's
// read mark, so it would lose the key what the operator read first. A key that
// is no longer live, or lacks the scope, is refused as that first. It is asked
// before the wait takes one of its credential's places.
export function checkReadMarkWait(store: Store, identity: Identity): void {
  if (identity.method !== "api_key" || !speaksAcknowledgments(identity)) {
    return;
  }
  store.db.readTransaction(() => authorizeScope(store.db, identity, "threads:read", store.clock()));
  throw invalidInput(
    undefined,
    `an API key waits at GET /api/deliveries from version ${generalApiAddedIn.acknowledgments} ` +
      "of the general API on, and acknowledges what it is given at POST /api/acks",
  );
}

// waitForEverySession is the operator's long poll across every session, over
// pollEverySession, woken by every session's notifications and by the end of
// a credential that reaches them all. Its caller asks checkReadMarkWait first.
export async function waitForEverySession(
  store: Store,
  identity: Identity,
  query: OperatorWaitQuery,
  signal?: AbortSignal,
): Promise<OperatorWaitResult> {
  const [since] =
    query.since === undefined
      ? [0]
      : (decodeCursor(everySessionSince, query.since, ["number"], "since") as [number]);
  return longPoll(
    store,
    query.wait,
    () => ({ ...pollEverySession(store, identity, since, query.limit), channel: everySession }),
    signal,
  );
}
