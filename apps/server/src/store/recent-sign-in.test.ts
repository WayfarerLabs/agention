import { newPasskeyInput } from "@wayfarerlabs/agention-api";
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApiKey, revokeApiKey } from "../auth/api-keys.ts";
import { removePasskey } from "../auth/operator-passkeys.ts";
import { beginAdding, finishAdding, relyingParty } from "../auth/passkeys.ts";
import { TestAuthenticator } from "../auth/test-authenticator.ts";
import { ApiError } from "../errors.ts";
import type { Identity } from "../identity.ts";
import { type Call, decideCall, recentSignInWindow, rules, type WebRouteName } from "../policy.ts";
import { saveAuditSettings } from "../audit/settings.ts";
import { clearVoiceSettings, findOperator, saveVoiceSettings } from "./index.ts";
import { removeDevice, turnOnDevice } from "./notifications.ts";
import { Fixture, insertTestPasskey } from "./test-fixture.ts";

// A request the policy admits just inside the recent sign-in's window, whose
// work starts once the window has ended, is refused by the store, which asks
// the policy again with the time then.

let fixture: Fixture;

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
});

afterEach(() => {
  fixture.close();
});

const rp = relyingParty("https://agention.test", "Agention");

const device = () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
    label: "Chrome on Android",
    can_close: false,
  };
};

// The work behind each operation or route needing a recent sign-in, run as
// identity. prepare runs while the sign-in is still recent, and answers the
// work.
const work: Record<string, (identity: Identity) => Promise<() => unknown>> = {
  createApiKey: async (identity) => () =>
    createApiKey(fixture.store, identity, {
      name: "late",
      scopes: ["threads:read"],
      expiry: { kind: "none" },
    }),
  revokeApiKey: async (identity) => {
    const { key } = createApiKey(fixture.store, identity, {
      name: "script",
      scopes: ["threads:read"],
      expiry: { kind: "none" },
    });
    return () => revokeApiKey(fixture.store, identity, key.id);
  },
  // A second passkey, so removing it is the operator's to do.
  removePasskey: async (identity) => {
    const operator = findOperator(fixture.db);
    const second = insertTestPasskey(fixture.db, operator?.personId ?? 0, fixture.now);
    return () => removePasskey(fixture.store, identity, second);
  },
  beginAddingPasskey: async (identity) => () => beginAdding(fixture.store, rp, identity, "Phone"),
  finishAddingPasskey: async (identity) => {
    const begun = await beginAdding(fixture.store, rp, identity, "Phone");
    const input = newPasskeyInput.parse({
      credential: new TestAuthenticator().create(begun.options, rp.origin),
    });
    return () => finishAdding(fixture.store, rp, begun.sealedChallenge, identity, input);
  },
  saveVoiceSettings: async (identity) => () =>
    saveVoiceSettings(
      fixture.store,
      identity,
      {},
      {
        base_url: "http://127.0.0.1:8000/v1",
        model: "whisper",
      },
    ),
  clearVoiceSettings: async (identity) => () => clearVoiceSettings(fixture.store, identity, {}),
  saveAuditSettings: async (identity) => () =>
    saveAuditSettings(
      fixture.store,
      identity,
      { given: {}, configured: [] },
      { retention_days: 400 },
    ),
  turnOnDevice: async (identity) => () => turnOnDevice(fixture.store, identity, device()),
  removeDevice: async (identity) => {
    const { device: added } = turnOnDevice(fixture.store, identity, device());
    return () => removeDevice(fixture.store, identity, added.id);
  },
};

// The calls whose rule needs a recent sign-in, the general API's and the web
// mount's own.
const recentCalls: Call[] = [
  ...Object.entries(rules.general)
    .filter(([, rule]) => rule.recentSignIn)
    .map(([name]) => ({ group: "general", name }) as const),
  ...Object.entries(rules.web)
    .filter(([, rule]) => rule.recentSignIn)
    .map(([name]) => ({ group: "web", name: name as WebRouteName }) as const),
];

const auditEvents = () =>
  (fixture.db.prepare("SELECT count(*) AS count FROM audit_events").get() as { count: number })
    .count;

async function codeOf(fn: () => unknown): Promise<string> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof ApiError) {
      return error.code;
    }
    throw error;
  }
  return "ok";
}

describe("work needing a recent sign-in", () => {
  it("is named for every operation and route whose rule needs one", () => {
    expect(Object.keys(work).sort()).toEqual(recentCalls.map((call) => call.name).sort());
  });

  it.each(recentCalls.map((call) => [call.name, call] as const))(
    "%s is refused once the window ends, though admitted just inside it",
    async (name, call) => {
      const signedInAt = fixture.now;
      fixture.advance(recentSignInWindow - 1);
      const run = await (work[name] as (identity: Identity) => Promise<() => unknown>)(
        fixture.operator,
      );
      expect(decideCall(fixture.operator, call, fixture.now)).toBe("allowed");
      const before = auditEvents();
      fixture.advance(1);
      expect(fixture.now - signedInAt).toBe(recentSignInWindow);
      expect(await codeOf(run)).toBe("not_allowed");
      expect(auditEvents()).toBe(before);
    },
  );

  it("is done while the sign-in is recent", async () => {
    for (const [name, prepare] of Object.entries(work)) {
      const run = await prepare(fixture.operator);
      expect([name, await codeOf(run)]).toEqual([name, "ok"]);
    }
  });
});
