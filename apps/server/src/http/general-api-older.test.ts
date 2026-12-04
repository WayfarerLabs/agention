import {
  type AttentionCounts,
  generalApi,
  generalApiHeader,
  type RegistrationState,
  type SessionsPage,
} from "@wayfarerlabs/agention-api";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { highestRecordedVersion } from "./refused-versions.ts";
import {
  type AgentKey,
  codeOf,
  Harness,
  newAgentKey,
  origin,
  type Response,
} from "./test-harness.ts";

// A server serving an older version of the general API beside its own, set
// one above the real versions so the tests hold whatever the server serves,
// so a call can state a version below the server's, as a session's older
// bridge does, as well as one it refuses, below its oldest or above its own.
vi.mock("@wayfarerlabs/agention-api", async (original) => {
  const api = await original<typeof import("@wayfarerlabs/agention-api")>();
  return {
    ...api,
    generalApi: { version: api.generalApi.version + 1, oldest: api.generalApi.version },
  };
});

const older = String(generalApi.oldest);
const current = String(generalApi.version);
const tooOld = String(generalApi.oldest - 1);
const tooNew = String(generalApi.version + 1);

let harness: Harness;
let agent: AgentKey;

beforeEach(async () => {
  harness = new Harness();
  agent = await harness.approvedAgent("builder", "main");
});

afterEach(() => {
  harness.close();
});

// How the sessions read says builder/main's bridge stands.
const standing = async () =>
  ((await harness.web("GET", "/sessions")).body as SessionsPage).agents[0]?.sessions[0]
    ?.bridge_version;

// What builder/main's row records of its calls.
const recorded = () =>
  harness.fixture.db
    .prepare(
      `SELECT last_seen_at, api_version FROM sessions
       WHERE name = 'main' AND agent_id = (SELECT id FROM agents WHERE name = 'builder')`,
    )
    .get() as { last_seen_at: number | null; api_version: number | null };

// A session's signed call to its thread list, stating the version given.
const list = (key: AgentKey, version: string, options = {}) =>
  harness.signed(key, "GET", "/s/builder/main/threads", undefined, {
    ...options,
    headers: { [generalApiHeader]: version },
  });

it("marks a session behind while its latest signed call states an older version", async () => {
  // A registration's own call, before approval, stated no served version.
  expect(await standing()).toBeUndefined();
  for (const [version, as] of [
    [older, "behind"],
    [current, "current"],
    [older, "behind"],
    [current, "current"],
  ] as const) {
    const listed = await list(agent, version);
    expect([version, listed.status]).toEqual([version, 200]);
    expect([version, await standing()]).toEqual([version, as]);
  }
});

it("records the version an approved key's registration states, the call that clears the mark", async () => {
  for (const [version, as] of [
    [older, "behind"],
    [current, "current"],
  ] as const) {
    const registered = await harness.signed(
      agent,
      "POST",
      "/registrations",
      { agent: "builder", session: "main" },
      { headers: { [generalApiHeader]: version } },
    );
    expect([version, codeOf(registered)]).toEqual([version, "ok"]);
    expect((registered.body as RegistrationState).status).toBe("approved");
    expect([version, await standing()]).toEqual([version, as]);
  }
});

// The path of builder/main's thread list.
const path = "/api/s/builder/main/threads";

// forged is a token for builder/main's thread list naming the approved key,
// whose signature that key never made: none at all, or an HMAC keyed by the
// public key, as a verifier confusing algorithms would take.
function forged(alg: "none" | "HS256"): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = {
    aud: `${origin}/api/`,
    htm: "GET",
    htu: `${origin}${path}`,
    exp: Math.floor(harness.fixture.now / 1000) + 120,
  };
  const signed = `${part({ alg, kid: agent.publicKey })}.${part(claims)}`;
  return alg === "none"
    ? `${signed}.`
    : `${signed}.${createHmac("sha256", agent.publicKey).update(signed).digest("base64url")}`;
}

describe("a call stating a version the server does not serve", () => {
  // The refusal an unauthenticated request stating the version gets, which
  // every refusal of that version matches.
  const refusalOf = async (version: string) => {
    const response = await harness.request("GET", "/api/s/builder/main/threads", {
      headers: { [generalApiHeader]: version },
    });
    return { status: response.status, body: response.body };
  };
  const expectRefused = async (response: Response, version: string) =>
    expect({ status: response.status, body: response.body }).toEqual(await refusalOf(version));

  it("is refused as ever, recording the version on an approved key's session and nothing else", async () => {
    await list(agent, current);
    const seen = recorded().last_seen_at;
    harness.fixture.advance(120_000);
    for (const [version, as] of [
      [tooOld, "too_old"],
      [tooNew, "too_new"],
    ] as const) {
      await expectRefused(await list(agent, version), version);
      expect([version, recorded(), await standing()]).toEqual([
        version,
        { last_seen_at: seen, api_version: Number(version) },
        as,
      ]);
      const counts = (await harness.web("GET", "/attention")).body as AttentionCounts;
      expect(counts.refused_bridges).toBe(1);
    }
  });

  it("records it from an approved key's registration too", async () => {
    const registered = await harness.signed(
      agent,
      "POST",
      "/registrations",
      { agent: "builder", session: "main" },
      { headers: { [generalApiHeader]: tooNew } },
    );
    await expectRefused(registered, tooNew);
    expect(await standing()).toBe("too_new");
  });

  it("records a version too large for the column as the highest it holds", async () => {
    const huge = "9".repeat(400);
    await expectRefused(await list(agent, huge), huge);
    expect([recorded().api_version, await standing()]).toEqual([highestRecordedVersion, "too_new"]);
  });

  it("records nothing for a call no approved key signed for it", async () => {
    await list(agent, current);
    const before = recorded();
    const pending = newAgentKey();
    await harness.register(pending, "builder", "pending");
    const { privateKey: other } = generateKeyPairSync("ed25519");
    const refused: Response[] = [
      // A key the server does not know, and one waiting for approval.
      await list(newAgentKey(), tooNew),
      await harness.signed(pending, "GET", "/s/builder/pending/threads", undefined, {
        headers: { [generalApiHeader]: tooNew },
      }),
      // The approved key's name on a token another key signed.
      await list(agent, tooNew, { signWith: other }),
      // The approved key's token, made for another request.
      await list(agent, tooNew, { claims: { htu: "https://elsewhere.test/api/x" } }),
      // The approved key's token, expiring more than five minutes ahead.
      await list(agent, tooNew, { claims: { exp: Math.floor(harness.fixture.now / 1000) + 3600 } }),
      // Tokens naming the approved key that it never signed.
      ...(await Promise.all(
        (["none", "HS256"] as const).map((alg) =>
          harness.request("GET", path, {
            headers: { authorization: `Bearer ${forged(alg)}`, [generalApiHeader]: tooNew },
          }),
        ),
      )),
      // An API key, which is no session's.
      await harness.operator(
        (await harness.createKey(["sessions:read"])).secret,
        "GET",
        "/sessions",
        undefined,
        { [generalApiHeader]: tooNew },
      ),
      // No token at all.
      await harness.request("GET", "/api/s/builder/main/threads", {
        headers: { [generalApiHeader]: tooNew },
      }),
    ];
    for (const response of refused) {
      expect(codeOf(response)).toBe("unsupported_version");
    }
    // A call stating no version is refused before any version is known.
    const unstated = await harness.request("GET", "/api/s/builder/main/threads", {
      headers: {
        authorization:
          (await harness.signedHeaders(agent, "GET", "/api/s/builder/main/threads"))
            .authorization ?? "",
      },
    });
    expect(codeOf(unstated)).toBe("unsupported_version");
    expect(recorded()).toEqual(before);
    expect(await standing()).toBe("current");
  });
});
