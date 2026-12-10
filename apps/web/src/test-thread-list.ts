import type { ThreadGroups, ThreadList, ThreadSummary } from "@wayfarerlabs/agention-api";
import type { ListedThread } from "./views/list/listing.ts";
import type { Call, Reply } from "./test-support.tsx";

// The operator's thread list as the fake server answers it, for component
// tests: from the threads given, in the list's order.

// What a test may set beyond the threads: the roll-ups a grouped list
// carries, by default those listReply works out from the threads; how
// many threads a page holds when the request does not say, 50 as on the
// server; the list's as_of; and the threads, by id, that a request naming
// started_since finds started since it.
export interface ListServed {
  groups?: ThreadGroups;
  pageSize?: number;
  asOf?: string;
  startedSince?: readonly number[];
}

// listReply answers GET /threads as the server does from the threads given:
// those of the sessions its session filter names, or all of them, a page of
// its limit at a time from its cursor, with how many it holds and, grouped,
// the roll-ups of those sessions. Its other filters it leaves to the test,
// which gives the threads and roll-ups they keep.
export function listReply(
  threads: (ThreadSummary | ListedThread)[],
  { groups, pageSize = 50, asOf = "as-of-0", startedSince = [] }: ListServed = {},
): (call: Call) => Reply {
  return (call) => {
    const params = call.url.searchParams;
    const sessions = params.getAll("session");
    const named = (held: { agent: string; session: string }) =>
      sessions.length === 0 || sessions.includes(`${held.agent}/${held.session}`);
    const kept = threads.filter(named);
    const rolled = groups ?? rollUp(threads, params.get("group") === "topic");
    const from = Number(params.get("cursor") ?? "0");
    const limit = Number(params.get("limit") ?? pageSize);
    const grouping = params.get("group");
    const marking = params.has("started_since");
    const body: ThreadList = {
      threads: kept
        .slice(from, from + limit)
        .map((thread) =>
          marking && startedSince.includes(thread.id)
            ? { ...thread, started_since: true as const }
            : thread,
        ),
      ...(from + limit < kept.length ? { next: String(from + limit) } : {}),
      total: kept.length,
      ...(marking
        ? {
            started_since_count: kept.filter((thread) => startedSince.includes(thread.id)).length,
          }
        : {}),
      as_of: asOf,
      ...(grouping === null
        ? {}
        : { groups: { ...rolled, sessions: rolled.sessions.filter(named) } }),
    };
    return { body };
  };
}

// rollUp works out the roll-ups of the threads given, each session in the
// order of its first thread, its topics too when byTopic: how many threads
// and how many unread, whether any is blocked and whether all are archived,
// with the session's presence and group as its first thread carries them.
// No priority: a test that needs one gives its roll-ups.
function rollUp(threads: (ThreadSummary | ListedThread)[], byTopic: boolean): ThreadGroups {
  const rollupOf = (held: ThreadSummary[]) => ({
    threads: held.length,
    unread: held.filter((thread) => thread.unread > 0).length,
    blocked: held.some((thread) => thread.open_asks.blocking),
    archived: held.every((thread) => thread.archived),
  });
  const bySession = gather(threads, (thread) => `${thread.agent}/${thread.session}`);
  return {
    sessions: bySession.map(([, held]) => {
      const first = held[0] as ListedThread;
      return {
        agent: first.agent,
        session: first.session,
        ...(first.group === undefined ? {} : { group: first.group }),
        rollup: rollupOf(held),
        presence: {
          ...(first.presence?.last_seen_at === undefined
            ? {}
            : { last_seen_at: first.presence.last_seen_at }),
          quiet: first.presence?.quiet ?? false,
        },
        ...(byTopic
          ? {
              topics: gather(held, (thread) => thread.topic ?? "").map(([, onTopic]) => ({
                ...(onTopic[0]?.topic === undefined ? {} : { topic: onTopic[0].topic }),
                rollup: rollupOf(onTopic),
              })),
            }
          : {}),
      };
    }),
    truncated: false,
  };
}

// gather groups items by a key, in the order each key first appears.
function gather<T>(items: readonly T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  }
  return [...groups];
}
