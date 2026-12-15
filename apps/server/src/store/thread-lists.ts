import {
  composeRollup,
  defaultSort,
  formatTimestamp,
  generalApi,
  generalApiAddedIn,
  type GroupRef,
  maxListed,
  priority,
  type Rollup,
  type SessionThreadsQuery,
  type SummaryLinks,
  type ThreadFilters,
  type ThreadGrouping,
  type ThreadGroups,
  type ThreadList,
  type ThreadNeighbors,
  type ThreadFolds,
  type ThreadPage,
  type ThreadSort,
  type ThreadSummary,
  type ThreadsQuery,
  type ThreadsView,
} from "@wayfarerlabs/agention-api";
import type { Database } from "../database/database.ts";
import { invalidInput } from "../errors.ts";
import { authorizeScope, type Identity } from "../identity.ts";
import { summaryLinksFor } from "./code-links.ts";
import { decodeCursor, encodeCursor } from "./opaque-cursors.ts";
import type { Store } from "./store.ts";
import { foldedAway, foldsGiven } from "./thread-folds.ts";
import {
  checkFiltersVersion,
  conditionOf,
  inSession,
  leadOf,
  listAll,
  type Parameters,
  parametersOf,
  type Reach,
  reached,
  reachOf,
  totalOf,
  unfiltered,
} from "./thread-filters.ts";
import {
  latestPosition,
  noAnswerBy,
  pageOf,
  type ThreadRow,
  threadsSeen,
  toThreadSummary,
  viewingOf,
} from "./thread-reads.ts";
import {
  authorizeSession,
  authorizeThread,
  type SessionTarget,
  type ThreadTarget,
} from "./threads.ts";

// The order of a list is one tuple of keys per thread, ascending, so a page
// ends at a position the next continues after. Its first key is the thread's
// tier: 0 for the threads the order ranks, which come first; 1 for those
// leading with an open ask that it does not rank; and 2 for the rest. The
// keys after it are the tier's own. Ties break on the thread's number, and
// across sessions first on the session, so a session's own list gives out
// positions that say nothing about any other. Overdue follows from answer-by
// and is no key of its own, so pages never shift as time passes.

// The slots for the keys after a thread's tier, over ranked: room for the
// longest tier's keys, due's and effort's.
const slots = ["k1", "k2", "k3", "k4", "k5", "k6", "k7"] as const;

// A tier's keys, at most one for each slot, so the types refuse an order
// with more keys than a position holds.
type KeysFor<Slots extends readonly string[]> = { readonly [Slot in keyof Slots]?: string };
type TierKeys = KeysFor<typeof slots>;

// A thread's own keys, over ranked, in order: its tier, then the tier's own.
const keys = ["k0", ...slots] as const;
const listOrder = keys.join(", ");

// The keys of a thread leading with an open ask, in the priority order of
// asks: by that ask's priority, then blocking first, then earliest answer-by
// (none last), then oldest, ties oldest first.
const pressing = (session: string) =>
  [
    "lead_priority_rank",
    "1 - lead_blocking",
    `COALESCE(lead_answer_by, ${noAnswerBy})`,
    "lead_since",
    session,
    "number",
  ] as const;

// The keys of a thread by its latest message, newest first, ties newest
// first.
const latestFirst = (session: string): TierKeys => ["-updated_at", `-${session}`, "-number"];

// What each order ranks, over seen, and the keys it ranks those threads by,
// in its own direction. priority ranks the threads leading with an open ask;
// due, those whose lead ask has an answer-by, soonest first; effort, those
// whose lead ask states an effort, quickest first; latest, every thread by
// its latest message; and created, every thread by its row id, newest first.
// A thread's row id is one past the largest when it is created, so it keeps
// the order of creation whatever the clock did, and within a session that is
// the order of the threads' numbers, which are given out the same way. It
// is unique, so it needs no tie.
const orders: Record<ThreadSort, { ranks: string; keys: (session: string) => TierKeys }> = {
  priority: { ranks: "lead_number IS NOT NULL", keys: pressing },
  due: {
    ranks: "lead_answer_by IS NOT NULL",
    keys: (session) => ["lead_answer_by", ...pressing(session)],
  },
  effort: {
    ranks: "lead_effort_rank IS NOT NULL",
    keys: (session) => ["lead_effort_rank", ...pressing(session)],
  },
  latest: { ranks: "1", keys: latestFirst },
  created: { ranks: "1", keys: () => ["-id"] },
};

// ranked orders the threads of seen: first those the order ranks, by its keys,
// each negated when it is reversed, so reversing reverses them, ties
// included; then those leading with an open ask it does not rank, in priority
// order; then the rest by latest message, newest first. Reversing moves
// neither of the last two.
function ranked(sort: ThreadSort, reverse: boolean, bySession: boolean): string {
  const session = bySession ? "session_id" : "0";
  const { ranks, keys: ranking } = orders[sort];
  const tiers = [
    ranking(session).map((key) => (reverse ? `-(${key})` : key)),
    pressing(session),
    latestFirst(session),
  ];
  const keyed = slots.map(
    (slot, index) =>
      `CASE k0 ${tiers.map((tier, t) => `WHEN ${t} THEN ${tier[index] ?? "0"}`).join(" ")} END
        AS ${slot}`,
  );
  return `
  ranked AS (
    SELECT tiered.*, ${keyed.join(", ")}
    FROM (
      SELECT seen.*,
        CASE WHEN ${ranks} THEN 0 WHEN lead_number IS NOT NULL THEN 1 ELSE 2 END AS k0
      FROM seen
    ) tiered
  )`;
}

// The levels each grouping groups its threads by, over ranked as th,
// outermost first, each by what partitions its groups: by session group, the
// session's group, no group being one of its own, then the session; by
// session, the session; by topic, the session, then its topic; by agent, the
// agent, then its session. A session sits in at most one group and belongs
// to one agent, so it settles the levels above it.
// Each level is numbered from the outermost, 0, which names its keys.
type Level = 0 | 1;
const levelsOf: Record<ThreadGrouping, readonly { level: Level; partition: string }[]> = {
  session_group: [
    { level: 0, partition: "th.group_id" },
    { level: 1, partition: "th.session_id" },
  ],
  session: [{ level: 0, partition: "th.session_id" }],
  topic: [
    { level: 0, partition: "th.session_id" },
    { level: 1, partition: "th.session_id, th.topic" },
  ],
  agent: [
    { level: 0, partition: "th.agent_name" },
    { level: 1, partition: "th.agent_name, th.session_id" },
  ],
};

// A grouped list orders its threads by the group they are in at each level,
// outermost first, then by their own keys. A group's place is its first
// thread's keys. As a moved thread does in the flat list, a change that moves
// a group ahead of a page's cursor skips that group's remaining threads for
// the rest of that pass, and one that moves it behind repeats them; the next
// load from the first page shows the list whole.
type ThreadKey = (typeof keys)[number];
type OrderKey = ThreadKey | `level${Level}_${ThreadKey}`;
const levelKeys = (level: Level) => keys.map((key) => `level${level}_${key}` as const);

// The keys a list orders its threads by, grouped or not.
const keysOf = (grouping: ThreadGrouping | undefined): readonly OrderKey[] =>
  grouping === undefined
    ? keys
    : [...levelsOf[grouping].flatMap(({ level }) => levelKeys(level)), ...keys];

// A thread a query keeps whatever the list's filters keep, by its condition,
// and whether it places its groups with it (placing).
interface AlsoKept {
  condition: string;
  placesGroups: boolean;
}

// placing selects the threads, over ranked as th, that kept keeps, with the
// places of their groups when grouped, each group placed by its first thread.
// Given a thread also kept, it keeps that thread too, at its own place within
// its groups. Placing its groups with it, it places them as they stood while
// the list kept it, so a thread just archived, or read out of a list kept to
// the unread, leaves the list around it as the operator saw it; otherwise it
// leaves each group placed by the threads kept keeps, as the list shows it
// now, only a group holding no other thread taking its place from that one,
// as general API versions before 12 answer (generalApiAddedIn.neighborsAsSeen).
// Each thread it selects carries kept_by_filters: whether kept keeps it, false
// for a thread kept only as the one also kept.
function placing(kept: string, grouping: ThreadGrouping | undefined, alsoKept?: AlsoKept): string {
  const keeps = alsoKept === undefined ? kept : `(${kept}) OR ${alsoKept.condition}`;
  const byFilters = `${alsoKept === undefined ? "1" : `(${kept})`} AS kept_by_filters`;
  if (grouping === undefined) {
    return `SELECT th.*, ${byFilters} FROM ranked th WHERE ${keeps}`;
  }
  // A group's first thread comes first among those the query keeps.
  const leading =
    alsoKept === undefined || alsoKept.placesGroups
      ? listOrder
      : `IIF(${kept}, 0, 1), ${listOrder}`;
  const levels = levelsOf[grouping];
  const firsts = levels.flatMap(({ level }) =>
    keys.map((key) => `first_value(th.${key}) OVER level${level} AS level${level}_${key}`),
  );
  const windows = levels.map(
    ({ level, partition }) => `level${level} AS (PARTITION BY ${partition} ORDER BY ${leading})`,
  );
  return `SELECT th.*, ${byFilters}, ${firsts.join(", ")}
    FROM ranked th WHERE ${keeps}
    WINDOW ${windows.join(", ")}`;
}

// A list as its statements read it.
interface ListView {
  // Which threads, over threads as t, and whether they span sessions.
  scope: string;
  bySession: boolean;
  query: ThreadFilters;
  // Which filter rules keep threads: operator list or a session's own list.
  filterScope: "operator" | "session";
  sort: ThreadSort;
  reverse: boolean;
  grouping?: ThreadGrouping | undefined;
}

// keptThreads starts a query over a list: a WITH clause defining kept, the
// threads it keeps, ranked and placed (placing). Base is narrowed first, so
// only the threads the list may keep are built, ranked, and placed; a thread
// also kept is let through the narrowing too, and then kept by the list's
// whole condition, as placing keeps it.
function keptThreads(view: ListView, alsoKept?: AlsoKept): string {
  const { narrows, keeps } = conditionOf(view.query, view.filterScope);
  const narrowing = alsoKept === undefined ? narrows : `(${narrows}) OR ${alsoKept.condition}`;
  const kept = alsoKept === undefined ? keeps : `(${narrows}) AND (${keeps})`;
  return `${threadsSeen(view.scope, leadOf(view.query, view.sort), narrowing)},
    ${ranked(view.sort, view.reverse, view.bySession)},
    kept AS (${placing(kept, view.grouping, alsoKept)})`;
}

type RankedRow = ThreadRow & Record<OrderKey, number>;

interface PageQuery<T> extends ListView {
  parameters: Parameters;
  cursor: string | undefined;
  limit: number;
  // What the list shows of each thread, with its summary's links.
  describe: (row: ThreadRow, now: number, links: SummaryLinks) => T;
}

// pageThreads reads a page of the threads a query keeps, in order. A cursor
// is a position in that order, tagged with the order, its direction and the
// grouping, so one from another is refused.
function pageThreads<T>(
  db: Database,
  now: number,
  page: PageQuery<T>,
): { threads: T[]; next?: string } {
  const direction = page.reverse ? "reversed" : "own";
  const tag = `threads.${page.sort}.${direction}.${page.grouping ?? "flat"}`;
  const order = keysOf(page.grouping);
  const position =
    page.cursor === undefined
      ? undefined
      : decodeCursor(tag, page.cursor, Array(order.length).fill("number"), "cursor");
  const rows = listAll<RankedRow>(
    db,
    `${keptThreads(page)}
     SELECT * FROM kept
     WHERE :after = 0 OR (${order.join(", ")}) > (${order.map((key) => `:${key}`).join(", ")})
     ORDER BY ${order.join(", ")}
     LIMIT :limit`,
    {
      ...page.parameters,
      after: position === undefined ? 0 : 1,
      ...Object.fromEntries(order.map((key, index) => [key, position?.[index] ?? 0])),
      limit: page.limit + 1,
    },
  );
  const { rows: shown, more } = pageOf(rows, page.limit);
  const last = shown.at(-1);
  const links = summaryLinksFor(
    db,
    shown.map((row) => row.id),
  );
  return {
    threads: shown.map((row) => page.describe(row, now, links(row.id))),
    ...(more && last !== undefined
      ? {
          next: encodeCursor(
            tag,
            order.map((key) => last[key]),
          ),
        }
      : {}),
  };
}

// listSessionThreads pages through one session's threads, as its agent lists
// them, most pressing first.
export function listSessionThreads(
  store: Store,
  identity: Identity,
  target: SessionTarget,
  { topic, pull_request: pullRequest, branch, ...query }: SessionThreadsQuery,
): ThreadPage {
  const { db } = store;
  return db.readTransaction(() => {
    const now = store.clock();
    const sessionId = authorizeSession(db, identity, "threads:read", target, now);
    // The filters a session's list does not take stay off, and its topic is
    // the session's own. It takes one pull request and one branch.
    const filters: ThreadFilters = {
      ...unfiltered,
      ...query,
      topic: topic === undefined ? undefined : [`${target.agent}/${target.session}/${topic}`],
      pull_request: pullRequest === undefined ? undefined : [pullRequest],
      branch: branch === undefined ? undefined : [branch],
    };
    return pageThreads(db, now, {
      scope: inSession(identity),
      bySession: false,
      parameters: {
        ...parametersOf(filters, viewingOf(store, identity, now), now),
        session_id: sessionId,
      },
      query: filters,
      filterScope: "session",
      sort: defaultSort,
      reverse: false,
      cursor: query.cursor,
      limit: query.limit,
      describe: toThreadSummary,
    });
  });
}

// The list's position among every message: the latest message's position
// in message_positions outside a test thread (latestPosition), which only
// grows. The operator's list answers with it as as_of, and an action on every
// thread matching the list's filters acts on nothing newer.
const asOfList = "as_of";

// asOf is where every message stands now, as the list hands it out.
export function asOf(db: Database): string {
  return encodeCursor(asOfList, [latestPosition(db)]);
}

// readAsOf reads an as_of the list handed out, refusing anything else as
// invalid_input on the field.
export function readAsOf(text: string, field: string): number {
  const [position] = decodeCursor(asOfList, text, ["number"], field) as [number];
  return position;
}

// listThreads pages through the threads of every session the identity
// reaches that the filters keep, in the order the query names, reversed when
// it says so, and grouped when it names a grouping. Beside the page it counts
// the threads the list holds and, grouped, rolls up every group. With
// started_since, an as_of, it marks each thread on the page with no message at
// or before it, as matchingThreads leaves such a thread out, and counts the
// threads so marked, the list's and each roll-up's (started_since_count);
// started_since is new in version 12 of the general API, and refused from a
// request stating an older one, whose server would ignore it.
export function listThreads(store: Store, identity: Identity, query: ThreadsQuery): ThreadList {
  const { db } = store;
  checkFiltersVersion(identity, query);
  if (
    query.started_since !== undefined &&
    (identity.origin.generalApiVersion ?? generalApi.version) < generalApiAddedIn.startedSince
  ) {
    throw invalidInput(
      "started_since",
      `is new in version ${generalApiAddedIn.startedSince} of the general API; ` +
        "state that version to mark the threads started since",
    );
  }
  const since =
    query.started_since === undefined ? undefined : readAsOf(query.started_since, "started_since");
  return db.readTransaction(() => {
    const now = store.clock();
    authorizeScope(db, identity, "threads:read", now);
    const reach = reachOf(store, identity, now);
    const page = pageThreads(db, now, {
      scope: reached,
      bySession: true,
      parameters: { ...reach.scope, ...parametersOf(query, reach.viewing, now) },
      query,
      filterScope: "operator",
      sort: query.sort,
      reverse: query.reverse,
      grouping: query.group,
      cursor: query.cursor,
      limit: query.limit,
      describe: withGroup,
    });
    const total = totalOf(reach, query);
    return {
      ...page,
      ...(since === undefined ? {} : { threads: markStartedSince(db, page.threads, since) }),
      total,
      ...(since === undefined
        ? {}
        : { started_since_count: startedSinceTotal(reach, query, since) }),
      as_of: asOf(db),
      ...(query.group === undefined
        ? {}
        : { groups: rollUpGroups(reach, query, query.group, since) }),
    };
  });
}

// startedSince is the condition, over a thread as th, that it holds no message
// at or before :since, so started since that position.
const startedSince = `NOT EXISTS (
  SELECT 1 FROM message_positions p WHERE p.thread_id = th.id AND p.pos <= :since)`;

// startedSinceTotal counts the threads the list holds with no message at or
// before a position, those started since it, as totalOf counts them all.
function startedSinceTotal(reach: Reach, query: ThreadFilters, since: number): number {
  const { narrows, keeps } = conditionOf(query);
  const [row] = listAll<{ total: number }>(
    reach.db,
    `${threadsSeen(reached, leadOf(query, defaultSort), narrows)}
     SELECT count(*) AS total FROM seen th WHERE (${keeps}) AND ${startedSince}`,
    { ...reach.scope, ...parametersOf(query, reach.viewing, reach.now), since },
  );
  if (row === undefined) {
    throw new Error("expected a row, found none");
  }
  return row.total;
}

// markStartedSince marks each thread with no message at or before a position,
// one started since it.
function markStartedSince<T extends ThreadSummary>(
  db: Database,
  threads: T[],
  position: number,
): T[] {
  if (threads.length === 0) {
    return threads;
  }
  const started = new Set(
    db
      .all<{ thread_id: number }>(
        `SELECT thread_id FROM message_positions
         WHERE thread_id IN (SELECT value FROM json_each(?))
         GROUP BY thread_id HAVING min(pos) > ?`,
        JSON.stringify(threads.map((thread) => thread.id)),
        position,
      )
      .map((row) => row.thread_id),
  );
  return threads.map((thread) =>
    started.has(thread.id) ? { ...thread, started_since: true as const } : thread,
  );
}

// findThreadNeighbors finds the rows just above and below a thread in the
// operator's list with the view's filters, order, direction and grouping:
// the list as listThreads pages it, ranked once and with no paging, the
// thread kept in it though the filters would leave it out, as a thread read
// out of a list kept to the unread, or archived, is. Kept, it stands at its
// own place, its groups placed with it as they stood while the list kept it,
// so the rows around it are those the operator saw around it. With the folds
// of the device asking, the rows are the nearest that device's list draws,
// those under a folded header skipped, the thread kept though it is among
// them. An unknown thread, or one in a session the identity does not reach,
// is not_found. Both are new in version 12 of the general API: a request
// stating an older one is answered with the groups placed by the threads the
// list keeps, as its version answered, and refused when it names folds,
// which a server of its version would ignore.
export function findThreadNeighbors(
  store: Store,
  identity: Identity,
  target: ThreadTarget,
  view: ThreadsView & Partial<ThreadFolds>,
): ThreadNeighbors {
  const { db } = store;
  const asSeen =
    (identity.origin.generalApiVersion ?? generalApi.version) >= generalApiAddedIn.neighborsAsSeen;
  checkFiltersVersion(identity, view);
  const folded = foldsGiven(view);
  if (folded !== undefined && !asSeen) {
    throw invalidInput(
      folded,
      `is new in version ${generalApiAddedIn.neighborsAsSeen} of the general API; ` +
        "state that version to skip folded groups",
    );
  }
  return db.readTransaction(() => {
    const now = store.clock();
    const { id } = authorizeThread(db, identity, "threads:read", target.id, now);
    const reach = reachOf(store, identity, now);
    const order = keysOf(view.group).join(", ");
    const kept = keptThreads(
      {
        scope: reached,
        bySession: true,
        query: view,
        filterScope: "operator",
        sort: view.sort,
        reverse: view.reverse,
        grouping: view.group,
      },
      { condition: "th.id = :thread_id", placesGroups: asSeen },
    );
    const folding = foldedAway(view.group, view);
    const shown =
      folding === undefined
        ? "kept"
        : `(${folding.select}) folding WHERE NOT folded_away OR id = :thread_id`;
    const rows = listAll<ThreadRow & { step: number }>(
      db,
      `${kept},
       listed AS (SELECT *, row_number() OVER (ORDER BY ${order}) AS place FROM ${shown}),
       here AS (SELECT place FROM listed WHERE id = :thread_id)
       SELECT listed.*, listed.place - here.place AS step
       FROM listed, here WHERE listed.place IN (here.place - 1, here.place + 1)`,
      {
        ...reach.scope,
        ...parametersOf(view, reach.viewing, now),
        ...folding?.parameters,
        thread_id: id,
      },
    );
    const links = summaryLinksFor(
      db,
      rows.map((row) => row.id),
    );
    const at = (step: number) => rows.find((row) => row.step === step);
    const above = at(-1);
    const below = at(1);
    return {
      ...(above === undefined ? {} : { above: withGroup(above, now, links(above.id)) }),
      ...(below === undefined ? {} : { below: withGroup(below, now, links(below.id)) }),
    };
  });
}

// withGroup describes a thread as the operator's list shows it, with its
// session's group when it is in one.
function withGroup(
  row: ThreadRow,
  now: number,
  links: SummaryLinks,
): ThreadSummary & { group?: GroupRef } {
  return {
    ...toThreadSummary(row, now, links),
    ...(row.group_id === null ? {} : { group: { id: row.group_id, name: row.group_name ?? "" } }),
  };
}

interface GroupRow {
  agent: string;
  session: string;
  group_id: number | null;
  group_name: string | null;
  topic: string | null;
  threads: number;
  unread: number;
  blocked: number;
  priority_rank: number | null;
  archived: number;
  last_seen_at: number | null;
  quiet: number;
  // The place of the group's first thread in the list.
  place: number;
  // How many of its threads started since the list's started_since, when given.
  started_since_count: number | null;
}

// rollUpGroups rolls up each session holding a thread the list keeps and,
// grouped by topic, each of its topics: how many threads, how many with
// unread messages, whether any holds a blocking ask open to the viewer, the
// highest priority of an open ask, and whether all are archived for the
// viewer; each session also carries its presence and its group. Groups come
// in the grouped list's order, each placed by its first thread: by session
// group, the groups, and the sessions within each; by session, the sessions;
// by topic, the sessions, and the topics within each; by agent, the agents,
// and the sessions within each. It lists the first maxListed sessions, and as
// many topics in all, and says when it leaves any out.
function rollUpGroups(
  reach: Reach,
  query: ThreadsQuery,
  grouping: ThreadGrouping,
  since: number | undefined,
): ThreadGroups {
  const byTopic = grouping === "topic";
  const { narrows, keeps } = conditionOf(query);
  // Each thread's place is numbered among the threads the list keeps alone:
  // the list's order is total, so that puts them as numbering every thread
  // would.
  const rows = listAll<GroupRow>(
    reach.db,
    `${threadsSeen(reached, leadOf(query, query.sort), narrows)},
     ${ranked(query.sort, query.reverse, true)}
     SELECT th.agent_name AS agent, th.session_name AS session,
       th.group_id, th.group_name,
       ${byTopic ? "th.topic" : "NULL"} AS topic,
       count(*) AS threads,
       count(*) FILTER (WHERE th.unread > 0) AS unread,
       max(th.ask_blocking AND t.audience_actor_id = :viewer) AS blocked,
       min(th.ask_priority_rank) AS priority_rank,
       min(th.archived) AS archived,
       max(th.last_seen_at) AS last_seen_at,
       max(th.quiet) AS quiet,
       min(th.place) AS place,
       ${since === undefined ? "NULL" : `count(*) FILTER (WHERE ${startedSince})`}
         AS started_since_count
     FROM (
       SELECT th.*, row_number() OVER (ORDER BY ${listOrder}) AS place
       FROM ranked th WHERE ${keeps}
     ) th
     JOIN threads t ON t.id = th.id
     GROUP BY th.agent_name, th.session_name${byTopic ? ", th.topic" : ""}`,
    {
      ...reach.scope,
      ...parametersOf(query, reach.viewing, reach.now),
      ...(since === undefined ? {} : { since }),
    },
  );
  // What holds each session: by session group, its group, no group being one
  // of its own; by agent, its agent; by session or by topic, nothing above it.
  const holders: Record<ThreadGrouping, (row: GroupRow) => string> = {
    session_group: (row) => `group:${row.group_id ?? ""}`,
    session: () => "",
    topic: () => "",
    agent: (row) => `agent:${row.agent}`,
  };
  const holder = holders[grouping];
  const sessions = new Map<string, { holder: string; place: number; topics: GroupRow[] }>();
  const holderPlaces = new Map<string, number>();
  for (const row of rows) {
    const key = `${row.agent}/${row.session}`;
    const session = sessions.get(key) ?? { holder: holder(row), place: row.place, topics: [] };
    session.place = Math.min(session.place, row.place);
    session.topics.push(row);
    sessions.set(key, session);
    holderPlaces.set(
      session.holder,
      Math.min(holderPlaces.get(session.holder) ?? row.place, row.place),
    );
  }
  const holderPlace = (session: { holder: string }) => holderPlaces.get(session.holder) ?? 0;
  const ordered = [...sessions.values()].sort(
    (a, b) => holderPlace(a) - holderPlace(b) || a.place - b.place,
  );
  let topicsLeft = maxListed;
  let truncated = ordered.length > maxListed;
  const listed = ordered.slice(0, maxListed).map(({ topics }) => {
    const byPlace = topics.sort((a, b) => a.place - b.place);
    const [first] = byPlace;
    const session = {
      agent: first?.agent ?? "",
      session: first?.session ?? "",
      ...(first === undefined || first.group_id === null
        ? {}
        : { group: { id: first.group_id, name: first.group_name ?? "" } }),
      rollup: composeRollup(byPlace.map(rollupOf)),
      presence: {
        ...(first === undefined || first.last_seen_at === null
          ? {}
          : { last_seen_at: formatTimestamp(first.last_seen_at) }),
        quiet: first?.quiet === 1,
      },
    };
    if (!byTopic) {
      return session;
    }
    const kept = byPlace.slice(0, Math.max(topicsLeft, 0));
    topicsLeft -= kept.length;
    truncated ||= kept.length < byPlace.length;
    return {
      ...session,
      topics: kept.map((row) => ({
        ...(row.topic === null ? {} : { topic: row.topic }),
        rollup: rollupOf(row),
      })),
    };
  });
  return { sessions: listed, truncated };
}

function rollupOf(row: GroupRow): Rollup {
  const top = row.priority_rank === null ? undefined : priority.options[row.priority_rank];
  return {
    threads: row.threads,
    unread: row.unread,
    blocked: row.blocked === 1,
    ...(top === undefined ? {} : { priority: top }),
    archived: row.archived === 1,
    ...(row.started_since_count === null ? {} : { started_since_count: row.started_since_count }),
  };
}
