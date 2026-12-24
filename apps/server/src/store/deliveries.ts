import {
  type DeliveriesQuery,
  type DeliveriesResult,
  maxDeliveredBytes,
  type Message,
} from "@wayfarerlabs/agention-api";
import type { Database } from "../database/database.ts";
import {
  authorizeScope,
  type Identity,
  requireDeliveries,
  seesAskTypes,
  sessionScope,
} from "../identity.ts";
import { type Channel, everySession } from "./notifier.ts";
import type { Store } from "./store.ts";
import { reached } from "./thread-filters.ts";
import {
  readMessages,
  summariesOf,
  testThread,
  type ThreadRow,
  threadsSeen,
  viewingOf,
} from "./thread-reads.ts";
import { authorizeThread } from "./threads.ts";
import { longPoll } from "./wait.ts";

// Deliveries answer a client the same waiting messages each time, until it
// says it has handled them (acknowledge in marks.ts). Answering changes
// nothing, so a client that crashes, or loses the answer, is given them again.
//
// A message waits when it is live, another actor's, and past the caller's
// mark in its thread: for an API key, the key's own acknowledgments, and only
// past the position it started at; for a session, its read mark, or its
// archive mark when that is further, as unread counts it. A message that is
// replaced or the caller's own never waits, so a thread holding nothing else
// wakes no one.

// markOf gives how far the caller is done with each thread t: the row that
// holds its mark, joined as mark, the mark itself, and the position, in
// message_positions, at or before which no message waits.
function markOf(db: Database, identity: Identity) {
  if (identity.credential.kind !== "api_key") {
    return {
      row: "thread_marks mark ON mark.actor_id = :viewer AND mark.thread_id = t.id",
      through: "max(COALESCE(mark.read_seq, 0), COALESCE(mark.archived_seq, 0))",
      parameters: { start: 0 },
    };
  }
  const key = identity.credential.id;
  const { start_pos: start } = db.mustOne<{ start_pos: number }>(
    "SELECT start_pos FROM api_keys WHERE id = ?",
    key,
  );
  return {
    row: "api_key_acks mark ON mark.key_id = :key AND mark.thread_id = t.id",
    through: "COALESCE(mark.seq, 0)",
    parameters: { start, key },
  };
}

// waitingFor finds the first messages, up to limit, that wait for the caller,
// on one thread when named, in the order of their positions. It goes thread
// by thread, and the CROSS JOINs hold that order: a thread whose latest message
// is not past the start, or not past the mark, is passed over by those alone.
// In the others it walks the positions past the mark in their index, about
// 0.1 ms for each 1,000, which for a key that has acknowledged nothing there is
// the thread's whole history, and reads a message only once its position is
// past the start. The unary plus keeps the planner on that index rather than on
// every position past the start.
function waitingFor(
  db: Database,
  identity: Identity,
  threadId: number | undefined,
  limit: number,
): { thread_id: number; seq: number }[] {
  const mark = markOf(db, identity);
  return db.all(
    `SELECT l.thread_id, l.seq
     FROM threads t
     CROSS JOIN message_positions latest
       ON latest.thread_id = t.id AND latest.seq = t.last_seq AND latest.pos > :start
     LEFT JOIN ${mark.row}
     CROSS JOIN message_positions p
       ON p.thread_id = t.id AND p.seq > ${mark.through} AND +p.pos > :start
     CROSS JOIN live_messages l ON l.thread_id = p.thread_id AND l.seq = p.seq
     WHERE t.last_seq > ${mark.through} AND ${reached} ${threadId === undefined ? "" : "AND t.id = :thread"}
       AND l.actor_id <> :viewer
       AND (NOT ${testThread("t")} OR t.requester_actor_id = :viewer)
     ORDER BY p.pos LIMIT :limit`,
    {
      ...mark.parameters,
      ...sessionScope(identity),
      ...(threadId === undefined ? {} : { thread: threadId }),
      viewer: identity.actor,
      limit,
    },
  );
}

// readDeliveries reads what waits for the caller, the oldest messages across
// threads first, up to limit of them and maxDeliveredBytes but always one,
// under their threads, each with the last of its messages as its ack, and
// whether more wait. The answer holds the first of them in one order, which
// each thread's sequences follow, so an ack covers no waiting message the
// bounds left out.
function readDeliveries(
  store: Store,
  identity: Identity,
  query: DeliveriesQuery,
  now: number,
): DeliveriesResult {
  const { db } = store;
  const found = waitingFor(db, identity, query.thread_id, query.limit + 1);
  if (found.length === 0) {
    return { threads: [], more: false };
  }
  const held = new Map<number, { messages: Message[]; ack: number }>();
  let count = 0;
  let bytes = 0;
  // Each message is read as it is taken, so no more than one is read past the
  // bound.
  for (const { thread_id: id, seq } of found.slice(0, query.limit)) {
    const read = readMessages(db, id, seq - 1, 1, seesAskTypes(identity));
    bytes += Buffer.byteLength(JSON.stringify(read));
    if (count > 0 && bytes > maxDeliveredBytes) {
      break;
    }
    held.set(id, { messages: [...(held.get(id)?.messages ?? []), ...read], ack: seq });
    count += 1;
  }
  const rows = db.all<ThreadRow>(
    `${threadsSeen("t.id IN (SELECT value FROM json_each(:ids))")} SELECT * FROM seen`,
    { ids: JSON.stringify([...held.keys()]), ...viewingOf(store, identity, now) },
  );
  const threads = new Map(summariesOf(db, rows, now).map((thread) => [thread.id, thread]));
  return {
    threads: [...held].flatMap(([id, delivery]) => {
      const thread = threads.get(id);
      return thread === undefined ? [] : [{ ...thread, ...delivery }];
    }),
    more: count < found.length,
  };
}

// channelOf is where the notifications of the caller's messages arrive: its
// session's for a session, and every session's for a key.
function channelOf(identity: Identity): Channel {
  const { sessions } = identity.grants;
  const [only] = sessions === "all" || sessions.length > 1 ? [] : sessions;
  return only ?? everySession;
}

// deliver is a client's long poll for its deliveries, one for an API key over
// every session and for a session over its own threads. Every poll authorizes,
// the thread a query names included, so one out of reach is refused rather than
// never answered.
export async function deliver(
  store: Store,
  identity: Identity,
  query: DeliveriesQuery,
  signal?: AbortSignal,
): Promise<DeliveriesResult> {
  const { db } = store;
  const channel = channelOf(identity);
  return longPoll(
    store,
    query.wait,
    () =>
      db.readTransaction(() => {
        const now = store.clock();
        const expiresAt = authorizeScope(db, identity, "threads:read", now);
        requireDeliveries(identity);
        if (query.thread_id !== undefined) {
          authorizeThread(db, identity, "threads:read", query.thread_id, now, "thread_id");
        }
        return { result: readDeliveries(store, identity, query, now), channel, expiresAt };
      }),
    signal,
  );
}
