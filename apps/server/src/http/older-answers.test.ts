import {
  type AttentionCounts,
  generalApi,
  generalApiHeader,
  type SessionsPage,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Harness } from "./test-harness.ts";

// What an answer to a request stating an older version of the general API
// leaves out: what versions after it added (CONTRIBUTING.md "The general
// API"). Version 11 added sessions' problems and the attention counts'
// session_errors.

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

// The sessions read and the attention counts, stating the version given.
const read = async (version: number) => {
  const headers = { [generalApiHeader]: String(version) };
  const sessions = (await harness.operator(secret, "GET", "/sessions", undefined, headers))
    .body as SessionsPage;
  const counts = (await harness.operator(secret, "GET", "/attention", undefined, headers))
    .body as AttentionCounts;
  return { session: sessions.agents[0]?.sessions[0], counts };
};

it("leaves version 11's fields out of an answer to version 10, and only those", async () => {
  expect(generalApi.oldest).toBeLessThanOrEqual(10);
  const older = await read(10);
  const current = await read(generalApi.version);
  expect(current.session).toHaveProperty("problems", []);
  expect(current.counts).toHaveProperty("session_errors", 0);
  const { problems: _, ...session } = current.session ?? {};
  const { session_errors: __, ...counts } = current.counts;
  expect(older).toEqual({ session, counts });
});

it("answers the web UI at the server's own version", async () => {
  const sessions = (await harness.web("GET", "/sessions")).body as SessionsPage;
  expect(sessions.agents[0]?.sessions[0]).toHaveProperty("problems", []);
  expect((await harness.web("GET", "/attention")).body).toHaveProperty("session_errors", 0);
});
