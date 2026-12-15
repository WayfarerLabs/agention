import {
  groupingHeaders,
  type HeaderCount,
  type HeaderKind,
  headerDrawnFrom,
  type ThreadFolds,
  type ThreadGrouping,
} from "@wayfarerlabs/agention-api";
import type { Parameters } from "./thread-filters.ts";

// The folds of a grouped list as one device shows it (threadFolds in
// packages/api), which the threads above and below one skip: a thread is
// folded away while any header above it that the list draws is folded, the
// headers drawn as groupingHeaders says. A header is folded when folds says
// folded and folds_except leaves its name out, or folds says unfolded and
// folds_except names it.

// Each header's name, built over the threads kept as k as groupHeader,
// agentHeader, sessionHeader and topicHeader build it, so a name no header
// has matches nothing.
const headerNames: Record<HeaderKind, string> = {
  group: "'group:' || COALESCE(CAST(k.group_id AS TEXT), 'none')",
  agent: "'agent:' || k.agent_name",
  session: "'session:' || k.agent_name || '/' || k.session_name",
  topic: "'topic:' || k.agent_name || '/' || k.session_name || ':' || COALESCE(k.topic, '')",
};

// What each count joins to the threads kept as k, over the threads kept as
// kept, and the column holding it: the session groups the list holds, no
// group being one; each session's topics, no topic being one; and each
// agent's sessions. Each counts only the threads the list's filters keep
// (kept_by_filters), as the list draws its headers by them, so a thread kept
// only as the one asked around, such as one read out of a list kept to the
// unread, draws no header the list does not.
const counts: Record<HeaderCount, { join: string; column: string }> = {
  groups: {
    join: `CROSS JOIN (
      SELECT count(DISTINCT COALESCE(group_id, 0)) AS fold_groups FROM kept WHERE kept_by_filters
    ) fold_whole`,
    column: "fold_groups",
  },
  topics: {
    join: `LEFT JOIN (
      SELECT session_id AS fold_session, count(DISTINCT COALESCE(topic, '')) AS fold_topics
      FROM kept WHERE kept_by_filters GROUP BY session_id
    ) fold_per_session ON fold_per_session.fold_session = k.session_id`,
    column: "fold_topics",
  },
  sessions: {
    join: `LEFT JOIN (
      SELECT agent_name AS fold_agent, count(DISTINCT session_id) AS fold_sessions
      FROM kept WHERE kept_by_filters GROUP BY agent_name
    ) fold_per_agent ON fold_per_agent.fold_agent = k.agent_name`,
    column: "fold_sessions",
  },
};

// foldsGiven names the field of a query that names folds, if one does, which
// a request stating a version before them is refused for.
export const foldsGiven = (folds: Partial<ThreadFolds>): "folds" | "folds_except" | undefined =>
  folds.folds !== undefined
    ? "folds"
    : folds.folds_except !== undefined
      ? "folds_except"
      : undefined;

// foldedAway gives the statement selecting the threads kept, over kept, each
// with folded_away, whether a folded header the list draws hides it, and the
// parameters it reads; or none while no header is folded, as without a
// grouping.
export function foldedAway(
  grouping: ThreadGrouping | undefined,
  folds: Partial<ThreadFolds>,
): { select: string; parameters: Parameters } | undefined {
  if (grouping === undefined || (folds.folds !== "folded" && folds.folds_except === undefined)) {
    return undefined;
  }
  const headers = groupingHeaders[grouping];
  const folded = headers.map(({ heads, counts: counted }) => {
    const named = `(${headerNames[heads]} IN (SELECT value FROM json_each(:folds_except)))`;
    const shut = `(:folds_folded <> ${named})`;
    return counted === undefined
      ? shut
      : `(${counts[counted].column} >= ${headerDrawnFrom} AND ${shut})`;
  });
  const joins = headers.flatMap(({ counts: counted }) =>
    counted === undefined ? [] : [counts[counted].join],
  );
  return {
    select: `SELECT k.*, (${folded.join(" OR ")}) AS folded_away FROM kept k ${joins.join("\n")}`,
    parameters: {
      folds_folded: folds.folds === "folded" ? 1 : 0,
      folds_except: JSON.stringify(folds.folds_except ?? []),
    },
  };
}
