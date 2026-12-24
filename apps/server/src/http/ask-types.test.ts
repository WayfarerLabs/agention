import {
  type ErrorBody,
  generalApiAddedIn,
  generalApiHeader,
  type SavedViewList,
  type ThreadCounts,
  type ThreadList,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AgentKey, codeOf, Harness, newThread, type Response } from "./test-harness.ts";

// Ask types through the general API: every answer carrying an ask gives its
// type, but to a program or a bridge stating version 14, which meets none but
// in a saved view's filter, and is refused when it states one.

let harness: Harness;
let agent: AgentKey;
let secret: string;
let thread: number;
let other: number;

const older = { [generalApiHeader]: String(generalApiAddedIn.askTypes - 1) };
const threads = "/s/builder/main/threads";

const merging = { asks: [{ question: "Merge it?", type: "merge" }] };

beforeEach(async () => {
  harness = new Harness({ otherThreads: 0 });
  agent = await harness.approvedAgent("builder", "main");
  secret = (await harness.createKey(["threads:read", "threads:write", "saved-views:read"])).secret;
  await harness.signed(agent, "POST", threads, newThread("r-1", merging));
  await harness.signed(agent, "POST", threads, newThread("r-2", merging));
  thread = harness.threadId("builder", "main", 1);
  other = harness.threadId("builder", "main", 2);
});

afterEach(() => {
  harness.close();
});

type Headers = Record<string, string>;
const viaKey = (method: string, path: string, body?: unknown, headers: Headers = {}) =>
  harness.operator(secret, method, path, body, headers);
const viaBridge = (method: string, path: string, body?: unknown, headers: Headers = {}) =>
  harness.signed(agent, method, path, body, { headers });

// typesIn reads the type of every ask an answer holds, wherever it holds it,
// undefined for one without.
function typesIn(value: unknown): unknown[] {
  if (typeof value !== "object" || value === null) {
    return [];
  }
  const own = "question" in value && "impact" in value ? [(value as { type?: unknown }).type] : [];
  return [...own, ...Object.values(value).flatMap(typesIn)];
}

const refused = (response: Response) => [
  codeOf(response),
  (response.body as Partial<ErrorBody>).error?.field,
];

describe("an answer carrying an ask", () => {
  // Each read or refusal that carries an ask, and how many asks it holds.
  const stale = { request_id: "late", seen_through: 0, text: "Late." };
  const answers: [name: string, asks: number, read: (headers: Headers) => Promise<Response>][] = [
    ["the operator's list", 2, (headers) => viaKey("GET", "/threads", undefined, headers)],
    ["a session's list", 2, (headers) => viaBridge("GET", threads, undefined, headers)],
    ["a program's read", 2, (headers) => viaKey("GET", `/t/${thread}`, undefined, headers)],
    ["a session's read", 2, (headers) => viaBridge("GET", `/t/${thread}`, undefined, headers)],
    [
      "the threads beside one",
      1,
      (headers) => viaKey("GET", `/t/${other}/neighbors`, undefined, headers),
    ],
    ["a program's deliveries", 4, (headers) => viaKey("GET", "/deliveries", undefined, headers)],
    [
      "a session's wait",
      1,
      async (headers) => {
        await harness.web("POST", `/t/${thread}/messages`, {
          request_id: `o-${headers === older ? "older" : "current"}`,
          seen_through: harness.fixture.lastSeq({ id: thread }),
          text: "Soon.",
        });
        return viaBridge("GET", "/s/builder/main/wait", undefined, headers);
      },
    ],
    [
      "a session's stale write",
      1,
      (headers) => viaBridge("POST", `/t/${thread}/messages`, stale, headers),
    ],
  ];

  it.each(answers)(
    "gives its type in %s, but to a version from before types",
    async (_, asks, call) => {
      expect(typesIn((await call({})).body)).toEqual(Array(asks).fill("merge"));
      const before = (await call(older)).body;
      expect(typesIn(before)).toEqual(Array(asks).fill(undefined));
      expect(JSON.stringify(before)).not.toContain('"merge"');
    },
  );
});

describe("a request stating version 14", () => {
  it("is refused when it states a type, naming the ask's field, and writes nothing", async () => {
    const asks = [{ question: "First?" }, { question: "Merge it?", type: "merge" }];
    const creating = await viaBridge("POST", threads, newThread("r-3", { asks }), older);
    const writing = await viaBridge(
      "POST",
      `/t/${thread}/messages`,
      { request_id: "r-4", seen_through: 1, asks },
      older,
    );
    for (const response of [creating, writing]) {
      expect(refused(response)).toEqual(["invalid_input", "asks.1.type"]);
    }
    const listed = (await viaKey("GET", "/threads")).body as ThreadList;
    expect(listed.threads.map((each) => [each.id, each.last_seq]).toSorted()).toEqual([
      [thread, 1],
      [other, 1],
    ]);
  });

  it("is counted without types, and one from before snooze without either", async () => {
    const current = (await viaKey("GET", "/threads/counts")).body as ThreadCounts;
    const { ask_type: counted, ...rest } = current;
    expect(counted).toEqual({ any: 2, decision: 0, review: 0, merge: 2, action: 0 });
    expect((await viaKey("GET", "/threads/counts", undefined, older)).body).toEqual(rest);
    // A version from before snooze too is counted without either.
    const { snoozed: _, ...earlier } = rest;
    expect(
      (
        await viaKey("GET", "/threads/counts", undefined, {
          [generalApiHeader]: String(generalApiAddedIn.snooze - 1),
        })
      ).body,
    ).toEqual(earlier);
  });

  it("lists a saved view the operator gave the filter as stored", async () => {
    await harness.web("POST", "/saved-views", { name: "Merges", view: { ask_type: ["merge"] } });
    const views = (await viaKey("GET", "/saved-views", undefined, older)).body as SavedViewList;
    expect(views.views.find((view) => view.name === "Merges")?.view.ask_type).toEqual(["merge"]);
  });
});
