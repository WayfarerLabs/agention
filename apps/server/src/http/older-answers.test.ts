import {
  type AttentionCounts,
  generalApi,
  generalApiHeader,
  type SessionsPage,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generalOperations } from "./general-operations.ts";
import { Harness } from "./test-harness.ts";

// What an answer to a request stating an older version of the general API
// leaves out: what versions after it added (CONTRIBUTING.md "The general
// API"), and only that. Version 11 added sessions' problems and the attention
// counts' failing_sessions. The server here speaks a version above this
// release's, as the next one will, so a request can state version 11 while it
// is older than the server's too.
vi.mock("@wayfarerlabs/agention-api", async (original) => {
  const api = await original<typeof import("@wayfarerlabs/agention-api")>();
  return { ...api, generalApi: { ...api.generalApi, version: api.generalApi.version + 1 } };
});

const added = 11;

let harness: Harness;
let secret: string;

beforeEach(async () => {
  harness = new Harness();
  await harness.approvedAgent("builder", "main");
  secret = (await harness.createKey(["threads:read", "sessions:read"])).secret;
});

afterEach(() => {
  harness.close();
});

// The sessions read's one session and the attention counts, stating the
// version given.
const read = async (version: number) => {
  const headers = { [generalApiHeader]: String(version) };
  const sessions = (await harness.operator(secret, "GET", "/sessions", undefined, headers))
    .body as SessionsPage;
  const counts = (await harness.operator(secret, "GET", "/attention", undefined, headers))
    .body as AttentionCounts;
  return { session: sessions.agents[0]?.sessions[0], counts };
};

it("answers each served version with version 11's fields from version 11 on, and nothing else apart", async () => {
  const served = Array.from(
    { length: generalApi.version - generalApi.oldest + 1 },
    (_, index) => generalApi.oldest + index,
  );
  expect(served).toContain(added - 1);
  expect(served).toContain(added);
  const newest = await read(generalApi.version);
  expect(newest.session).toHaveProperty("problems", []);
  expect(newest.counts).toHaveProperty("failing_sessions", 0);
  const { problems: _, ...session } = newest.session ?? {};
  const { failing_sessions: __, ...counts } = newest.counts;
  for (const version of served) {
    expect([version, await read(version)]).toEqual([
      version,
      version >= added ? newest : { session, counts },
    ]);
  }
});

it("declares what each operation's older answers leave out newest version first, each version once", () => {
  const declared = generalOperations.flatMap((each) =>
    each.olderAnswer === undefined ? [] : [each.olderAnswer.map((older) => older.added)],
  );
  expect(declared.length).toBeGreaterThan(0);
  for (const versions of declared) {
    expect(versions).toEqual([...new Set(versions)].toSorted((a, b) => b - a));
  }
});

it("answers the web UI at the server's own version", async () => {
  const sessions = (await harness.web("GET", "/sessions")).body as SessionsPage;
  expect(sessions.agents[0]?.sessions[0]).toHaveProperty("problems", []);
  expect((await harness.web("GET", "/attention")).body).toHaveProperty("failing_sessions", 0);
});
