import { done, markInput } from "@wayfarerlabs/agention-api";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../errors.ts";
import { recentSignInWindow, rules } from "../policy.ts";
import { addOperations, type IdentityEnv, operation } from "./operations.ts";
import { operatorOperations } from "./operator-operations.ts";
import { codeOf, Harness } from "./test-harness.ts";

let harness: Harness;

beforeEach(() => {
  harness = new Harness({ otherThreads: 0 });
});

afterEach(() => {
  harness.close();
});

describe("an operation the policy does not name", () => {
  it("is refused as not found before its input is read", async () => {
    const declared = (name: string) =>
      operation({
        name,
        method: "POST",
        path: `/${name}`,
        summary: "An operation of the test's own",
        scope: "threads:write",
        body: markInput,
        response: done,
        handler: () => ({}),
      });
    const api = new Hono<IdentityEnv>();
    addOperations(api, [declared("unnamed"), declared("bulkRead")], {
      store: harness.fixture.store,
      group: "operator",
      shutdown: harness.shutdown.signal,
      log: () => {},
      recordFailure: () => {},
      authenticate: () => harness.fixture.operator,
    });
    api.onError((error, c) =>
      c.json({ code: error instanceof ApiError ? error.code : "internal" }, 400),
    );
    const codeFor = async (path: string) => {
      const response = await api.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      });
      return ((await response.json()) as { code: string }).code;
    };
    expect(await codeFor("/unnamed")).toBe("not_found");
    // A named operation reads the same body, and refuses it.
    expect(await codeFor("/bulkRead")).toBe("invalid_input");
  });
});

// Each of the web mount's own routes that acts with an identity, by its rule's
// name.
const ownRoutes: Record<string, keyof typeof rules.web> = {
  "POST /auth/signout": "signOut",
  "GET /passkeys": "listPasskeys",
  "POST /passkeys/register/begin": "beginAddingPasskey",
  "POST /passkeys/register/finish": "finishAddingPasskey",
  "POST /passkeys/:id/name": "renamePasskey",
  "POST /passkeys/:id/remove": "removePasskey",
  "GET /settings": "readSettings",
  "POST /settings/voice": "saveVoiceSettings",
  "POST /settings/voice/clear": "clearVoiceSettings",
  "POST /transcriptions": "transcribe",
  "GET /keys": "listApiKeys",
  "POST /keys": "createApiKey",
  "POST /keys/:id/revoke": "revokeApiKey",
  "GET /notifications": "readNotifications",
  "POST /notifications/devices": "turnOnDevice",
  "POST /notifications/devices/refresh": "refreshDevice",
  "POST /notifications/devices/:id/remove": "removeDevice",
  "POST /notifications/views": "notifyView",
  "POST /notifications/views/:id/remove": "stopNotifying",
  "GET /attention": "countAttention",
  "GET /s/:agent/:session/threads/:number/id": "findThreadId",
};

// The web mount's routes that act before any identity exists.
const beforeIdentity = [
  "GET /session",
  "POST /auth/signin/begin",
  "POST /auth/signin/finish",
  "POST /auth/link/begin",
  "POST /auth/link/finish",
];

describe("the web mount's own routes", () => {
  it("each have a rule, and every rule a route", () => {
    const shared = new Set(operatorOperations.map((each) => `${each.method} ${each.path}`));
    const own = new Set(
      harness.app.routes
        .filter((route) => route.method !== "ALL" && route.path.startsWith("/api/web/"))
        .map((route) => `${route.method} ${route.path.slice("/api/web".length)}`)
        .filter((route) => !shared.has(route) && !beforeIdentity.includes(route)),
    );
    expect([...own].sort()).toEqual(Object.keys(ownRoutes).sort());
    expect(Object.values(ownRoutes).sort()).toEqual(Object.keys(rules.web).sort());
  });

  // Each route needing a recent sign-in, with a malformed body or path.
  const malformed = [
    ["POST", "/passkeys/register/begin", "{"],
    ["POST", "/passkeys/register/finish", "{"],
    ["POST", "/passkeys/x/remove", undefined],
    ["POST", "/settings/voice", "{"],
    ["POST", "/settings/voice/clear", undefined],
    ["POST", "/keys", "{"],
    ["POST", "/keys/x/revoke", undefined],
    ["POST", "/notifications/devices", "{"],
  ] as const;

  it("admit a sign-in just inside the window to every route needing a recent one", async () => {
    harness.fixture.advance(recentSignInWindow - 1);
    const answered = [];
    for (const [method, path, body] of malformed) {
      answered.push([path, codeOf(await harness.web(method, path, body))]);
    }
    // Each reads its input, which only the clearing of voice settings, with
    // none, has whole.
    expect(answered).toEqual(
      malformed.map(([, path]) => [
        path,
        path === "/settings/voice/clear" ? "ok" : "invalid_input",
      ]),
    );
  });

  it("refuse a sign-in past the window before reading the input of any needing a recent one", async () => {
    harness.fixture.advance(recentSignInWindow);
    for (const [method, path, body] of malformed) {
      expect([path, codeOf(await harness.web(method, path, body))]).toEqual([path, "not_allowed"]);
    }
    expect(malformed.length).toBe(
      Object.values(rules.web).filter((rule) => rule.recentSignIn).length,
    );
  });
});
