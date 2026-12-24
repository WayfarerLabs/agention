import {
  agentReadFilter,
  asksOff,
  askType,
  defaultSort,
  draftFilter,
  effortFilter,
  impactFilter,
  maxListed,
  priority,
  settledFilter,
  type ThreadCounts,
  type ThreadFilters,
  threadStatus,
} from "@wayfarerlabs/agention-api";
import type { SqlRow } from "../database/database.ts";
import { authorizeScope, type Identity } from "../identity.ts";
import { liveLinks } from "./code-links.ts";
import type { Store } from "./store.ts";
import {
  carriedTags,
  checkFiltersVersion,
  conditionOf,
  leadOf,
  listAll,
  parametersOf,
  reached,
  reachOf,
  totalOf,
  unfiltered,
  where,
} from "./thread-filters.ts";
import { threadsSeen } from "./thread-reads.ts";

// listedOf keeps the first maxListed rows of those read with one extra,
// saying whether it left any out.
function listedOf<T>(rows: T[]): { rows: T[]; truncated: boolean } {
  return { rows: rows.slice(0, maxListed), truncated: rows.length > maxListed };
}

// The count of an entry of a kind, as countThreads reads it.
interface PullRequestCount {
  kind: "pull_request";
  repo: string;
  number: number;
  total: number;
}
interface BranchCount {
  kind: "branch";
  repo: string;
  branch: string;
  total: number;
}

// countThreads counts, for each value of each filter but search, the threads
// it keeps with every other filter as it is. Each value of a filter taking
// one is counted by the list's own total with that value chosen, so one rule
// says what the list keeps. Agents, sessions, topics, groups and tags are each
// counted in one statement, grouped by them, with that filter's own condition
// off: every agent, session, topic and group holding a thread, no group
// among them, and every tag a session holding a thread or its agent carries.
// Pull requests and branches are counted likewise, but gather without end, so
// each lists only the entries naming a thread the other filters keep, the most
// recently mentioned first. Each lists at most maxListed, in name order but
// the groups, which come in the operator's order, and the pull requests and
// branches, and says when it leaves any out; there are never more groups than
// that.
export function countThreads(store: Store, identity: Identity, query: ThreadFilters): ThreadCounts {
  const { db } = store;
  checkFiltersVersion(identity, query);
  return db.readTransaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "threads:read", now);
    const reach = reachOf(store, identity, now);
    const parameters = {
      ...reach.scope,
      ...parametersOf(query, reach.viewing, now),
      listed: maxListed + 1,
    };
    const total = (change: Partial<ThreadFilters>) => totalOf(reach, { ...query, ...change });
    // each counts every value of a filter, as the change choosing it says.
    const each = <V extends string>(
      values: readonly V[],
      choosing: (value: V) => Partial<ThreadFilters>,
    ) =>
      Object.fromEntries(values.map((value) => [value, total(choosing(value))])) as Record<
        V,
        number
      >;

    // Each agent and session holding a thread, with the threads it keeps.
    // These statements, and those of topics, groups, and tags, list every
    // value holding a thread, kept or not, so they narrow nothing.
    const agents = listedOf(
      listAll<{ agent: string; total: number }>(
        db,
        `${threadsSeen(reached, leadOf(query, defaultSort))}
         SELECT th.agent_name AS agent,
           count(*) FILTER (WHERE ${where({ ...query, agent: undefined })}) AS total
         FROM seen th GROUP BY th.agent_name ORDER BY th.agent_name LIMIT :listed`,
        parameters,
      ),
    );
    const sessions = listedOf(
      listAll<{ agent: string; session: string; total: number }>(
        db,
        `${threadsSeen(reached, leadOf(query, defaultSort))}
         SELECT th.agent_name AS agent, th.session_name AS session,
           count(*) FILTER (WHERE ${where({ ...query, session: undefined })}) AS total
         FROM seen th GROUP BY th.agent_name, th.session_name
         ORDER BY th.session_name, th.agent_name LIMIT :listed`,
        parameters,
      ),
    );
    // Each topic holding a thread, with the threads it keeps.
    const topics = listedOf(
      listAll<{ agent: string; session: string; topic: string; total: number }>(
        db,
        `${threadsSeen(reached, leadOf(query, defaultSort))}
         SELECT th.agent_name AS agent, th.session_name AS session, th.topic,
           count(*) FILTER (WHERE ${where({ ...query, topic: undefined })}) AS total
         FROM seen th WHERE th.topic IS NOT NULL
         GROUP BY th.agent_name, th.session_name, th.topic
         ORDER BY th.session_name, th.topic, th.agent_name LIMIT :listed`,
        parameters,
      ),
    );
    // Each group holding a thread, in the operator's order, no group among
    // them, with the threads it keeps.
    const groups = listAll<{ id: number | null; name: string | null; total: number }>(
      db,
      `${threadsSeen(reached, leadOf(query, defaultSort))}
       SELECT th.group_id AS id, th.group_name AS name,
         count(*) FILTER (WHERE ${where({ ...query, session_group: undefined })}) AS total
       FROM seen th LEFT JOIN session_groups placed ON placed.id = th.group_id
       GROUP BY th.group_id ORDER BY placed.position`,
      parameters,
    );
    // Each tag a session holding a thread carries, or its agent does, with
    // the threads it keeps.
    const tags = listedOf(
      listAll<{ tag: string; total: number }>(
        db,
        `${threadsSeen(reached, leadOf(query, defaultSort))}
         SELECT carried.name AS tag,
           count(*) FILTER (WHERE ${where({ ...query, tag: undefined })}) AS total
         FROM seen th JOIN ${carriedTags} carried ON carried.session_id = th.session_id
         GROUP BY carried.name ORDER BY carried.name LIMIT :listed`,
        parameters,
      ),
    );
    // Each entry of a kind that a live message of a thread the other filters
    // keep names, with how many such threads name it, as its latest such
    // mention wrote it, the most recently mentioned first and those of one
    // message in its order, as the roll-up lists them. A thread names a key in
    // any number of messages, so its threads are counted distinct. The
    // statement has one max, so the bare columns, the position among them,
    // are those of the mention it picks.
    const named = <R extends (PullRequestCount | BranchCount) & SqlRow<R>>(kind: R["kind"]) => {
      const { narrows, keeps } = conditionOf({ ...query, [kind]: undefined });
      return listedOf(
        listAll<R>(
          db,
          `${threadsSeen(reached, leadOf(query, defaultSort), narrows)}
           SELECT k.kind, k.repo, k.number, k.branch, k.position AS position, count(DISTINCT th.id) AS total,
             max(p.pos) AS latest
           FROM seen th
           JOIN ${liveLinks}
           JOIN message_positions p ON p.thread_id = k.thread_id AND p.seq = k.seq
           WHERE k.thread_id = th.id AND k.kind = '${kind}' AND ${keeps}
           GROUP BY k.link_key ORDER BY latest DESC, position LIMIT :listed`,
          parameters,
        ),
      );
    };
    const pullRequests = named<PullRequestCount>("pull_request");
    const branches = named<BranchCount>("branch");

    // Choosing a status other than open turns the filters on open asks off,
    // and choosing a value of one of them chooses open.
    const statusChosen = (status: ThreadFilters["status"]) =>
      status === "open" ? { status } : { status, ...asksOff };
    const askChosen = (change: Partial<ThreadFilters>) => ({ ...change, status: "open" as const });
    return {
      status: {
        any: total(statusChosen(undefined)),
        ...each(threadStatus.options, statusChosen),
      },
      settled: {
        any: total({ settled: undefined }),
        ...each(settledFilter.options, (settled) => ({ settled })),
      },
      ask_type: {
        any: total({ ask_type: undefined }),
        ...each(askType.options, (type) => askChosen({ ask_type: [type] })),
      },
      priority: {
        any: total({ priority: undefined }),
        ...each(priority.options, (level) => askChosen({ priority: [level] })),
      },
      impact: {
        any: total({ impact: undefined }),
        ...each(impactFilter.options, (impact) => askChosen({ impact })),
      },
      overdue: {
        any: total({ overdue: false }),
        overdue: total(askChosen({ overdue: true })),
      },
      effort: {
        any: total({ effort: undefined }),
        ...each(effortFilter.options, (effort) => askChosen({ effort })),
      },
      unread: { any: total({ unread: false }), unread: total({ unread: true }) },
      draft: {
        any: total({ draft: undefined }),
        ...each(draftFilter.options, (draft) => ({ draft })),
      },
      snoozed: { hide: total({ snoozed: undefined }), only: total({ snoozed: "only" }) },
      agent_read: {
        any: total({ agent_read: undefined }),
        ...each(agentReadFilter.options, (agent_read) => ({ agent_read })),
      },
      include_archived: {
        hide: total({ include_archived: false }),
        show: total({ include_archived: true }),
      },
      agent: { agents: agents.rows, truncated: agents.truncated },
      session: { sessions: sessions.rows, truncated: sessions.truncated },
      topic: { topics: topics.rows, truncated: topics.truncated },
      session_group: {
        groups: groups.flatMap(({ id, name, total }) =>
          id === null ? [] : [{ id, name: name ?? "", total }],
        ),
        none: groups.find((group) => group.id === null)?.total ?? 0,
      },
      tag: { tags: tags.rows, truncated: tags.truncated },
      pull_request: {
        pull_requests: pullRequests.rows.map(({ repo, number, total }) => ({
          repo,
          number,
          total,
        })),
        truncated: pullRequests.truncated,
      },
      branch: {
        branches: branches.rows.map(({ repo, branch, total }) => ({ repo, branch, total })),
        truncated: branches.truncated,
      },
      reset: totalOf(reach, unfiltered),
    };
  });
}

// countUnreadThreads counts the threads the operator's list holds with only
// Unread on: those not archived for the viewer that hold an unread message.
// The caller runs it in its transaction, having authorized the identity.
export function countUnreadThreads(store: Store, identity: Identity, now: number): number {
  return totalOf(reachOf(store, identity, now), { ...unfiltered, unread: true });
}
