import {
  generalApi,
  generalApiAddedIn,
  type MatchingThreadActionInput,
  maxActionThreads,
  type ThreadAction,
  type ThreadActionInput,
  type ThreadActionResult,
} from "@wayfarerlabs/agention-api";
import type { ArchivedThread, MessageEntry } from "../audit/actions.ts";
import { recordAudit } from "../audit/record.ts";
import type { Database } from "../database/database.ts";
import { ApiError, invalidInput } from "../errors.ts";
import { authorizeScope, type Identity } from "../identity.ts";
import { archiveFound, checkThrough, lowerReadMark, openAsksThrough } from "./marks.ts";
import type { Store } from "./store.ts";
import { checkFiltersVersion, matchingThreads } from "./thread-filters.ts";
import { readAsOf } from "./thread-lists.ts";
import {
  authorizeThread,
  declineAsks,
  messageEntry,
  raiseReadMark,
  type StoredThread,
  threadRef,
} from "./threads.ts";

// The operator's actions on many threads at once: marking them read or
// unread, archiving them, and declining their asks first. Each call is one
// transaction, so its threads are acted on together or, when any is refused,
// none is. Each thread is acted on through one message: on threads named one
// by one, the latest the list showed; on the threads matching filters, the
// latest at or before the list's as_of. Nothing newer is acted on, so marks
// leave newer messages unread, and declining, which writes a message, is
// done only on a thread with nothing newer, so it answers only asks the
// operator could see. Those declines are the one write that states no
// latest-seen and carries a request id the server makes, the exception ADR
// 0001 records; the sessions written to wake once the call commits.

type Target = ThreadActionInput["threads"][number];
type Named = ThreadActionResult["acted"][number];

// What a call is acting with: the store and its database inside the call's
// transaction, the caller, the time, what it has done so far, and the
// sessions its declines wrote to.
interface Acting {
  store: Store;
  db: Database;
  identity: Identity;
  now: number;
  done: ThreadActionResult;
  written: Set<number>;
  // What the call archived and declined, for its audit event.
  archived: ArchivedThread[];
  declines: MessageEntry[];
}

// archiveAndRead archives a thread through a message, keeping out a thread
// holding an ask open to the caller at or before it, and marks the thread it
// archives read through that message too.
function archiveAndRead(acting: Acting, thread: StoredThread, named: Named, through: number): void {
  const { store, identity, done } = acting;
  const outcome = archiveFound(store, identity, thread, through);
  if ("openAsks" in outcome) {
    done.kept.push({ ...named, open_asks: outcome.openAsks });
    return;
  }
  raiseReadMark(store, identity.actor, thread.id, through);
  done.acted.push(named);
  acting.archived.push({ thread: threadRef(thread), through });
}

// unreadFrom finds the message marking a thread unread starts from: the
// latest live message of another party at or before through, if any.
function unreadFrom(
  db: Database,
  identity: Identity,
  thread: StoredThread,
  through: number,
): number | undefined {
  const { from } = db.mustOne<{ from: number | null }>(
    `SELECT max(seq) AS "from" FROM live_messages
     WHERE thread_id = ? AND seq <= ? AND actor_id <> ?`,
    thread.id,
    through,
    identity.actor,
  );
  return from ?? undefined;
}

// actOn does the action to one thread. field names the thread in errors,
// when the caller named it.
function actOn(acting: Acting, action: ThreadAction, target: Target, field?: string): void {
  const { store, db, identity, now, done } = acting;
  const thread = authorizeThread(db, identity, "threads:write", target.thread_id, now, field);
  checkThrough(thread, target.through, field);
  const named = { thread_id: thread.id };
  switch (action) {
    case "read":
      raiseReadMark(store, identity.actor, thread.id, target.through);
      done.acted.push(named);
      return;
    case "unread": {
      const from = unreadFrom(db, identity, thread, target.through);
      if (from !== undefined) {
        lowerReadMark(db, identity.actor, thread.id, from);
        done.acted.push(named);
      }
      return;
    }
    case "read_and_archive":
      archiveAndRead(acting, thread, named, target.through);
      return;
    case "decline_read_and_archive": {
      const asks = openAsksThrough(db, identity, thread, target.through);
      if (asks.length === 0) {
        archiveAndRead(acting, thread, named, target.through);
        return;
      }
      // A message the caller has not seen could change what it would
      // decline, and writing would read it, so the thread stays as it is.
      if (thread.last_seq > target.through) {
        done.kept.push({ ...named, open_asks: asks });
        return;
      }
      const { seq, messages } = declineAsks(store, identity, thread, asks, now);
      acting.written.add(thread.session_id);
      done.declined.push({ ...named, asks });
      const ref = threadRef(thread);
      for (const message of messages) {
        acting.declines.push(
          messageEntry(
            ref,
            message.seq,
            { answers: message.declined.map((ask) => ({ ask, declined: true })) },
            [],
            [],
            null,
          ),
        );
      }
      archiveAndRead(acting, { ...thread, last_seq: seq }, named, seq);
      return;
    }
  }
}

// act runs one call's actions in a transaction, having authorized the
// caller, records what an archiving action archived and declined, and wakes
// the sessions its declines wrote to once it commits. Read marks record
// nothing.
function act(
  store: Store,
  identity: Identity,
  operation: { action: "actOnThreads" | "actOnMatchingThreads"; archives: boolean },
  each: (acting: Acting) => void,
): ThreadActionResult {
  const { db } = store;
  const acting = db.transaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "threads:write", now);
    const started: Acting = {
      store,
      db,
      identity,
      now,
      done: { acted: [], declined: [], kept: [] },
      written: new Set(),
      archived: [],
      declines: [],
    };
    each(started);
    if (operation.archives && (started.archived.length > 0 || started.declines.length > 0)) {
      recordAudit(store, now, { kind: "identity", identity }, operation.action, {
        archived: started.archived,
        declines: started.declines,
      });
    }
    return started;
  });
  for (const sessionId of acting.written) {
    store.notifier.notify(sessionId);
  }
  return acting.done;
}

// archives says whether an action archives, which the audit log records, as
// it does not a read mark.
const archives = (action: ThreadAction) =>
  action === "read_and_archive" || action === "decline_read_and_archive";

// actOnThreads does one action to each thread named, through the message
// given for it.
export function actOnThreads(
  store: Store,
  identity: Identity,
  input: ThreadActionInput,
): ThreadActionResult {
  const operation = { action: "actOnThreads", archives: archives(input.action) } as const;
  return act(store, identity, operation, (acting) => {
    input.threads.forEach((target, index) => {
      actOn(acting, input.action, target, `threads.${index}`);
    });
  });
}

// actOnMatchingThreads does one action to every thread the operator's list
// keeps with the filters given but those the caller excepts, each through its
// latest message at or before the list's as_of, leaving out a thread with
// none, so a retry reaches the same messages. Which threads the filters keep is
// decided as it runs: a thread can come to match, or stop matching, without a
// new message, as when a deadline passes or a tag changes, so it is refused as
// stale, acting on none, when they number other than the caller expected,
// which counts the excepted too, or do not keep a thread excepted, which the
// refusal names in unmatched, checked first, echoing only ids the caller sent,
// so a thread gone, never there, or out of reach answer alike; and as
// invalid_input when they number more than maxActionThreads, whatever is
// excepted. The deadline, tag, pull request, and branch filters read state as
// it is, not as of as_of (the links of a message sent or replaced since then
// count as they are now), so these checks catch a change in how many threads
// match, or an excepted thread leaving, but not one thread trading places
// with another. except is new in version 12 of the general API, and refused
// from a request stating an older one, whose server would have ignored it
// and acted on the threads it names.
export function actOnMatchingThreads(
  store: Store,
  identity: Identity,
  input: MatchingThreadActionInput,
): ThreadActionResult {
  const position = readAsOf(input.as_of, "as_of");
  if (
    input.except !== undefined &&
    (identity.origin.generalApiVersion ?? generalApi.version) < generalApiAddedIn.matchingExcept
  ) {
    throw invalidInput(
      "except",
      `is new in version ${generalApiAddedIn.matchingExcept} of the general API; ` +
        "state that version to leave threads out",
    );
  }
  checkFiltersVersion(identity, input.filters, "filters");
  const operation = { action: "actOnMatchingThreads", archives: archives(input.action) } as const;
  return act(store, identity, operation, (acting) => {
    const matched = matchingThreads(
      store,
      identity,
      input.filters,
      position,
      acting.now,
      maxActionThreads,
    );
    if (matched.length > maxActionThreads) {
      throw invalidInput(
        "filters",
        `keep more than ${maxActionThreads} threads; narrow them, or act on fewer at a time`,
      );
    }
    // Checked before the count, so one refusal names every thread excepted
    // that left, which the caller drops before it chooses again.
    const excepted = new Set(input.except?.map((each) => each.thread_id));
    const found = new Set(matched.map((target) => target.thread_id));
    const unmatched = [...excepted].filter((id) => !found.has(id));
    if (unmatched.length > 0) {
      throw new ApiError(
        "stale",
        "the filters do not keep every thread excepted, those unmatched; leave them out of " +
          "except and choose again",
        { field: "except", unmatched },
      );
    }
    if (matched.length !== input.expected) {
      throw new ApiError(
        "stale",
        `the filters keep ${matched.length} threads, not the ${input.expected} expected; ` +
          "read the list again and choose again",
        { field: "expected" },
      );
    }
    const kept = matched.filter((target) => !excepted.has(target.thread_id));
    for (const target of kept) {
      actOn(acting, input.action, target);
    }
  });
}
