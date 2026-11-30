import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { authenticateApiKey, createApiKey } from "./auth/api-keys.ts";
import { Fixture, testOrigin } from "./store/test-fixture.ts";

let fixture: Fixture;

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
});

afterEach(() => {
  fixture.close();
});

describe("an identity", () => {
  it("of a browser session is a person's, by passkey, signed in when the session opened", () => {
    const signedInAt = fixture.now;
    fixture.advance(60_000);
    const { operator } = fixture;
    expect([operator.actorType, operator.method, operator.signedInAt]).toEqual([
      "person",
      "passkey",
      signedInAt,
    ]);
  });

  it("of an API key is a person's, by API key, with no sign-in", () => {
    const { secret } = createApiKey(fixture.store, fixture.operator, {
      name: "script",
      scopes: ["threads:read"],
      expiry: { kind: "none" },
    });
    const { identity } = authenticateApiKey(fixture.store, `Bearer ${secret}`, testOrigin);
    expect([identity.actor, identity.actorType, identity.method, identity.signedInAt]).toEqual([
      fixture.operator.actor,
      "person",
      "api_key",
      undefined,
    ]);
  });

  it("of a registration is its session's, by signed request, with no sign-in", () => {
    const { identity } = fixture.registerAgent("builder", "main");
    expect([identity.actorType, identity.method, identity.signedInAt]).toEqual([
      "session",
      "signed_request",
      undefined,
    ]);
  });
});
