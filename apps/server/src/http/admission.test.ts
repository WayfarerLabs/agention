import { done, generalApi, markInput } from "@wayfarerlabs/agention-api";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../errors.ts";
import { recentSignInWindow, rules } from "../policy.ts";
import { addOperations, type IdentityEnv, operation } from "./operations.ts";
import { generalOperations } from "./general-operations.ts";
import { codeOf, Harness, testServices } from "./test-harness.ts";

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
      services: testServices,
      shutdown: harness.shutdown.signal,
      log: () => {},
      recordFailure: () => {},
      version: () => generalApi.version,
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

// The web mount attaches every operation of the general API, and beside them
// only its own routes, the browser's mechanics, each acting with an identity
// by its rule's name.
const ownRoutes: Record<string, keyof typeof rules.web> = {
  "POST /auth/signout": "signOut",
  // Adding a passkey on this browser, a ceremony with its challenge cookie.
  "POST /passkeys/register/begin": "beginAddingPasskey",
  "POST /passkeys/register/finish": "finishAddingPasskey",
  // This browser's own notifications, turned on, refreshed and turned off.
  "POST /notifications/devices": "turnOnDevice",
  "POST /notifications/devices/refresh": "refreshDevice",
  "POST /notifications/devices/off": "turnOffDevice",
  // Old format (agention#218): the lookup from a thread's old web address.
  "GET /s/:agent/:session/threads/:number/id": "findThreadId",
};

// The web mount's routes that act before any identity exists: reading the
// browser's session and the sign-in and link ceremonies.
const beforeIdentity = [
  "GET /session",
  "POST /auth/signin/begin",
  "POST /auth/signin/finish",
  "POST /auth/link/begin",
  "POST /auth/link/finish",
];

describe("the web mount's own routes", () => {
  it("are, beside the general API's operations, the named routes alone, each with a rule", () => {
    const shared = generalOperations.map((each) => `${each.method} ${each.path}`);
    const routes = new Set(
      harness.app.routes
        .filter((route) => route.method !== "ALL" && route.path.startsWith("/api/web/"))
        .map((route) => `${route.method} ${route.path.slice("/api/web".length)}`),
    );
    expect([...routes].sort()).toEqual(
      [...shared, ...Object.keys(ownRoutes), ...beforeIdentity].sort(),
    );
    expect(Object.values(ownRoutes).sort()).toEqual(Object.keys(rules.web).sort());
  });

  // Each operation or route needing a recent sign-in, with a malformed body
  // or path.
  const malformed = [
    ["POST", "/passkeys/register/begin", "{"],
    ["POST", "/passkeys/register/finish", "{"],
    ["POST", "/passkeys/x/remove", undefined],
    ["POST", "/settings/voice", "{"],
    ["POST", "/settings/voice/clear", undefined],
    ["POST", "/audit/settings", "{"],
    ["POST", "/keys", "{"],
    ["POST", "/keys/x/revoke", undefined],
    ["POST", "/notifications/devices", "{"],
    ["POST", "/notifications/devices/x/remove", undefined],
  ] as const;

  it("admit a sign-in just inside the window to every one needing a recent one", async () => {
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
      [...Object.values(rules.web), ...Object.values(rules.general)].filter(
        (rule) => rule.recentSignIn,
      ).length,
    );
  });
});
