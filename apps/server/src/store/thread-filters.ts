import {
  type AskFilter,
  asksOn,
  type CodeLink,
  keepsAsks,
  noGroup,
  parseBranch,
  parsePullRequest,
  shortFormKey,
  type ThreadFilters,
  threadFilters,
  type ThreadSort,
} from "@wayfarerlabs/agention-api";
import type { Database, SqlRow } from "../database/database.ts";
import { type Identity, seesTests, sessionScope } from "../identity.ts";
import { type LinkKind, liveLinks } from "./code-links.ts";
import type { Store } from "./store.ts";
import {
  askOrder,
  effortRank,
  type Lead,
  testThread,
  type ViewerAndCutoff,
  viewerAndCutoff,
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

// A part of a list: which threads it keeps, over seen as th, and whether a
// list's filters turn it on.
interface Part {
  keeps: string;
  on: (query: ThreadFilters) => boolean;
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

// The threads holding the viewer's live drafts, a reply's, which only the
// operator writes, so an agent viewing holds none.
const liveDrafts = `SELECT thread_id FROM drafts
  WHERE actor_id = :viewer AND thread_id IS NOT NULL AND content IS NOT NULL`;

// Parameterized predicates shared by listParts and the batched countThreads
// query so list filtering and filter counts always execute the same SQL.
const statusKeeps = (param = ":status") => `th.status = ${param}`;
const settledKeeps = (param = ":settled") => `IIF(${param} = 'only', th.settled, NOT th.settled)`;
const draftKeeps = (param = ":draft") =>
  `IIF(${param} = 'only', th.id IN (${liveDrafts}), th.id NOT IN (${liveDrafts}))`;
const agentReadKeeps = (param = ":agent_read") =>
  `IIF(${param} = 'stranded', th.stranded, th.unread_by_other)`;

// The parts of the operator's list. A list keeps the threads not archived for
// the viewer unless it includes archived ones, or keeps only those with a
// draft, which finds every draft. Each filter that is on adds its own part.
// While any filter on asks is on, it keeps the threads leading with an open
// ask, which only an ask meeting every one of them can be, and so only open
// threads.
export const listParts = {
  not_archived: {
    keeps: "NOT th.archived",
    on: (query) => !query.include_archived && query.draft !== "only",
  },
  search: {
    keeps: `${operatorTitleSearch} OR ${operatorMessageSearch} OR ${numberSearch}`,
    on: searching,
  },
  status: { keeps: statusKeeps(), on: (query) => query.status !== undefined },
  settled: {
    keeps: settledKeeps(),
    on: (query) => query.settled !== undefined,
  },
  unread: { keeps: "th.unread > 0", on: (query) => query.unread },
  draft: {
    keeps: draftKeeps(),
    on: (query) => query.draft !== undefined,
  },
  // A live message by the viewer beyond the other party's read mark, and for
  // stranded, while the session is quiet, has no active credential or has
  // stopped.
  agent_read: {
    keeps: agentReadKeeps(),
    on: (query) => query.agent_read !== undefined,
  },
  agent: {
    keeps: "th.agent_name IN (SELECT value FROM json_each(:agent))",
    on: (query) => query.agent !== undefined,
  },
  session: {
    keeps: "th.agent_name || '/' || th.session_name IN (SELECT value FROM json_each(:session))",
    on: (query) => query.session !== undefined,
  },
  topic: {
    keeps: `th.agent_name || '/' || th.session_name || '/' || th.topic
      IN (SELECT value FROM json_each(:topic))`,
    on: (query) => query.topic !== undefined,
  },
  pull_request: {
    keeps: namedBy("pull_request"),
    on: (query) => query.pull_request !== undefined,
  },
  branch: { keeps: namedBy("branch"), on: (query) => query.branch !== undefined },
  // A session in no group counts as in the group 0, which no group's id is.
  session_group: {
    keeps: "COALESCE(th.group_id, 0) IN (SELECT value FROM json_each(:session_group))",
    on: (query) => query.session_group !== undefined,
  },
  tag: {
    keeps: `th.session_id IN (
      SELECT session_id FROM ${carriedTags} WHERE name IN (SELECT value FROM json_each(:tag))
    )`,
    on: (query) => query.tag !== undefined,
  },
  asks: { keeps: "th.lead_number IS NOT NULL", on: keepsAsks },
} satisfies Record<string, Part>;

export type Parts = Record<keyof typeof listParts, Part>;

// The parts of a session's list, which its agent reads: its search stays on
// titles.
export const sessionParts: Parts = { ...listParts, search: { keeps: titleSearch, on: searching } };

// What each filter on asks keeps of open asks, over open_asks as o, at the
// value the query binds for it: priority binds its set as a JSON array.
const askKeeps = {
  priority: (param = ":priority") => `o.priority IN (SELECT value FROM json_each(${param}))`,
  impact: (param = ":impact") => `o.impact = ${param}`,
  overdue: () => "o.answer_by < :now",
  effort: (param = ":effort") => `${effortRank("o.effort")} <= ${effortRank(param)}`,
} satisfies Record<AskFilter, (param?: string) => string>;

// The filters with none on.
export const unfiltered = threadFilters.parse({});

// where is the condition a query's list keeps threads by: that of every part
// its filters turn on, of the operator's list unless the parts given are
// another's.
export function where(query: ThreadFilters, parts: Parts = listParts): string {
  const on: Part[] = Object.values(parts).filter((part) => part.on(query));
  return on.length === 0 ? "1" : on.map((part) => `(${part.keeps})`).join(" AND ");
}

// askConditions is what an open ask must meet for the filters on asks.
function askConditions(filters: readonly AskFilter[]): string {
  return filters.length === 0 ? "1" : filters.map((filter) => askKeeps[filter]()).join(" AND ");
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
    priority: JSON.stringify(query.priority ?? []),
    impact: query.impact ?? null,
    effort: query.effort ?? null,
    agent: JSON.stringify(query.agent ?? []),
    session: JSON.stringify(query.session ?? []),
    topic: JSON.stringify(query.topic ?? []),
    session_group: JSON.stringify(
      (query.session_group ?? []).map((group) => (group === noGroup ? 0 : group)),
    ),
    tag: JSON.stringify(query.tag ?? []),
    pull_request: linkKeysOf(query.pull_request, parsePullRequest),
    branch: linkKeysOf(query.branch, parseBranch),
  };
}

// listStatement prepares one of a list's statements. Each takes every
// parameter a list binds, of which it names only those its query's parts
// and filters use, so it allows the others; every other statement keeps
// node:sqlite's refusal of a parameter it does not name.
export function listStatement(db: Database, sql: string) {
  const statement = db.prepare(sql);
  statement.setAllowUnknownNamedParameters(true);
  return statement;
}

export function listAll<T extends SqlRow<T>>(
  db: Database,
  sql: string,
  parameters: Parameters,
): T[] {
  return listStatement(db, sql).all(parameters) as T[];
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
    viewing: viewerAndCutoff(store, identity.actor, now),
    now,
    scope: sessionScope(identity),
  };
}

function sameStringList(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  return (
    a === b ||
    (a !== undefined && b !== undefined && a.length === b.length && a.every((v, i) => v === b[i]))
  );
}

// scalarCondition builds the WHERE predicate over seen (th) for a candidate
// filter state whose scalar or ask-filter choices differ from query, reusing
// the same predicate builders as listParts and askKeeps and binding any varied
// value as a named parameter through bind.
export function scalarCondition(
  query: ThreadFilters,
  change: Partial<ThreadFilters>,
  bind: (name: string, value: string) => string,
): string {
  const candidate: ThreadFilters = { ...query, ...change };
  const clauses: string[] = [];
  for (const [name, part] of Object.entries(listParts) as [keyof Parts, Part][]) {
    if (!part.on(candidate)) {
      continue;
    }
    switch (name) {
      case "status":
        clauses.push(
          `(${candidate.status === query.status ? part.keeps : statusKeeps(bind(`c_status_${candidate.status}`, candidate.status!))})`,
        );
        break;
      case "settled":
        clauses.push(
          `(${candidate.settled === query.settled ? part.keeps : settledKeeps(bind(`c_settled_${candidate.settled}`, candidate.settled!))})`,
        );
        break;
      case "draft":
        clauses.push(
          `(${candidate.draft === query.draft ? part.keeps : draftKeeps(bind(`c_draft_${candidate.draft}`, candidate.draft!))})`,
        );
        break;
      case "agent_read":
        clauses.push(
          `(${candidate.agent_read === query.agent_read ? part.keeps : agentReadKeeps(bind(`c_agent_read_${candidate.agent_read}`, candidate.agent_read!))})`,
        );
        break;
      case "asks": {
        const samePriority = sameStringList(candidate.priority, query.priority);
        const sameAsks =
          samePriority &&
          candidate.impact === query.impact &&
          candidate.overdue === query.overdue &&
          candidate.effort === query.effort;
        if (sameAsks) {
          clauses.push(`(${part.keeps})`);
        } else {
          const askPredicates = asksOn(candidate).map((filter) => {
            switch (filter) {
              case "priority":
                return samePriority
                  ? askKeeps.priority()
                  : askKeeps.priority(
                      bind(
                        `c_priority_${(candidate.priority ?? []).join("_")}`,
                        JSON.stringify(candidate.priority),
                      ),
                    );
              case "impact":
                return candidate.impact === query.impact
                  ? askKeeps.impact()
                  : askKeeps.impact(bind(`c_impact_${candidate.impact}`, candidate.impact!));
              case "overdue":
                return askKeeps.overdue();
              case "effort":
                return candidate.effort === query.effort
                  ? askKeeps.effort()
                  : askKeeps.effort(bind(`c_effort_${candidate.effort}`, candidate.effort!));
            }
          });
          clauses.push(
            `(EXISTS (SELECT 1 FROM open_asks o WHERE o.thread_id = th.id AND ${askPredicates.join(" AND ")}))`,
          );
        }
        break;
      }
      default:
        clauses.push(`(${part.keeps})`);
    }
  }
  return clauses.length === 0 ? "1" : clauses.join(" AND ");
}
