import type { SessionNameMatch, SessionNames, SessionNamesQuery } from "@wayfarerlabs/agention-api";
import { authorizeScope, type Identity } from "../identity.ts";
import type { Store } from "./store.ts";

// Finding agents and sessions by name, for the operator, across every agent
// and session, not only those the sessions view's page lists. A fragment can
// fall anywhere in a name, so no index finds it: a search tests every agent's
// and session's name, or every one of an agent's sessions, and sorts those
// holding it. A name is short and the test a plain substring search, so even
// a broad search of many sessions answers in milliseconds.

// Every agent and session, each with the name a search matches, a session's
// own beside its agent's. Those starting with the fragment come first, then
// those holding it later on, each by the name matched, an agent before its
// namesake session, and sessions sharing a name by their agents'.
const everyName = `
  WITH names AS (
    SELECT name AS agent, NULL AS session, name AS matched FROM agents
    UNION ALL
    SELECT a.name, s.name, s.name FROM sessions s JOIN agents a ON a.id = s.agent_id
  )
  SELECT agent, session FROM names WHERE instr(matched, :fragment) > 0
  ORDER BY instr(matched, :fragment) > 1, matched, session IS NOT NULL, agent
  LIMIT :limit`;

// One agent's sessions, in the same order.
const agentSessions = `
  SELECT :agent AS agent, name AS session FROM sessions
  WHERE agent_id = (SELECT id FROM agents WHERE name = :agent) AND instr(name, :fragment) > 0
  ORDER BY instr(name, :fragment) > 1, name
  LIMIT :limit`;

interface NameRow {
  agent: string;
  session: string | null;
}

const matchOf = (row: NameRow): SessionNameMatch =>
  row.session === null
    ? { kind: "agent", agent: row.agent }
    : { kind: "session", agent: row.agent, session: row.session };

// findSessionNames finds at most limit agents and sessions whose names hold
// the text searched for, ignoring case, in everyName's order. Text naming an
// agent before a slash finds only that agent's sessions.
export function findSessionNames(
  store: Store,
  identity: Identity,
  query: SessionNamesQuery,
): SessionNames {
  const { db } = store;
  return db.transaction(() => {
    authorizeScope(db, identity, "sessions:read", store.clock());
    const text = (query.search ?? "").toLowerCase();
    const slash = text.indexOf("/");
    const bound = { fragment: text.slice(slash + 1), limit: query.limit };
    const rows =
      slash < 0
        ? db.prepare(everyName).all(bound)
        : db.prepare(agentSessions).all({ ...bound, agent: text.slice(0, slash) });
    return { matches: (rows as unknown as NameRow[]).map(matchOf) };
  });
}
