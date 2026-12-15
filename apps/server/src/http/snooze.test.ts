import {
  type ErrorBody,
  generalApiAddedIn,
  generalApiHeader,
  type ParticipantsResult,
  type SavedViewList,
  type SessionSummary,
  type ThreadCounts,
  type ThreadGetResult,
  type ThreadList,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { grantable } from "./general-operations.ts";
import { type AgentKey, codeOf, Harness, newThread } from "./test-harness.ts";

// Snoozing through the mounts: only the operator's browser snoozes, the web
// UI's filters and saved views carry it, the drafts filter still finds a
// snoozed thread's draft, and a program or a bridge stating version 11 of the
// general API meets each surface as before snooze, but for a saved view's
// filter.

let harness: Harness;
let agent: AgentKey;
let thread: number;
let other: number;

const hour = 60 * 60 * 1000;
const older = { [generalApiHeader]: String(generalApiAddedIn.snooze - 1) };

beforeEach(async () => {
  harness = new Harness({ otherThreads: 0 });
  agent = await harness.approvedAgent("builder", "main");
  const blocking = { asks: [{ question: "Ship it?", impact: "blocking" }] };
  await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-1", blocking));
  await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-2", blocking));
  thread = harness.threadId("builder", "main", 1);
  other = harness.threadId("builder", "main", 2);
});

afterEach(() => {
  harness.close();
});

const wake = () => new Date(harness.fixture.now + hour).toISOString();

const snooze = (id = thread) =>
  harness.web("POST", `/t/${id}/snooze`, { seen_through: 1, until: wake() });

const ids = (response: { body: unknown }) =>
  (response.body as ThreadList).threads.map((each) => each.id);

describe("snoozing", () => {
  it("is the browser's alone: no key may hold its scope, and a key holding every other and an agent are refused", async () => {
    const holding = await harness.web("POST", "/keys", {
      name: "Snoozer",
      scopes: ["snoozes:write"],
      expiry: { kind: "none" },
    });
    expect(codeOf(holding)).toBe("invalid_input");
    const { secret } = await harness.createKey([...grantable]);
    const body = { seen_through: 1, until: wake() };
    const refused = [
      await harness.operator(secret, "POST", `/t/${thread}/snooze`, body),
      await harness.operator(secret, "POST", `/t/${thread}/unsnooze`),
      await harness.signed(agent, "POST", `/t/${thread}/snooze`, body),
      await harness.signed(agent, "POST", `/t/${thread}/unsnooze`),
    ];
    expect(refused.map(codeOf)).toEqual(Array(4).fill("insufficient_scope"));
    const snoozed = await snooze();
    expect(snoozed.status).toBe(200);
    expect(
      (snoozed.body as ParticipantsResult).participants.find((each) => each.role === "audience")
        ?.snoozed_until,
    ).toBe(wake());
  });

  it("is listed under the filter, which counts and a saved view keep", async () => {
    await snooze();
    expect(ids(await harness.web("GET", "/threads"))).toEqual([other]);
    expect(ids(await harness.web("GET", "/threads?snoozed=only"))).toEqual([thread]);
    const counts = (await harness.web("GET", "/threads/counts")).body as ThreadCounts;
    expect(counts.snoozed).toEqual({ hide: 1, only: 1 });
    const created = await harness.web("POST", "/saved-views", {
      name: "Later",
      view: { snoozed: "only" },
    });
    expect(created.body).toMatchObject({ view: { snoozed: "only" } });
  });

  it("leaves a snoozed thread's draft to the drafts filter", async () => {
    await harness.web("POST", `/t/${thread}/draft`, {
      revision: 0,
      draft: {
        text: "Later.",
        detail: "",
        details_open: false,
        settles: false,
        basis: 1,
        files: [],
      },
    });
    await snooze();
    expect(ids(await harness.web("GET", "/threads?draft=only"))).toEqual([thread]);
    expect(ids(await harness.web("GET", "/threads?draft=hide"))).toEqual([other]);
    const counts = (await harness.web("GET", "/threads/counts")).body as ThreadCounts;
    expect(counts.draft).toMatchObject({ only: 1 });
  });
});

describe("a request stating version 11", () => {
  let secret: string;

  beforeEach(async () => {
    secret = (
      await harness.createKey([
        "threads:read",
        "threads:write",
        "sessions:read",
        "saved-views:read",
      ])
    ).secret;
    await snooze();
  });

  const read = (path: string) => harness.operator(secret, "GET", path, undefined, older);

  it("lists and counts snoozed threads as before, with no field of snooze's", async () => {
    const listed = await read("/threads");
    expect(ids(listed)).toEqual([thread, other]);
    expect(JSON.stringify(listed.body)).not.toContain("snoozed");
    const counts = (await read("/threads/counts")).body as Partial<ThreadCounts>;
    expect([counts.reset, counts.snoozed]).toEqual([2, undefined]);
    const current = (await harness.operator(secret, "GET", "/threads/counts")).body as ThreadCounts;
    expect([current.reset, current.snoozed]).toEqual([1, { hide: 1, only: 1 }]);
  });

  it("refuses the snoozed filter", async () => {
    const refused = await read("/threads?snoozed=only");
    expect([codeOf(refused), (refused.body as ErrorBody).error.field]).toEqual([
      "invalid_input",
      "snoozed",
    ]);
  });

  it("counts the sessions view's threads and asks with snoozed ones", async () => {
    const session = (await read("/s/builder/main")).body as SessionSummary;
    expect([session.threads.total, session.open_asks]).toEqual([
      2,
      { count: 2, blocking_count: 2 },
    ]);
  });

  it("answers the thread with no wake time, to a program and a bridge alike", async () => {
    const viaKey = (await read(`/t/${thread}`)).body as ThreadGetResult;
    const viaBridge = (
      await harness.signed(agent, "GET", `/t/${thread}`, undefined, { headers: older })
    ).body as ThreadGetResult;
    for (const answer of [viaKey, viaBridge]) {
      expect(JSON.stringify(answer)).not.toContain("snoozed");
    }
    const current = (await harness.signed(agent, "GET", `/t/${thread}`)).body as ThreadGetResult;
    expect(current.participants.map((each) => each.snoozed_until)).toEqual([undefined, wake()]);
  });

  it("lists a saved view the operator gave the filter as stored", async () => {
    await harness.web("POST", "/saved-views", { name: "Later", view: { snoozed: "only" } });
    const views = (await read("/saved-views")).body as SavedViewList;
    expect(views.views.find((view) => view.name === "Later")?.view.snoozed).toBe("only");
  });
});
