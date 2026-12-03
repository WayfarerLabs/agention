import { generalApi, sessionsQuery } from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countAttention } from "./attention.ts";
import { markSeen, recordRefusedVersion, seenStep } from "./presence.ts";
import { revokeRegistration } from "./registrations.ts";
import { listSessions } from "./sessions.ts";
import { type Agent, Fixture } from "./test-fixture.ts";

// How the API version a session's bridge states stands with the server's, on
// a server serving two versions of the general API, set one above the real
// versions so the tests hold whatever the server serves, so a bridge can be
// behind as well as too old or too new.
vi.mock("@wayfarerlabs/agention-api", async (original) => {
  const api = await original<typeof import("@wayfarerlabs/agention-api")>();
  return {
    ...api,
    generalApi: { version: api.generalApi.version + 1, oldest: api.generalApi.version },
  };
});

const { oldest, version } = generalApi;

let fixture: Fixture;
let agent: Agent;

beforeEach(() => {
  fixture = new Fixture();
  agent = fixture.registerAgent("builder", "main");
});

afterEach(() => {
  fixture.close();
});

const row = () =>
  fixture.db
    .prepare("SELECT last_seen_at, api_version FROM sessions WHERE id = ?")
    .get(agent.sessionId) as { last_seen_at: number | null; api_version: number | null };

// The sequence of the session's latest status entry when a refused call was
// last recorded.
const refusedAtSeq = () =>
  (
    fixture.db.prepare("SELECT refused_at_seq FROM sessions WHERE id = ?").get(agent.sessionId) as {
      refused_at_seq: number | null;
    }
  ).refused_at_seq;

// How the sessions read says the session's bridge stands.
const standing = () =>
  listSessions(fixture.store, fixture.operator, sessionsQuery.parse({})).agents[0]?.sessions[0]
    ?.bridge_version;

// How many live sessions the attention counts say the server refuses.
const refused = () => countAttention(fixture.store, fixture.operator).refused_bridges;

// The session's problems as the sessions read gives them, and how many
// sessions with an error the attention counts say there are.
const problems = () => [
  listSessions(fixture.store, fixture.operator, sessionsQuery.parse({})).agents[0]?.sessions[0]
    ?.problems,
  countAttention(fixture.store, fixture.operator).failing_sessions,
];

// How many rows the last statement on the connection wrote.
const written = () => (fixture.db.prepare("SELECT changes() AS n").get() as { n: number }).n;

describe("a session's bridge version", () => {
  it("is absent, and counts as nothing, for a session whose bridge has stated none", () => {
    expect([row().api_version, standing(), refused()]).toEqual([null, undefined, 0]);
    expect(problems()).toEqual([[], 0]);
  });

  it.each([
    ["a served version below the server's", "seen", oldest, "behind", 0, "warning"],
    ["the server's own", "seen", version, "current", 0, undefined],
    ["a refused version below the oldest served", "refused", oldest - 1, "too_old", 1, "error"],
    ["a refused version above the server's", "refused", version + 1, "too_new", 1, "error"],
  ] as const)(
    "stands, for %s, as the read, its problems and the counts say",
    (_, how, stated, as, counted, severity) => {
      if (how === "seen") {
        fixture.seen(agent, stated);
      } else {
        recordRefusedVersion(fixture.store, agent.registrationId, stated);
      }
      expect([row().api_version, standing(), refused()]).toEqual([stated, as, counted]);
      expect(problems()).toEqual([
        severity === undefined ? [] : [{ kind: `bridge_${as}`, severity }],
        counted,
      ]);
    },
  );

  it("is recorded on a served call whenever it changes, within the minute that holds last seen", () => {
    fixture.seen(agent, oldest);
    const first = fixture.now;
    fixture.advance(1);
    fixture.seen(agent);
    expect([row(), standing()]).toEqual([{ last_seen_at: first, api_version: version }, "current"]);
    fixture.advance(1);
    fixture.seen(agent, oldest);
    expect([row(), standing()]).toEqual([{ last_seen_at: first, api_version: oldest }, "behind"]);
  });

  it("writes nothing on a served call that changes neither it nor last seen", () => {
    fixture.seen(agent);
    expect(written()).toBe(1);
    fixture.advance(seenStep - 1);
    markSeen(fixture.store, agent.registrationId, version);
    expect([written(), row().api_version]).toEqual([0, version]);
  });

  it("is recorded on a refused call when it changes or a status entry arrived since, leaving last seen as it was", () => {
    fixture.seen(agent);
    const seen = fixture.now;
    fixture.advance(2 * seenStep);
    recordRefusedVersion(fixture.store, agent.registrationId, version + 1);
    expect([written(), row(), refusedAtSeq()]).toEqual([
      1,
      { last_seen_at: seen, api_version: version + 1 },
      0,
    ]);
    // However long after, the same refusal with nothing logged writes nothing.
    fixture.advance(2 * seenStep);
    recordRefusedVersion(fixture.store, agent.registrationId, version + 1);
    expect([written(), refusedAtSeq()]).toEqual([0, 0]);
    fixture.report(agent, { state: "working" });
    recordRefusedVersion(fixture.store, agent.registrationId, version + 1);
    expect([written(), refusedAtSeq(), row().last_seen_at]).toEqual([1, 1, seen]);
  });

  it("marks a stopped session once its refused bridge calls after the stop, though it reports nothing", () => {
    // Recorded while served, then refused once the server's oldest moved on:
    // the stopped session stays unmarked until its bridge calls again.
    fixture.seen(agent, oldest - 1);
    fixture.report(agent, { state: "stopped", outcome: "completed" });
    expect([standing(), refused()]).toEqual([undefined, 0]);
    fixture.advance(1);
    recordRefusedVersion(fixture.store, agent.registrationId, oldest - 1);
    expect([standing(), refused()]).toEqual(["too_old", 1]);
  });

  it("marks a stopped session at once when its refused bridge calls in the stop's own millisecond", () => {
    fixture.report(agent, { state: "stopped", outcome: "completed" });
    recordRefusedVersion(fixture.store, agent.registrationId, oldest - 1);
    expect([standing(), refused()]).toEqual(["too_old", 1]);
  });

  it("leaves a stopped session unmarked when its refused call came before the stop in one millisecond", () => {
    recordRefusedVersion(fixture.store, agent.registrationId, version + 1);
    fixture.report(agent, { state: "stopped", outcome: "completed" });
    expect([row().api_version, standing(), refused()]).toEqual([version + 1, undefined, 0]);
  });

  it("leaves a stopped session unmarked when its refused call came before the stop", () => {
    recordRefusedVersion(fixture.store, agent.registrationId, version + 1);
    fixture.advance(1);
    fixture.report(agent, { state: "stopped", outcome: "completed" });
    expect([row().api_version, standing(), refused()]).toEqual([version + 1, undefined, 0]);
  });

  it("marks a stopped session when its refused bridge calls again soon after its stop", () => {
    recordRefusedVersion(fixture.store, agent.registrationId, version + 1);
    const first = fixture.now;
    fixture.advance(1);
    fixture.report(agent, { state: "stopped", outcome: "completed" });
    fixture.advance(1);
    expect(fixture.now - first).toBeLessThan(seenStep);
    recordRefusedVersion(fixture.store, agent.registrationId, version + 1);
    expect([standing(), refused()]).toEqual(["too_new", 1]);
  });

  it("leaves a stopped session unmarked once a served call follows its refused one", () => {
    // Refused after the stop, then served: a later move of oldest past the
    // served version must not count the old refusal as a call after the stop.
    fixture.report(agent, { state: "stopped", outcome: "completed" });
    fixture.advance(1);
    recordRefusedVersion(fixture.store, agent.registrationId, version + 1);
    expect(refusedAtSeq()).toBe(1);
    fixture.advance(1);
    fixture.seen(agent, oldest - 1);
    expect([refusedAtSeq(), row().api_version, standing()]).toEqual([null, oldest - 1, undefined]);
  });

  it("is recorded on a refused call only while the registration is approved", () => {
    revokeRegistration(fixture.store, fixture.operator, agent.registrationId);
    recordRefusedVersion(fixture.store, agent.registrationId, oldest - 1);
    expect(row()).toEqual({ last_seen_at: null, api_version: null });
  });

  it("is absent, and counts as nothing, while the session has stopped, and back once it reports working", () => {
    recordRefusedVersion(fixture.store, agent.registrationId, oldest - 1);
    fixture.report(agent, { state: "working" });
    expect([standing(), refused()]).toEqual(["too_old", 1]);
    fixture.report(agent, { state: "stopped", outcome: "completed" });
    expect([row().api_version, standing(), refused()]).toEqual([oldest - 1, undefined, 0]);
    fixture.report(agent, { state: "working" });
    expect([standing(), refused()]).toEqual(["too_old", 1]);
  });

  it("is absent, and counts as nothing, once the session holds no approved credential", () => {
    recordRefusedVersion(fixture.store, agent.registrationId, version + 1);
    revokeRegistration(fixture.store, fixture.operator, agent.registrationId);
    expect([row().api_version, standing(), refused()]).toEqual([version + 1, undefined, 0]);
  });
});
