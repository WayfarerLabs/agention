import { type ErrorBody, generalApi, generalApiHeader } from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type AgentKey,
  codeOf,
  generalHeaders,
  Harness,
  newThread,
  sessionCookie,
} from "./test-harness.ts";
import { unusedThreadId } from "../store/test-fixture.ts";

let harness: Harness;
let mine: AgentKey;
let theirs: AgentKey;

beforeEach(async () => {
  harness = new Harness();
  mine = await harness.approvedAgent("builder", "main");
  theirs = await harness.approvedAgent("reviewer", "main");
  for (const [key, session] of [
    [mine, "builder/main"],
    [theirs, "reviewer/main"],
  ] as const) {
    const response = await harness.signed(key, "POST", `/s/${session}/threads`, newThread("r-1"));
    expect(response.status).toBe(200);
  }
});

afterEach(() => {
  harness.close();
});

// Every agent route on a session, with a valid body, for the session given:
// first the session's own, then the routes on a thread, which both mounts
// share.
// agentRoutes gives every agent route on a session, its thread routes on
// the session's first thread, or on id when the session has none.
function agentRoutes(session: string, id?: number): [string, string, unknown][] {
  const [agent, name] = session.split("/") as [string, string];
  const thread = `/t/${id ?? harness.threadId(agent, name, 1)}`;
  return [
    ["POST", `/s/${session}/status`, { state: "working" }],
    ["POST", `/s/${session}/threads`, newThread("r-2")],
    ["GET", `/s/${session}/threads`, undefined],
    ["GET", `/s/${session}/wait?wait=0`, undefined],
    ["GET", thread, undefined],
    ["POST", `${thread}/messages`, { request_id: "r-3", seen_through: 1, text: "m" }],
    ["POST", `${thread}/read`, { through: 1 }],
    ["POST", `${thread}/unread`, { from: 1 }],
    ["POST", `${thread}/archive`, { through: 1 }],
  ];
}

// The operator's routes for their groups and tags, with a valid body.
const groupAndTagRoutes: [string, string, unknown][] = [
  ["GET", "/groups-and-tags", undefined],
  ["POST", "/groups", { name: "Work" }],
  ["POST", "/groups/order", { groups: [1] }],
  ["POST", "/groups/1/name", { name: "Play" }],
  ["POST", "/groups/1/color", { color: "teal" }],
  ["POST", "/groups/1/remove", undefined],
  ["POST", "/tags", { name: "billing" }],
  ["POST", "/tags/infra/name", { name: "ops" }],
  ["POST", "/tags/infra/color", { color: "blue" }],
  ["POST", "/tags/infra/remove", undefined],
  ["POST", "/s/builder/main/group", { group: null }],
  ["POST", "/s/builder/main/tags", { tags: [] }],
  ["POST", "/agents/builder/tags", { tags: [] }],
];

// The operator's settings and transcription routes, with a valid body.
const settingsRoutes: [string, string, unknown][] = [
  ["GET", "/settings", undefined],
  ["POST", "/settings/voice", { base_url: "http://127.0.0.1:8000/v1", model: "whisper" }],
  ["POST", "/settings/voice/clear", undefined],
  ["POST", "/transcriptions", undefined],
];

// Every web route, with a valid body.
const webRoutes: [string, string, unknown][] = [
  ["GET", "/session", undefined],
  ["POST", "/auth/signin/begin", undefined],
  ["POST", "/auth/signin/finish", { credential: {} }],
  ["POST", "/auth/link/begin", { token: "x", name: "Laptop" }],
  ["POST", "/auth/link/finish", { credential: {} }],
  ["POST", "/auth/signout", undefined],
  ["GET", "/threads", undefined],
  ["POST", "/reads", { threads: [{ thread_id: 1, through: 1 }] }],
  ["POST", "/archives", { threads: [{ thread_id: 1, through: 1 }] }],
  ["POST", "/threads/actions", { action: "read", threads: [{ thread_id: 1, through: 1 }] }],
  ["POST", "/threads/actions/matching", { action: "read", filters: {}, as_of: "a", expected: 0 }],
  ["GET", "/registrations", undefined],
  ["POST", "/registrations/1/approve", undefined],
  ["POST", "/registrations/1/reject", undefined],
  ["POST", "/registrations/1/revoke", undefined],
  ["GET", "/sessions", undefined],
  ["GET", "/attention", undefined],
  ["GET", "/passkeys", undefined],
  ["POST", "/passkeys/register/begin", { name: "Phone" }],
  ["POST", "/passkeys/register/finish", { credential: {} }],
  ["POST", "/passkeys/1/name", { name: "Laptop" }],
  ["POST", "/passkeys/1/remove", undefined],
  ["GET", `/t/1`, undefined],
  ["POST", `/t/1/messages`, { request_id: "r", seen_through: 1, text: "m" }],
  ["POST", `/t/1/read`, { through: 1 }],
  ["POST", `/t/1/unread`, { from: 1 }],
  ["POST", `/t/1/archive`, { through: 1 }],
  ["POST", "/s/builder/main/threads", { request_id: "o-1", title: "t", text: "m" }],
  // Old format (agention#218): the old-address lookup.
  ["GET", "/s/builder/main/threads/1/id", undefined],
  ["GET", "/s/builder/main/updates", undefined],
  ["POST", "/s/builder/main/updates/read", { through: 0 }],
  ...groupAndTagRoutes,
  ...settingsRoutes,
];

// The web routes on a session, with a valid body, for the session given.
function webSessionRoutes(session: string): [string, string, unknown][] {
  return [
    ["POST", `/s/${session}/threads`, { request_id: "o-2", title: "t", text: "m" }],
    ["GET", `/s/${session}/updates`, undefined],
    ["POST", `/s/${session}/updates/read`, { through: 0 }],
    ["POST", `/s/${session}/group`, { group: null }],
    ["POST", `/s/${session}/tags`, { tags: ["infra"] }],
  ];
}

describe("authorization over HTTP", () => {
  it("answers every agent route on another session as not_found", async () => {
    for (const [method, path, body] of agentRoutes("reviewer/main")) {
      const response = await harness.signed(mine, method, path, body);
      expect([path, codeOf(response)]).toEqual([path, "not_found"]);
    }
    for (const [method, path, body] of agentRoutes("builder/main")) {
      const response = await harness.signed(mine, method, path, body);
      expect([path, codeOf(response)]).toEqual([path, "ok"]);
    }
  });

  it("answers a session that does not exist as it answers another's", async () => {
    // Each route on a session, and on a thread, that does not exist answers
    // exactly as the same route on another session's, its whole answer alike.
    const theirs = agentRoutes("reviewer/main");
    const missing = agentRoutes("builder/nowhere", unusedThreadId);
    for (const [index, [method, path, body]] of missing.entries()) {
      const response = await harness.signed(mine, method, path, body);
      expect([path, codeOf(response)]).toEqual([path, "not_found"]);
      const [otherMethod, otherPath, otherBody] = theirs[index] as [string, string, unknown];
      const other = await harness.signed(mine, otherMethod, otherPath, otherBody);
      expect([path, response.status, response.body]).toEqual([path, other.status, other.body]);
    }
    for (const [method, path, body] of [
      ...agentRoutes("nobody/main", unusedThreadId).slice(4),
      ...webSessionRoutes("nobody/main"),
    ]) {
      const response = await harness.web(method, path, body);
      expect([path, codeOf(response)]).toEqual([path, "not_found"]);
    }
    for (const [method, path, body] of webSessionRoutes("builder/main")) {
      const response = await harness.web(method, path, body);
      expect([path, codeOf(response)]).toEqual([path, "ok"]);
    }
  });

  it("takes the actor from the token, never from the request", async () => {
    const id = harness.threadId("builder", "main", 1);
    const body = {
      request_id: "r-4",
      seen_through: 1,
      text: "from me",
      actor: { kind: "person", name: "operator" },
    };
    for (const version of [generalApi.version, generalApi.oldest]) {
      const refused = await harness.signed(mine, "POST", `/t/${id}/messages`, body, {
        headers: { [generalApiHeader]: String(version) },
      });
      expect([
        version,
        refused.status,
        codeOf(refused),
        (refused.body as ErrorBody).error.field,
      ]).toEqual([version, 400, "invalid_input", "actor"]);
    }
    const valid = await harness.signed(mine, "POST", `/t/${id}/messages`, {
      request_id: "r-4",
      seen_through: 1,
      text: "from me",
    });
    expect(valid.status).toBe(200);
    const thread = await harness.web("GET", `/t/${id}`);
    expect(thread.body).toMatchObject({
      messages: [{}, { author: { kind: "session", agent: "builder", session: "main" } }],
    });
  });
});

describe("the operator's own routes", () => {
  it("are none of a session's", async () => {
    for (const [method, path, body] of [
      ["GET", "/sessions", undefined],
      ["GET", "/attention", undefined],
      ["GET", "/s/builder/main/updates", undefined],
      ["POST", "/s/builder/main/updates/read", { through: 0 }],
      ...groupAndTagRoutes,
      ...settingsRoutes,
    ] as const) {
      const response = await harness.signed(mine, method, path, body);
      expect([path, codeOf(response)]).toEqual([path, "insufficient_scope"]);
    }
  });
});

describe("credentials on the other mount", () => {
  it("refuse an agent token on every web route", async () => {
    const authorization = `Bearer ${await harness.token(mine)}`;
    for (const [method, path, body] of webRoutes) {
      const response = await harness.web(method, path, body, {
        cookie: null,
        headers: { authorization },
      });
      expect([path, codeOf(response)]).toEqual([path, "unauthenticated"]);
    }
  });

  it("refuse an agent token beside a valid browser session", async () => {
    const authorization = `Bearer ${await harness.token(mine)}`;
    const response = await harness.web("GET", "/threads", undefined, {
      headers: { authorization },
    });
    expect(codeOf(response)).toBe("unauthenticated");
  });

  it("refuse the browser session on every agent route, even beside a valid token", async () => {
    const cookie = `${sessionCookie}=${harness.cookie}`;
    const routes: [string, string, unknown][] = [
      ["POST", "/registrations", { agent: "builder", session: "main" }],
      ...agentRoutes("builder/main"),
    ];
    for (const [method, path, body] of routes) {
      const withToken = await harness.signed(mine, method, path, body, { headers: { cookie } });
      expect([path, codeOf(withToken)]).toEqual([path, "unauthenticated"]);
      const alone = await harness.request(method, `/api${path}`, {
        body,
        headers: { ...generalHeaders, cookie },
      });
      expect([path, codeOf(alone)]).toEqual([path, "unauthenticated"]);
    }
  });
});
