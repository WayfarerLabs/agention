import {
  maxListed,
  type SessionNameMatch,
  sessionNamesQuery,
  sessionsQuery,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../errors.ts";
import { findSessionNames } from "./session-names.ts";
import { getSession, listSessions } from "./sessions.ts";
import { type Agent, Fixture } from "./test-fixture.ts";

// Reading one session, and finding agents and sessions by name, each
// reaching past what an agent's list holds.

let fixture: Fixture;
let agent: Agent;

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
  agent = fixture.registerAgent("builder", "main");
});

afterEach(() => {
  fixture.close();
});

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) {
      return error.code;
    }
    throw error;
  }
  throw new Error("expected the operation to fail");
}

const read = (target = agent.target, identity = fixture.operator) =>
  getSession(fixture.store, identity, target);

const find = (query: Record<string, string>, identity = fixture.operator) =>
  findSessionNames(fixture.store, identity, sessionNamesQuery.parse(query)).matches;

// A match, written agent or agent/session.
const written = (match: SessionNameMatch) =>
  match.kind === "agent" ? match.agent : `${match.agent}/${match.session}`;

const found = (query: Record<string, string>) => find(query).map(written);

// registerSessions registers an agent's sessions, by name, directly in the
// tables, as many as a list leaves out take too long to register one by one.
function registerSessions(agentName: string, names: readonly string[]): void {
  const db = fixture.db;
  const now = fixture.store.clock();
  db.prepare("INSERT OR IGNORE INTO agents (name, created_at) VALUES (?, ?)").run(agentName, now);
  const insert = db.prepare(
    `INSERT INTO sessions (agent_id, name, created_at)
     VALUES ((SELECT id FROM agents WHERE name = ?), ?, ?)`,
  );
  const actor = db.prepare("INSERT INTO actors (session_id) VALUES (?)");
  db.transaction(() => {
    for (const name of names) {
      actor.run(Number(insert.run(agentName, name, now).lastInsertRowid));
    }
  });
}

describe("getSession", () => {
  it("reads a session as the sessions view lists it", () => {
    fixture.report(agent, { state: "working", title: "Retire invoices" });
    fixture.createThread(agent, { title: "Pick a database" });
    fixture.seen(agent);
    const listed = listSessions(fixture.store, fixture.operator, sessionsQuery.parse({})).agents[0]
      ?.sessions[0];
    expect(listed?.session).toBe("main");
    expect(read()).toEqual(listed);
  });

  it(`reads a session its agent's list of ${maxListed} leaves out`, () => {
    registerSessions(
      "builder",
      Array.from({ length: maxListed }, (_, index) => `listed-${String(index).padStart(3, "0")}`),
    );
    const past = fixture.registerAgent("builder", "past");
    fixture.report(past, { state: "stopped", outcome: "completed" });
    const [builder] = listSessions(fixture.store, fixture.operator, sessionsQuery.parse({})).agents;
    expect(builder?.truncated).toBe(true);
    expect(builder?.sessions.some((each) => each.session === "past")).toBe(false);
    const session = read(past.target);
    expect(session.session).toBe("past");
    expect(session.registrations).toHaveLength(1);
    expect(session.status?.state).toBe("stopped");
  });

  it("is not found for a session or an agent that does not exist", () => {
    expect(codeOf(() => read({ agent: "builder", session: "gone" }))).toBe("not_found");
    expect(codeOf(() => read({ agent: "nobody", session: "main" }))).toBe("not_found");
  });

  it("is refused to an agent, which holds no sessions scope", () => {
    expect(codeOf(() => read(agent.target, agent.identity))).toBe("insufficient_scope");
  });
});

describe("findSessionNames", () => {
  beforeEach(() => {
    registerSessions("builder", ["release", "web-build", "docs"]);
    registerSessions("rebuild", ["main", "build"]);
    registerSessions("reviewer", ["builder-check"]);
  });

  it("finds agents and sessions whose names hold the text, those starting with it first", () => {
    expect(found({ search: "build" })).toEqual([
      // Starting with it, by name.
      "rebuild/build",
      "builder",
      "reviewer/builder-check",
      // Holding it later on.
      "rebuild",
      "builder/web-build",
    ]);
  });

  it("ignores case", () => {
    expect(found({ search: "BUILD" })).toEqual(found({ search: "build" }));
    expect(found({ search: "Builder/REL" })).toEqual(["builder/release"]);
  });

  it("orders sessions sharing a name by their agents'", () => {
    expect(found({ search: "main" })).toEqual(["builder/main", "rebuild/main"]);
  });

  it("puts an agent before its namesake session", () => {
    registerSessions("docs", ["notes"]);
    expect(found({ search: "docs" })).toEqual(["docs", "builder/docs"]);
  });

  it("narrows to an agent's sessions by its name and a slash", () => {
    expect(found({ search: "builder/e" })).toEqual(["builder/release", "builder/web-build"]);
    expect(found({ search: "Builder/E" })).toEqual(found({ search: "builder/e" }));
  });

  it("finds every session of an agent named with nothing after its slash, by name", () => {
    expect(found({ search: "builder/" })).toEqual([
      "builder/docs",
      "builder/main",
      "builder/release",
      "builder/web-build",
    ]);
    expect(found({ search: "rebuild/" })).toEqual(["rebuild/build", "rebuild/main"]);
  });

  it("finds nothing for an agent that does not exist, or text no name holds", () => {
    expect(found({ search: "nobody/" })).toEqual([]);
    expect(found({ search: "zzz" })).toEqual([]);
  });

  it("answers at most its limit, the first in order", () => {
    expect(found({ search: "build", limit: "2" })).toEqual(["rebuild/build", "builder"]);
    expect(found({ search: "build", limit: "4" })).toEqual([
      "rebuild/build",
      "builder",
      "reviewer/builder-check",
      "rebuild",
    ]);
  });

  it("answers twenty by default", () => {
    registerSessions(
      "many",
      Array.from({ length: 30 }, (_, index) => `item-${String(index).padStart(2, "0")}`),
    );
    expect(find({ search: "item" })).toHaveLength(20);
  });

  it(`reaches sessions past the ${maxListed} an agent's list holds`, () => {
    registerSessions(
      "builder",
      Array.from({ length: maxListed }, (_, index) => `listed-${String(index).padStart(3, "0")}`),
    );
    registerSessions("builder", ["zz-past"]);
    expect(found({ search: "zz-past" })).toEqual(["builder/zz-past"]);
    expect(found({ search: "builder/zz" })).toEqual(["builder/zz-past"]);
  });

  it("is refused to an agent, which holds no sessions scope", () => {
    expect(codeOf(() => find({ search: "b" }, agent.identity))).toBe("insufficient_scope");
  });
});
