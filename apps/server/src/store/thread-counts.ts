import {
  agentReadFilter,
  asksOff,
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
import { type LinkKind, liveLinks } from "./code-links.ts";
import type { Store } from "./store.ts";
import {
  carriedTags,
  leadOf,
  listAll,
  listStatement,
  type Parameters,
  parametersOf,
  reached,
  reachOf,
  scalarCondition,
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
  repo: string;
  number: number;
  total: number;
}
interface BranchCount {
  repo: string;
  branch: string;
  total: number;
}

// countThreads counts, for each value of each filter but search, the threads
// it keeps with every other filter as it is. Every scalar filter value and
// reset are counted together in one pass over seen using the same filter
// predicates as listParts and askKeeps in thread-filters.ts. Agents, sessions, topics, groups and
// tags are each counted in one statement, grouped by them, with that filter's
// own condition off: every agent, session, topic and group holding a thread,
// no group among them, and every tag a session holding a thread or its agent
// carries. Pull requests and branches are counted likewise, but gather without
// end, so each lists only the entries naming a thread the other filters keep,
// the most recently mentioned first. Each lists at most maxListed, in name
// order but the groups, which come in the operator's order, and the pull
// requests and branches, and says when it leaves any out; there are never more
// groups than that.
export function countThreads(store: Store, identity: Identity, query: ThreadFilters): ThreadCounts {
  const { db } = store;
  return db.readTransaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "threads:read", now);
    const reach = reachOf(store, identity, now);
    const parameters = {
      ...reach.scope,
      ...parametersOf(query, reach.viewing, now),
      listed: maxListed + 1,
    };

    // Each agent and session holding a thread, with the threads it keeps.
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
    const named = <R extends (PullRequestCount | BranchCount) & SqlRow<R>>(kind: LinkKind) =>
      listedOf(
        listAll<R>(
          db,
          `${threadsSeen(reached, leadOf(query, defaultSort))}
           SELECT k.repo, k.number, k.branch, k.position AS position, count(DISTINCT th.id) AS total,
             max(p.pos) AS latest
           FROM seen th
           JOIN ${liveLinks}
           JOIN message_positions p ON p.thread_id = k.thread_id AND p.seq = k.seq
           WHERE k.thread_id = th.id AND k.kind = '${kind}'
             AND ${where({ ...query, [kind]: undefined })}
           GROUP BY k.link_key ORDER BY latest DESC, position LIMIT :listed`,
          parameters,
        ),
      );
    const pullRequests = named<PullRequestCount>("pull_request");
    const branches = named<BranchCount>("branch");

    // Choosing a status other than open turns the filters on open asks off,
    // and choosing a value of one of them chooses open. Every scalar count and
    // reset run together in one pass over seen.
    const statusChosen = (status: ThreadFilters["status"]) =>
      status === "open" ? { status } : { status, ...asksOff };
    const askChosen = (change: Partial<ThreadFilters>) => ({ ...change, status: "open" as const });
    const eachOf = <V extends string>(
      values: readonly V[],
      choosing: (value: V) => Partial<ThreadFilters>,
    ) =>
      Object.fromEntries(values.map((value) => [value, choosing(value)])) as Record<
        V,
        Partial<ThreadFilters>
      >;
    const scalarSpecs = {
      status: { any: statusChosen(undefined), ...eachOf(threadStatus.options, statusChosen) },
      settled: {
        any: { settled: undefined },
        ...eachOf(settledFilter.options, (settled) => ({ settled })),
      },
      priority: {
        any: { priority: undefined },
        ...eachOf(priority.options, (level) => askChosen({ priority: [level] })),
      },
      impact: {
        any: { impact: undefined },
        ...eachOf(impactFilter.options, (impact) => askChosen({ impact })),
      },
      overdue: { any: { overdue: false }, overdue: askChosen({ overdue: true }) },
      effort: {
        any: { effort: undefined },
        ...eachOf(effortFilter.options, (effort) => askChosen({ effort })),
      },
      unread: { any: { unread: false }, unread: { unread: true } },
      draft: {
        any: { draft: undefined },
        ...eachOf(draftFilter.options, (draft) => ({ draft })),
      },
      agent_read: {
        any: { agent_read: undefined },
        ...eachOf(agentReadFilter.options, (agent_read) => ({ agent_read })),
      },
      include_archived: {
        hide: { include_archived: false },
        show: { include_archived: true },
      },
    };
    const batchParameters: Parameters = { ...parameters };
    const bind = (name: string, value: string): string => {
      batchParameters[name] = value;
      return `:${name}`;
    };
    const selects: string[] = [];
    for (const [group, entries] of Object.entries(scalarSpecs)) {
      for (const [key, change] of Object.entries(entries)) {
        selects.push(
          `count(*) FILTER (WHERE ${scalarCondition(query, change, bind)}) AS ${group}_${key}`,
        );
      }
    }
    selects.push(`count(*) FILTER (WHERE ${where(unfiltered)}) AS reset`);
    const totals = listStatement(
      db,
      `${threadsSeen(reached, leadOf(query, defaultSort))}
       SELECT ${selects.join(",\n         ")}
       FROM seen th`,
    ).get(batchParameters) as Record<string, number>;
    const scalars = Object.fromEntries(
      Object.entries(scalarSpecs).map(([group, entries]) => [
        group,
        Object.fromEntries(
          Object.keys(entries).map((key) => [key, totals[`${group}_${key}`] ?? 0]),
        ),
      ]),
    ) as { [G in keyof typeof scalarSpecs]: Record<keyof (typeof scalarSpecs)[G], number> };

    return {
      ...scalars,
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
      reset: totals.reset ?? 0,
    };
  });
}
