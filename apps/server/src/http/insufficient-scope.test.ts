import {
  type ErrorBody,
  generalApi,
  generalApiHeader,
  type Scope,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultRates } from "./rates.ts";
import { type AgentKey, Harness, newAgentKey, type Response } from "./test-harness.ts";

// A call its credential cannot make, for want of a scope or by the
// authorization policy, answered insufficient_scope in every version served.

let harness: Harness;
let agent: AgentKey;

beforeEach(async () => {
  harness = new Harness();
  agent = await harness.approvedAgent("builder", "main");
  await harness.signed(agent, "POST", "/s/builder/main/threads", {
    request_id: "r-1",
    title: "A question",
  });
});

afterEach(() => {
  harness.close();
});

const paced = () =>
  harness.fixture.advance(Math.max(defaultRates.apiKey.interval, defaultRates.key.interval));

// What a refusal answers: its status, its body's error, and its challenge.
const answered = (response: Response) => [
  response.status,
  (response.body as ErrorBody).error,
  response.headers.get("www-authenticate"),
];

const lacking = (scope: Scope, field?: string) => [
  403,
  {
    code: "insufficient_scope",
    message: expect.any(String),
    scope,
    ...(field === undefined ? {} : { field }),
  },
  `Bearer error="insufficient_scope", scope="${scope}"`,
];

const policyRefused = [
  403,
  { code: "insufficient_scope", message: expect.any(String) },
  'Bearer error="insufficient_scope"',
];

describe("a key lacking an operation's scope", () => {
  it("is told the scope it lacks, in every version served", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    const path = `/t/${harness.threadId("builder", "main", 1)}/messages`;
    const message = { request_id: "o-1", seen_through: 1, text: "m" };
    for (let version = generalApi.oldest; version <= generalApi.version; version++) {
      paced();
      const headers = { [generalApiHeader]: String(version) };
      expect([
        version,
        ...answered(await harness.operator(secret, "POST", path, message, headers)),
      ]).toEqual([version, ...lacking("threads:write")]);
    }
  });

  it("is told the field and the scope a field needs", async () => {
    const pending = newAgentKey();
    await harness.register(pending, "builder", "pending");
    const id = harness.registrationId(pending);
    const { secret } = await harness.createKey(["sessions:approve"]);
    const approval = {
      agent: { name: "builder", existing: true },
      session: { name: "pending", existing: false, tags: ["infra"] },
    };
    const path = `/registrations/${id}/approve`;
    expect(answered(await harness.operator(secret, "POST", path, approval))).toEqual(
      lacking("sessions:write", "session.tags"),
    );
  });
});

describe("a caller the policy refuses", () => {
  it("is told so without a scope when it is a key calling the browser's or a session's operation, in every version served", async () => {
    const { secret } = await harness.createKey(["threads:write", "sessions:read"]);
    for (let version = generalApi.oldest; version <= generalApi.version; version++) {
      const headers = { [generalApiHeader]: String(version) };
      for (const [method, path, body] of [
        ["GET", "/keys", undefined],
        ["POST", "/s/builder/main/status", { state: "working" }],
      ] as const) {
        paced();
        expect([
          version,
          path,
          ...answered(await harness.operator(secret, method, path, body, headers)),
        ]).toEqual([version, path, ...policyRefused]);
      }
    }
  });

  it("is told so without a scope when it is a session calling the operator's operation", async () => {
    expect(answered(await harness.signed(agent, "GET", "/sessions"))).toEqual(policyRefused);
  });
});
