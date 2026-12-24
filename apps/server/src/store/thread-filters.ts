import {
  type AskFilter,
  asksOn,
  type CodeLink,
  defaultSort,
  generalApiAddedIn,
  keepsAsks,
  noGroup,
  parseBranch,
  parsePullRequest,
  shortFormKey,
  type ThreadActionInput,
  type ThreadFilters,
  threadFilters,
  type ThreadSort,
} from "@wayfarerlabs/agention-api";
import type { Database, SqlRow } from "../database/database.ts";
import { invalidInput } from "../errors.ts";
import { type Identity, seesAskTypes, seesSnoozes, seesTests, sessionScope } from "../identity.ts";
import { type LinkKind, liveLinks } from "./code-links.ts";
import type { Store } from "./store.ts";
import {
  askOrder,
  effortRank,
  type Lead,
  testThread,
  threadsSeen,
  type ViewerAndCutoff,
  viewerAndCutoff,
  viewingOf,
} from "./thread-reads.ts";

// Every list is a query over the threads as the viewer sees them (seen, read
// as th), kept by the parts its query sets, then ordered. One definition of
// each part serves the list, its total, the counts of its filters' values and
// its groups.

// The tags each session carries, its own and its agent's, each once.
export const carriedTags = `(
  SELECT session_id, name FROM session_tags
  UNION SELECT s.id, a.name FROM agent_tags a JOIN sessions s ON s.agent_id = a.agent_id
)`;

// A part of a list: which threads it keeps, over seen as th, whether a
// list's filters turn it on, and whether it narrows base (threadsSeen), as a
// part whose keeps reads only what base holds of a thread can: the list then
// keeps threads by it before building the rest of their rows, rolling up
// their asks, and ranking them, so it builds only the threads it may keep. A
// part narrowing base that reads more fails to prepare.
interface Part {
  keeps: string;
  on: (query: ThreadFilters) => boolean;
  narrowsBase?: true;
}

// namedBy keeps the threads whose live messages name one of the entries of a
// kind, whose keys the parameter of the kind's name binds.
const namedBy = (kind: LinkKind) => `th.id IN (
  SELECT k.thread_id FROM ${liveLinks}
  WHERE k.kind = '${kind}' AND k.link_key IN (SELECT value FROM json_each(:${kind}))
)`;

// Search keeps the threads whose title holds every word of the search, or,
// searching what messages say too, those one of whose live messages does in
// its text and detail together. A replaced message's words stay in the
// index, which keeps no copy of them, so its rows join the live messages.
const searching = (query: ThreadFilters) => query.search !== undefined;
const titleMatch = (terms: string) =>
  `th.id IN (SELECT rowid FROM thread_titles WHERE thread_titles MATCH ${terms})`;
const messageMatch = (terms: string) => `th.id IN (
  SELECT message_texts.thread_id FROM message_texts
  JOIN live_messages l ON l.thread_id = message_texts.thread_id AND l.seq = message_texts.seq
  WHERE message_texts MATCH ${terms}
)`;
// The agent's title search binds search, every word a prefix term; the
// operator's search binds operator_search, where a thread's number is an
// exact term (ftsQuery).
const titleSearch = titleMatch(":search");
const operatorTitleSearch = titleMatch(":operator_search");
const operatorMessageSearch = messageMatch(":operator_search");

// Searching what messages say, a word naming a thread by its number, #123, or
// a message of it, #123.4, also keeps that thread when the search's other
// words match it as above, or when it has no others (searchNumbers).
const numberSearch = `EXISTS (
  SELECT 1 FROM json_each(:search_numbers) n
  WHERE n.value ->> 0 = th.id AND (n.value ->> 1 IS NULL
    OR ${titleMatch("n.value ->> 1")} OR ${messageMatch("n.value ->> 1")})
)`;

// sessionsNamed keeps the threads of the sessions a parameter binds as a JSON
// array of their names, each [agent, session] (namesOf), by the sessions'
// ids. It finds each session from its names by the agents' and sessions'
// unique indexes, reading no other session.
const sessionsNamed = (parameter: string) => `th.session_id IN (
  SELECT s.id FROM json_each(:${parameter}) n
  JOIN agents g ON g.name = n.value ->> 0
  JOIN sessions s ON s.agent_id = g.id AND s.name = n.value ->> 1
)`;

// The threads holding the viewer's live drafts, a reply's, which only the
// operator writes, so an agent viewing holds none.
const liveDrafts = `SELECT thread_id FROM drafts
  WHERE actor_id = :viewer AND thread_id IS NOT NULL AND content IS NOT NULL`;

// The parts of the operator's list. A list keeps the threads not archived for
// the viewer unless it includes archived ones, keeps only those with a draft,
// which finds every draft, or keeps only snoozed ones. It keeps the threads
// not snoozed for the viewer unless it keeps only snoozed ones, or only those
// with a draft. Each filter that is on adds its own part. While any filter on
// asks is on, it keeps the threads leading with an open ask, which only an
// ask meeting every one of them can be, and so only open threads.
const listParts = {
  // Measured, testing this in base costs more than it spares, even with most
  // threads archived, so it keeps rows of seen.
  not_archived: {
    keeps: "NOT th.archived",
    on: (query) => !query.include_archived && query.draft !== "only" && query.snoozed !== "only",
  },
  // Few threads are snoozed, so, as for not_archived, this keeps rows of
  // seen; keeping only snoozed ones narrows base to them.
  not_snoozed: {
    keeps: "NOT th.snoozed",
    on: (query) => query.snoozed === undefined && query.draft !== "only",
  },
  snoozed: { keeps: "th.snoozed", on: (query) => query.snoozed === "only", narrowsBase: true },
  search: {
    keeps: `${operatorTitleSearch} OR ${operatorMessageSearch} OR ${numberSearch}`,
    on: searching,
    narrowsBase: true,
  },
  status: { keeps: "th.status = :status", on: (query) => query.status !== undefined },
  settled: {
    keeps: "IIF(:settled = 'only', th.settled, NOT th.settled)",
    on: (query) => query.settled !== undefined,
    narrowsBase: true,
  },
  unread: { keeps: "th.unread > 0", on: (query) => query.unread },
  draft: {
    keeps: `IIF(:draft = 'only', th.id IN (${liveDrafts}), th.id NOT IN (${liveDrafts}))`,
    on: (query) => query.draft !== undefined,
    narrowsBase: true,
  },
  // A live message by the viewer beyond the other party's read mark, and for
  // stranded, while the session is quiet, has no active credential or has
  // stopped.
  agent_read: {
    keeps: "IIF(:agent_read = 'stranded', th.stranded, th.unread_by_other)",
    on: (query) => query.agent_read !== undefined,
  },
  // Agents, sessions, and topics keep threads by their sessions' ids, so
  // narrowing base finds those sessions' threads by index rather than reading
  // every thread.
  agent: {
    keeps: `th.session_id IN (
      SELECT s.id FROM sessions s JOIN agents g ON g.id = s.agent_id
      WHERE g.name IN (SELECT value FROM json_each(:agent))
    )`,
    on: (query) => query.agent !== undefined,
    narrowsBase: true,
  },
  session: {
    keeps: sessionsNamed("session"),
    on: (query) => query.session !== undefined,
    narrowsBase: true,
  },
  topic: {
    keeps: `${sessionsNamed("topic_sessions")}
      AND th.agent_name || '/' || th.session_name || '/' || th.topic
        IN (SELECT value FROM json_each(:topic))`,
    on: (query) => query.topic !== undefined,
    narrowsBase: true,
  },
  pull_request: {
    keeps: namedBy("pull_request"),
    on: (query) => query.pull_request !== undefined,
    narrowsBase: true,
  },
  branch: {
    keeps: namedBy("branch"),
    on: (query) => query.branch !== undefined,
    narrowsBase: true,
  },
  // A session in no group counts as in the group 0, which no group's id is.
  session_group: {
    keeps: "COALESCE(th.group_id, 0) IN (SELECT value FROM json_each(:session_group))",
    on: (query) => query.session_group !== undefined,
    narrowsBase: true,
  },
  tag: {
    keeps: `th.session_id IN (
      SELECT session_id FROM ${carriedTags} WHERE name IN (SELECT value FROM json_each(:tag))
    )`,
    on: (query) => query.tag !== undefined,
    narrowsBase: true,
  },
  asks: { keeps: "th.lead_number IS NOT NULL", on: keepsAsks },
} satisfies Record<string, Part>;

type Parts = Record<keyof typeof listParts, Part>;

// The parts of a session's list, which its agent reads: its search stays on
// titles.
const sessionParts: Parts = {
  ...listParts,
  search: { keeps: titleSearch, on: searching, narrowsBase: true },
};

// checkFiltersVersion refuses the snoozed and ask_type filters from a request
// stating a version of the general API from before each, whose server would
// ignore it (generalApiAddedIn). field names where the request carries the
// filters, when they are not its own fields.
export function checkFiltersVersion(
  identity: Identity,
  filters: Pick<ThreadFilters, "snoozed" | "ask_type">,
  field?: string,
): void {
  if (filters.snoozed !== undefined && !seesSnoozes(identity)) {
    throw invalidInput(
      field === undefined ? "snoozed" : `${field}.snoozed`,
      `is new in version ${generalApiAddedIn.snooze} of the general API; ` +
        "state that version to list snoozed threads",
    );
  }
  if (filters.ask_type !== undefined && !seesAskTypes(identity)) {
    throw invalidInput(
      field === undefined ? "ask_type" : `${field}.ask_type`,
      `is new in version ${generalApiAddedIn.askTypes} of the general API; ` +
        "state that version to list threads by the type of their open asks",
    );
  }
}

// What each filter on asks keeps of open asks, over open_asks as o, at the
// value the query binds for it: ask_type and priority each bind their set as a
// JSON array.
const askKeeps: Record<AskFilter, string> = {
  ask_type: "o.type IN (SELECT value FROM json_each(:ask_type))",
  priority: "o.priority IN (SELECT value FROM json_each(:priority))",
  impact: "o.impact = :impact",
  overdue: "o.answer_by < :now",
  effort: `${effortRank("o.effort")} <= ${effortRank(":effort")}`,
};

// The filters with none on.
export const unfiltered = threadFilters.parse({});

// partsOn are the parts a query's filters turn on, of the operator's list
// unless scope is "session".
function partsOn(query: ThreadFilters, scope: "operator" | "session" = "operator"): Part[] {
  const parts = scope === "session" ? sessionParts : listParts;
  return Object.values(parts).filter((part) => part.on(query));
}

// allOf is the condition that keeps the threads every part given keeps.
function allOf(parts: readonly Part[]): string {
  return parts.length === 0 ? "1" : parts.map((part) => `(${part.keeps})`).join(" AND ");
}

// where is the condition the operator's list keeps threads by under a
// query, over seen: that of every part its filters turn on.
export function where(query: ThreadFilters): string {
  return allOf(partsOn(query));
}

// A list's condition in two: what narrows base, which threadsSeen keeps
// threads by before building the rest of their rows, and what keeps the rows
// of seen after. Together they are where's.
interface Condition {
  narrows: string;
  keeps: string;
}

// conditionOf splits a query's condition, as where reads it, for the
// operator's list unless scope is "session".
export function conditionOf(
  query: ThreadFilters,
  scope: "operator" | "session" = "operator",
): Condition {
  const on = partsOn(query, scope);
  return {
    narrows: allOf(on.filter((part) => part.narrowsBase === true)),
    keeps: allOf(on.filter((part) => part.narrowsBase !== true)),
  };
}

// askConditions is what an open ask must meet for the filters on asks.
function askConditions(filters: readonly AskFilter[]): string {
  return filters.length === 0 ? "1" : filters.map((filter) => askKeeps[filter]).join(" AND ");
}

// The order a thread's open asks are taken in to find the one it leads with,
// over open_asks as o, for each order of the list: due puts asks with an
// answer-by first, soonest first; effort those stating an effort first,
// quickest first; and then, as for the others, the most pressing first.
const leadOrders: Record<ThreadSort, string> = {
  priority: askOrder,
  due: `o.answer_by IS NULL, o.answer_by, ${askOrder}`,
  effort: `o.effort IS NULL, ${effortRank("o.effort")}, ${askOrder}`,
  latest: askOrder,
  created: askOrder,
};

// leadOf says which open ask a thread leads with: of the asks a query's
// filters on asks keep, the first in the order's own. Reversing the order
// changes no thread's lead.
export function leadOf(query: ThreadFilters, sort: ThreadSort): Lead {
  return { keeps: askConditions(asksOn(query)), order: leadOrders[sort] };
}

// numberWord reads the thread a word of search text names by its number,
// #123, or by a message of it, #123.4, written in a sentence's punctuation
// as (#123) or #123. are, or nothing for any other word. A number past any
// thread's is no thread's.
function numberWord(word: string): number | undefined {
  const digits = /^\(?#(\d{1,16})(?:\.\d{1,16})?\)?[.,;:!?]*$/u.exec(word)?.[1];
  const id = Number(digits);
  return digits !== undefined && Number.isSafeInteger(id) && id >= 1 ? id : undefined;
}

// ftsQuery writes search text as a full-text query that holds no syntax of
// its own: each word, split on white space, quoted as a prefix term, and all
// of them required. For the operator's search (exactNumbers), a word naming
// a thread or a message by its number (numberWord) is an exact term instead,
// so #12 does not find 123; the agent's title search keeps every word a
// prefix term. The search filter refuses text without a character other
// than white space, so the query holds a word: one with none is a syntax
// error to the full-text index.
export function ftsQuery(text: string, { exactNumbers = false } = {}): string {
  return text
    .split(/\s+/u)
    .filter((word) => word !== "")
    .map((word) => {
      const exact = exactNumbers && numberWord(word) !== undefined;
      return `"${word.replaceAll('"', '""')}"${exact ? "" : "*"}`;
    })
    .join(" ");
}

// searchNumbers finds the words of search text that name a thread by its
// number (numberWord), and binds them as a JSON array of each thread's
// number with the text's other words as a full-text query, or null when it
// has none.
export function searchNumbers(text: string): string {
  const words = text.split(/\s+/u).filter((word) => word !== "");
  const numbers = words.flatMap((word, index) => {
    const id = numberWord(word);
    if (id === undefined) {
      return [];
    }
    const others = words.filter((_, other) => other !== index).join(" ");
    return [[id, others === "" ? null : ftsQuery(others, { exactNumbers: true })]];
  });
  return JSON.stringify(numbers);
}

export type Parameters = Record<string, string | number | null>;

// linkKeysOf binds the keys of a filter's short forms as a JSON array. The
// filter's schema refused any short form that does not parse.
function linkKeysOf(
  shortForms: string[] | undefined,
  parse: (text: string) => CodeLink | undefined,
): string {
  return JSON.stringify((shortForms ?? []).map((text) => shortFormKey(text, parse)));
}

// namesOf binds the sessions of a filter's paths, agent/session or
// agent/session/topic, as a JSON array of each one's names, [agent, session]
// (sessionsNamed). The filter's schema refused any path that does not parse.
function namesOf(paths: string[] | undefined): string {
  return JSON.stringify((paths ?? []).map((path) => path.split("/").slice(0, 2)));
}

// The threads a list reaches, over threads as t: those of every session the
// viewer reaches, bound by sessionScope. threadsSeen leaves out test threads
// for every viewer but their own session.
export const reached =
  "(:all_sessions = 1 OR t.session_id IN (SELECT value FROM json_each(:session_ids)))";

// The threads of one session as its own list reaches them: every one, its
// test threads too when the identity sees them (seesTests): a session's own
// read through a version of the general API from before them leaves them out.
export function inSession(identity: Identity): string {
  const own = "t.session_id = :session_id";
  return seesTests(identity) ? own : `${own} AND NOT ${testThread("t")}`;
}

// parametersOf gives the values a query's parts and filters bind, beside the
// viewer and the quiet cut-off, and the time, which overdue compares answer-by
// times with.
export function parametersOf(
  query: ThreadFilters,
  viewing: ViewerAndCutoff,
  now: number,
): Parameters {
  return {
    ...viewing,
    now,
    search: query.search === undefined ? null : ftsQuery(query.search),
    operator_search:
      query.search === undefined ? null : ftsQuery(query.search, { exactNumbers: true }),
    search_numbers: searchNumbers(query.search ?? ""),
    status: query.status ?? null,
    settled: query.settled ?? null,
    draft: query.draft ?? null,
    agent_read: query.agent_read ?? null,
    ask_type: JSON.stringify(query.ask_type ?? []),
    priority: JSON.stringify(query.priority ?? []),
    impact: query.impact ?? null,
    effort: query.effort ?? null,
    agent: JSON.stringify(query.agent ?? []),
    session: namesOf(query.session),
    topic: JSON.stringify(query.topic ?? []),
    topic_sessions: namesOf(query.topic),
    session_group: JSON.stringify(
      (query.session_group ?? []).map((group) => (group === noGroup ? 0 : group)),
    ),
    tag: JSON.stringify(query.tag ?? []),
    pull_request: linkKeysOf(query.pull_request, parsePullRequest),
    branch: linkKeysOf(query.branch, parseBranch),
  };
}

// listAll mirrors Database.all while allowing surplus named parameters, since
// every list query receives the full filter parameter bag and names only those
// its active parts use.
export function listAll<T extends SqlRow<T>>(
  db: Database,
  sql: string,
  parameters: Parameters,
): T[] {
  const statement = db.prepare(sql);
  statement.setAllowUnknownNamedParameters(true);
  return statement.all(parameters) as T[];
}

// What a list's statements need besides its query: the database, the viewer
// and the quiet cut-off, the time, and the sessions the viewer reaches.
export interface Reach {
  db: Database;
  viewing: ViewerAndCutoff;
  now: number;
  scope: Parameters;
}

// reachOf is what a list's statements need for the identity, now.
export function reachOf(store: Store, identity: Identity, now: number): Reach {
  return {
    db: store.db,
    viewing: viewingOf(store, identity, now),
    now,
    scope: sessionScope(identity),
  };
}

// totalOf counts the threads a query's list holds, of those scope admits: by
// default every session the viewer reaches.
export function totalOf(reach: Reach, query: ThreadFilters, scope = reached): number {
  const { narrows, keeps } = conditionOf(query);
  const [row] = listAll<{ total: number }>(
    reach.db,
    `${threadsSeen(scope, leadOf(query, defaultSort), narrows)}
     SELECT count(*) AS total FROM seen th WHERE ${keeps}`,
    { ...reach.scope, ...parametersOf(query, reach.viewing, reach.now) },
  );
  if (row === undefined) {
    throw new Error("expected a row, found none");
  }
  return row.total;
}

// threadKept says whether the operator's list, under these filters, keeps
// the thread, as the viewer sees it now: the list's own total, scoped to the
// one thread, so no filter is written twice; it never keeps a test thread,
// which threadsSeen holds for its session alone. The filters may be a whole view,
// whose order and grouping play no part, since the list keeps a thread by
// its filters alone. The caller runs it in its transaction.
export function threadKept(
  store: Store,
  threadId: number,
  viewer: number,
  filters: ThreadFilters,
  now: number,
): boolean {
  const reach = {
    db: store.db,
    viewing: viewerAndCutoff(store, viewer, now),
    now,
    scope: { thread: threadId },
  };
  return totalOf(reach, filters, "t.id = :thread") > 0;
}

// matchingThreads lists the threads the operator's list holds with the
// filters given, across every session the identity reaches, by agent, session
// and number, each through its latest message at or before the position
// given, leaving out a thread with none: at most limit, and one more when it
// holds more. The caller runs it in its transaction, having authorized the
// identity.
export function matchingThreads(
  store: Store,
  identity: Identity,
  filters: ThreadFilters,
  position: number,
  now: number,
  limit: number,
): ThreadActionInput["threads"] {
  const reach = reachOf(store, identity, now);
  const { narrows, keeps } = conditionOf(filters);
  return listAll<ThreadActionInput["threads"][number]>(
    reach.db,
    `${threadsSeen(reached, leadOf(filters, defaultSort), narrows)}
     SELECT * FROM (
       SELECT th.id AS thread_id,
         (SELECT max(p.seq) FROM message_positions p WHERE p.thread_id = th.id AND p.pos <= :as_of)
           AS through
       FROM seen th WHERE ${keeps}
     ) WHERE through IS NOT NULL
     ORDER BY thread_id LIMIT :limit`,
    {
      ...reach.scope,
      ...parametersOf(filters, reach.viewing, now),
      as_of: position,
      limit: limit + 1,
    },
  );
}
