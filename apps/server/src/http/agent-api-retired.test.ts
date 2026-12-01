import { generalApi, generalApiHeader } from "@wayfarerlabs/agention-api";
import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { maxBodyBytes } from "./app.ts";
import { defaultRates } from "./rates.ts";
import {
  type AgentKey,
  codeOf,
  Harness,
  newAgentKey,
  newThread,
  origin,
  type Response,
  type TokenOptions,
} from "./test-harness.ts";

// The header in which a bridge released before the general API states the
// agent API version it speaks, and reads the server's.
const agentApiHeader = "Agention-Agent-API";

// Budgets of two, refilled only after a minute, so a request that spent one
// shows within a few.
const rates = {
  ...defaultRates,
  key: { burst: 2, interval: 60_000 },
  failedAgentAuth: { burst: 2, interval: 60_000 },
};

let harness: Harness;
let approved: AgentKey;

beforeEach(async () => {
  harness = new Harness({ rates });
  approved = await harness.approvedAgent("builder", "main");
});

afterEach(() => {
  harness.close();
});

// asReleasedBridge makes a request on the agent API as a bridge released
// before the general API made it: a token for the server's origin alone,
// stating the agent API version given, the newest by default, or none.
async function asReleasedBridge(
  key: AgentKey,
  method: string,
  path: string,
  body?: unknown,
  options: { version?: string | null; token?: TokenOptions } = {},
): Promise<Response> {
  const { version = "9", token = {} } = options;
  return harness.request(method, path, {
    body,
    headers: {
      authorization: `Bearer ${await harness.token(key, { claims: { aud: origin }, ...token })}`,
      ...(version === null ? {} : { [agentApiHeader]: version }),
    },
  });
}

// What a call could record but the version: an audit event, a registration,
// or a session seen.
function recorded(): unknown {
  const count = (table: string) =>
    harness.fixture.db.prepare(`SELECT count(*) AS n FROM ${table}`).get();
  return {
    audit: count("audit_events"),
    registrations: count("registrations"),
    seen: harness.fixture.db.prepare("SELECT last_seen_at FROM sessions").all(),
  };
}

// The API version builder/main's bridge last stated.
const stated = () =>
  (
    harness.fixture.db
      .prepare(
        `SELECT api_version FROM sessions
         WHERE name = 'main' AND agent_id = (SELECT id FROM agents WHERE name = 'builder')`,
      )
      .get() as { api_version: number | null }
  ).api_version;

function expectRetired(response: Response): void {
  expect([response.status, codeOf(response)]).toEqual([400, "unsupported_version"]);
  // 10, above every released bridge's version, whatever the general API's.
  expect(response.headers.get(agentApiHeader)).toBe("10");
  expect(response.headers.get(generalApiHeader)).toBeNull();
}

describe("the agent API's place", () => {
  it("refuses every method on every path under it with the fix, recording nothing but the version", async () => {
    const before = recorded();
    const paths = [
      "/api/agent",
      "/api/agent/",
      "/api/agent/registrations",
      "/api/agent/s/builder/main/threads",
      "/api/agent/t/1/messages",
      "/api/agent/nowhere",
    ];
    for (const path of paths) {
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
        const body = method === "GET" || method === "OPTIONS" ? undefined : newThread("r-1");
        expectRetired(await asReleasedBridge(approved, method, path, body));
      }
    }
    // A key the server does not know, registering as a released bridge does.
    const registering = await asReleasedBridge(newAgentKey(), "POST", "/api/agent/registrations", {
      agent: "builder",
      session: "second",
    });
    expectRetired(registering);
    // A request without a token, or with a body that is not JSON.
    expectRetired(await harness.request("GET", "/api/agent/s/builder/main/threads"));
    expectRetired(
      await harness.request("POST", "/api/agent/t/1/read", {
        body: "{",
        headers: { "content-type": "application/json" },
      }),
    );
    expect(recorded()).toEqual(before);
    expect(stated()).toBe(9);
  });

  it("records the version an approved key's token states, 1 when it states none, the answer unchanged", async () => {
    const path = "/api/agent/s/builder/main/threads";
    const before = recorded();
    const anonymous = await harness.request("GET", path);
    for (const [version, as] of [
      [null, 1],
      ["5", 5],
      ["8", 8],
    ] as const) {
      const answer = await asReleasedBridge(approved, "GET", path, undefined, { version });
      expectRetired(answer);
      expect(answer.body).toEqual(anonymous.body);
      expect([version, stated()]).toEqual([version, as]);
    }
    expect(recorded()).toEqual(before);
  });

  it("records nothing for a token no approved key signed as those bridges did, or a version that API never had", async () => {
    const path = "/api/agent/s/builder/main/threads";
    const pending = newAgentKey();
    await harness.register(pending, "builder", "pending");
    const { privateKey: other } = generateKeyPairSync("ed25519");
    for (const [why, key, options] of [
      ["an unknown key", newAgentKey(), {}],
      ["a key waiting for approval", pending, {}],
      ["another key's signature", approved, { token: { signWith: other } }],
      ["the general API's audience", approved, { token: { claims: { aud: `${origin}/api/` } } }],
      ["an expired token", approved, { token: { claims: { aud: origin, exp: 1 } } }],
      ["version 10, the general API's", approved, { version: "10" }],
      ["a version that is none", approved, { version: "nine" }],
    ] as const) {
      expectRetired(await asReleasedBridge(key, "GET", path, undefined, options));
      expect([why, stated()]).toEqual([why, null]);
    }
  });

  it("refuses a body over the bound with the fix, as an upload or as a request", async () => {
    const body = "x".repeat(maxBodyBytes + 1);
    for (const path of ["/api/agent/s/builder/main/uploads", "/api/agent/t/1/read"]) {
      expectRetired(
        await harness.request("POST", path, {
          body,
          headers: { "content-type": "application/octet-stream" },
        }),
      );
    }
  });

  it("spends no rate budget, a key's or the failed-authentication one", async () => {
    const unknown = newAgentKey();
    for (let i = 0; i < 2 * rates.key.burst; i++) {
      expectRetired(await asReleasedBridge(approved, "GET", "/api/agent/s/builder/main/threads"));
      expectRetired(await asReleasedBridge(unknown, "GET", "/api/agent/s/builder/main/threads"));
    }
    for (let i = 0; i < rates.key.burst; i++) {
      expect(codeOf(await harness.signed(approved, "GET", "/s/builder/main/threads"))).toBe("ok");
    }
    expect(codeOf(await harness.signed(unknown, "GET", "/s/builder/main/threads"))).toBe(
      "unauthenticated",
    );
  });

  it("is a path of its own: /api/agents is the general API's", async () => {
    const response = await harness.signed(approved, "GET", "/agents");
    expect(response.headers.get(agentApiHeader)).toBeNull();
    expect(response.headers.get(generalApiHeader)).toBe(String(generalApi.version));
  });
});
