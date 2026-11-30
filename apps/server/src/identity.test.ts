import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { authenticateApiKey, createApiKey } from "./auth/api-keys.ts";
import { ApiError } from "./errors.ts";
import { type Identity, ownPerson, requirePerson } from "./identity.ts";
import { approveRegistration, submitRegistration } from "./store/index.ts";
import { Fixture, newPublicKey, testOrigin } from "./store/test-fixture.ts";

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

describe("enrollment", () => {
  it("is a person's alone, for their own account", () => {
    const { identity } = fixture.registerAgent("builder", "main");
    expect(ownPerson(fixture.db, fixture.operator)).toBe(
      (fixture.db.prepare("SELECT id FROM people").get() as { id: number }).id,
    );
    expect(() => ownPerson(fixture.db, identity)).toThrow(ApiError);
    expect(() => requirePerson(identity)).toThrow(ApiError);
  });
});

describe("approving a registration", () => {
  it("is refused to a session, even one holding the scope that approves", () => {
    const { identity } = fixture.registerAgent("builder", "main");
    const approver: Identity = {
      ...identity,
      grants: { ...identity.grants, scopes: ["sessions:approve"] },
    };
    const key = newPublicKey();
    submitRegistration(fixture.store, key, { agent: "reviewer", session: "main" }, testOrigin);
    const { id } = fixture.db
      .prepare("SELECT id FROM registrations WHERE public_key = ?")
      .get(key) as {
      id: number;
    };
    const approve = (by: Identity) => () =>
      approveRegistration(fixture.store, by, id, {
        agent: { name: "reviewer", existing: false },
        session: { name: "main", existing: false },
      });
    expect(approve(approver)).toThrow(ApiError);
    expect(
      (
        fixture.db.prepare("SELECT status FROM registrations WHERE id = ?").get(id) as {
          status: string;
        }
      ).status,
    ).toBe("pending");
    approve(fixture.operator)();
    expect(
      (
        fixture.db.prepare("SELECT status FROM registrations WHERE id = ?").get(id) as {
          status: string;
        }
      ).status,
    ).toBe("approved");
  });
});
