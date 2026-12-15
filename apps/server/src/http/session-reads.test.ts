import {
  maxListed,
  type SessionNames,
  type SessionsPage,
  type SessionSummary,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AgentKey, codeOf, Harness } from "./test-harness.ts";

// Reading one session and finding agents and sessions by name, on the
// general API and the web mount, past what an agent's list holds.

let harness: Harness;
let agent: AgentKey;

beforeEach(async () => {
  harness = new Harness();
  agent = await harness.approvedAgent("builder", "main");
});

afterEach(() => {
  harness.close();
});

// addSessions adds an agent's sessions directly in the tables, as many as a
// list leaves out take too long to approve one by one.
function addSessions(agentName: string, names: readonly string[]): void {
  const { db } = harness.fixture;
  const insert = db.prepare(
    `INSERT INTO sessions (agent_id, name, created_at)
     VALUES ((SELECT id FROM agents WHERE name = ?), ?, 0)`,
  );
  const actor = db.prepare("INSERT INTO actors (session_id) VALUES (?)");
  db.transaction(() => {
    for (const name of names) {
      actor.run(Number(insert.run(agentName, name).lastInsertRowid));
    }
  });
}

const written = (names: SessionNames) =>
  names.matches.map((match) =>
    match.kind === "agent" ? match.agent : `${match.agent}/${match.session}`,
  );

describe("getSession", () => {
  it("answers a session as the sessions view lists it, to a key holding sessions:read", async () => {
    const { secret } = await harness.createKey(["sessions:read"]);
    const listed = (await harness.operator(secret, "GET", "/sessions")).body as SessionsPage;
    const read = await harness.operator(secret, "GET", "/s/builder/main");
    expect(codeOf(read)).toBe("ok");
    expect(read.body).toEqual(listed.agents[0]?.sessions[0]);
  });

  it(`answers a session past the ${maxListed} its agent's list holds, on the web mount too`, async () => {
    addSessions(
      "builder",
      Array.from({ length: maxListed }, (_, index) => `listed-${String(index).padStart(3, "0")}`),
    );
    addSessions("builder", ["zz-past"]);
    const listed = (await harness.web("GET", "/sessions")).body as SessionsPage;
    expect(listed.agents[0]?.truncated).toBe(true);
    const read = await harness.web("GET", "/s/builder/zz-past");
    expect(codeOf(read)).toBe("ok");
    expect((read.body as SessionSummary).session).toBe("zz-past");
  });

  it("is not found for an unknown session or agent, and refused to the session itself", async () => {
    const { secret } = await harness.createKey(["sessions:read"]);
    for (const path of ["/s/builder/gone", "/s/nobody/main"]) {
      const read = await harness.operator(secret, "GET", path);
      expect([path, read.status, codeOf(read)]).toEqual([path, 404, "not_found"]);
    }
    expect(codeOf(await harness.signed(agent, "GET", "/s/builder/main"))).toBe(
      "insufficient_scope",
    );
  });

  it("refuses a name outside the names' grammar", async () => {
    expect(codeOf(await harness.web("GET", "/s/Builder/main"))).toBe("invalid_input");
  });
});

describe("findSessionNames", () => {
  beforeEach(() => {
    addSessions("builder", ["release", "web-build"]);
  });

  it("finds agents and sessions by part of their names, narrowed to an agent", async () => {
    const { secret } = await harness.createKey(["sessions:read"]);
    const find = async (query: string) => {
      const found = await harness.operator(secret, "GET", `/sessions/names${query}`);
      expect([query, codeOf(found)]).toEqual([query, "ok"]);
      return written(found.body as SessionNames);
    };
    expect(await find("?search=Bu")).toEqual(["builder", "builder/web-build"]);
    expect(await find("?search=builder/")).toEqual([
      "builder/main",
      "builder/release",
      "builder/web-build",
    ]);
    expect(await find("?search=builder/e")).toEqual(["builder/release", "builder/web-build"]);
    expect(await find("?search=builder/e&limit=1")).toEqual(["builder/release"]);
  });

  it(`reaches sessions past the ${maxListed} an agent's list holds`, async () => {
    addSessions(
      "builder",
      Array.from({ length: maxListed }, (_, index) => `listed-${String(index).padStart(3, "0")}`),
    );
    addSessions("builder", ["zz-past"]);
    const found = await harness.web("GET", "/sessions/names?search=zz");
    expect(written(found.body as SessionNames)).toEqual(["builder/zz-past"]);
  });

  it("refuses text outside the names' characters, a limit out of bounds, and the session itself", async () => {
    for (const query of [
      "?search=a%20b",
      "?search=a/b/c",
      "?search=-x/y",
      `?search=${"a".repeat(64)}`,
      "?limit=0",
      `?limit=101`,
    ]) {
      const found = await harness.web("GET", `/sessions/names${query}`);
      expect([query, codeOf(found)]).toEqual([query, "invalid_input"]);
    }
    expect(codeOf(await harness.signed(agent, "GET", "/sessions/names?search=b"))).toBe(
      "insufficient_scope",
    );
  });
});
