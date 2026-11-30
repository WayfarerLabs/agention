import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  authenticateAgent,
  type TokenBinding,
  verifyRegistrationToken,
} from "../auth/agent-tokens.ts";
import { ApiError } from "../errors.ts";
import { testOrigin } from "../store/test-fixture.ts";
import { type AgentKey, Harness, newAgentKey, origin } from "./test-harness.ts";
import { defaultRates, RateBudgets } from "./rates.ts";
import { bearerForm, bearerVerifier, generalApiAudience } from "./verifiers.ts";

let harness: Harness;
let key: AgentKey;

beforeEach(async () => {
  harness = new Harness({ otherThreads: 0 });
  key = await harness.approvedAgent("builder", "main");
});

afterEach(() => {
  harness.close();
});

const url = `${origin}/api/t/1`;
const general: TokenBinding = {
  audience: generalApiAudience(origin),
  request: { method: "GET", url },
};

// A token bound to GET /api/t/1, expiring in two minutes, unless the claims
// say otherwise.
const bound = (claims: Record<string, unknown> = {}, of: AgentKey = key) => {
  const now = Math.floor(harness.fixture.now / 1000);
  return harness.token(of, {
    claims: {
      aud: generalApiAudience(origin),
      exp: now + 120,
      htm: "GET",
      htu: url,
      ...claims,
    },
  });
};

async function outcome(token: string, binding: TokenBinding = general): Promise<string> {
  try {
    await authenticateAgent(
      harness.fixture.db,
      `Bearer ${token}`,
      binding,
      harness.fixture.now,
      testOrigin,
    );
    return "ok";
  } catch (error) {
    if (error instanceof ApiError) {
      return error.code;
    }
    throw error;
  }
}

describe("a signed request on the general API", () => {
  it("is accepted only for the request it was made for", async () => {
    expect(await outcome(await bound())).toBe("ok");
    expect(await outcome(await bound({ htm: "POST" }))).toBe("unauthenticated");
    expect(await outcome(await bound({ htu: `${origin}/api/t/2` }))).toBe("unauthenticated");
    expect(await outcome(await bound({ htu: `${url}?after=1` }))).toBe("unauthenticated");
  });

  it("needs its request's method and path, and ignores when it says it was made", async () => {
    for (const claim of ["htm", "htu"]) {
      expect([claim, await outcome(await bound({ [claim]: undefined }))]).toEqual([
        claim,
        "unauthenticated",
      ]);
    }
    const now = Math.floor(harness.fixture.now / 1000);
    expect(await outcome(await bound({ iat: now - 86_400 }))).toBe("ok");
  });

  it("is never one for the agent API, nor the agent API's one for it", async () => {
    const forAgentApi = await harness.token(key, { claims: { aud: origin } });
    expect(await outcome(forAgentApi)).toBe("unauthenticated");
    expect(await outcome(await bound(), { audience: origin })).toBe("unauthenticated");
    expect(await outcome(forAgentApi, { audience: origin })).toBe("ok");
  });

  it("registers a key with a token bound the same way", async () => {
    const fresh = newAgentKey();
    const registering: TokenBinding = {
      audience: generalApiAudience(origin),
      request: { method: "POST", url: `${origin}/api/registrations` },
    };
    const token = await bound({ htm: "POST", htu: `${origin}/api/registrations` }, fresh);
    expect(await verifyRegistrationToken(`Bearer ${token}`, registering, harness.fixture.now)).toBe(
      fresh.publicKey,
    );
    await expect(
      verifyRegistrationToken(`Bearer ${await bound({}, fresh)}`, registering, harness.fixture.now),
    ).rejects.toThrow(ApiError);
  });
});

describe("a bearer token's form", () => {
  it("tells an API key from a signed request, and neither from anything else", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    expect(bearerForm(`Bearer ${secret}`)).toBe("api_key");
    expect(bearerForm(`Bearer ${await bound()}`)).toBe("jws");
    for (const other of [
      undefined,
      "",
      "Bearer",
      `Basic ${secret}`,
      "Bearer a.b",
      "Bearer a.b.c.d",
    ]) {
      expect([other, bearerForm(other)]).toEqual([other, undefined]);
    }
  });
});

describe("choosing a verifier by the bearer's form", () => {
  it("runs the key's or the signed request's, and refuses anything else under the failed-key budget", async () => {
    const budgets = new RateBudgets(
      { ...defaultRates, failedKeyAuth: { burst: 1, interval: 60_000 } },
      () => harness.fixture.now,
    );
    const ran: string[] = [];
    const verify = bearerVerifier({
      apiKey: () => {
        ran.push("api_key");
        return harness.fixture.operator;
      },
      signedRequest: () => {
        ran.push("signed_request");
        return harness.fixture.operator;
      },
      budgets,
    });
    const { secret } = await harness.createKey(["threads:read"]);
    const call = async (authorization: string | undefined) => {
      const app = new Hono();
      app.get("/", async (c) => {
        await verify(c);
        return c.json({});
      });
      app.onError((error, c) => c.json({ code: (error as ApiError).code }, 400));
      const response = await app.request("/", {
        headers: authorization === undefined ? {} : { authorization },
      });
      return response.status === 200 ? "ok" : ((await response.json()) as { code: string }).code;
    };
    expect(await call(`Bearer ${secret}`)).toBe("ok");
    expect(await call(`Bearer ${await bound()}`)).toBe("ok");
    expect(ran).toEqual(["api_key", "signed_request"]);
    expect(await call(undefined)).toBe("unauthenticated");
    expect(await call("Bearer nothing")).toBe("rate_limited");
  });
});
