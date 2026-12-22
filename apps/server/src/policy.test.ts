import { describe, expect, it } from "vitest";
import { generalOperations } from "./http/general-operations.ts";
import {
  agent,
  browser,
  client,
  type Caller,
  decideCall,
  grantableScopes,
  type Group,
  operator,
  participant,
  recentBrowser,
  recentSignInWindow,
  rules,
  signedInRecently,
  type WebRouteName,
} from "./policy.ts";

const namesOf = (group: Group) => Object.keys(rules[group]).sort();

// The operations and the web mount's own routes kept to a passkey's sign-in,
// and of them those that need a recent one.
const passkeyOnly = [
  "listApiKeys",
  "listPasskeys",
  "renamePasskey",
  "readSettings",
  "transcribe",
  "readNotifications",
  "notifyView",
  "stopNotifying",
  "listDrafts",
  "readThreadDraft",
  "saveThreadDraft",
  "discardThreadDraft",
  "readNewThreadDraft",
  "saveNewThreadDraft",
  "discardNewThreadDraft",
  "snoozeThread",
  "unsnoozeThread",
];
const recent = [
  "beginAddingPasskey",
  "finishAddingPasskey",
  "removePasskey",
  "saveVoiceSettings",
  "clearVoiceSettings",
  "saveAuditSettings",
  "createApiKey",
  "revokeApiKey",
  "turnOnDevice",
  "removeDevice",
];

describe("the rules", () => {
  it("name exactly the general API's operations, and the web mount's own routes beside them", () => {
    expect(Object.keys(rules)).toEqual(["general", "web"]);
    expect(namesOf("general")).toEqual(generalOperations.map((each) => each.name).sort());
  });

  it("name six kinds of caller", () => {
    expect([agent, operator, browser, recentBrowser, participant, client]).toEqual([
      { actors: ["session"], methods: ["signed_request"], recentSignIn: false },
      { actors: ["person"], methods: ["passkey", "api_key"], recentSignIn: false },
      { actors: ["person"], methods: ["passkey"], recentSignIn: false },
      { actors: ["person"], methods: ["passkey"], recentSignIn: true },
      {
        actors: ["person", "session"],
        methods: ["passkey", "api_key", "signed_request"],
        recentSignIn: false,
      },
      {
        actors: ["person", "session"],
        methods: ["api_key", "signed_request"],
        recentSignIn: false,
      },
    ]);
  });

  it("give each operation its callers", () => {
    // A thread's parties, of either kind, reach the thread and start one; the
    // session alone reports its status, reads its own list and wait, and
    // schedules its test messages; the
    // clients that take delivery, a key or a session, acknowledge it; the
    // operator's browser alone manages keys, passkeys, Settings and
    // notifications, transcribes, reads and writes the drafts, and snoozes; the
    // operator alone the rest, the audit log included.
    const threads = new Set([
      "getThread",
      "sendMessage",
      "markRead",
      "markUnread",
      "archiveThread",
      "uploadFile",
      "removeUpload",
      "listThreadFiles",
      "readFile",
      "startThread",
    ]);
    const session = new Set([
      "updateSession",
      "listSessionThreads",
      "waitForSessionThreads",
      "scheduleTest",
    ]);
    for (const [name, rule] of Object.entries(rules.general)) {
      expect([name, rule]).toEqual([
        name,
        threads.has(name)
          ? participant
          : session.has(name)
            ? agent
            : name === "deliver" || name === "acknowledge"
              ? client
              : recent.includes(name)
                ? recentBrowser
                : passkeyOnly.includes(name)
                  ? browser
                  : operator,
      ]);
    }
    expect(Object.keys(rules.general)).toHaveLength(79);
    for (const [name, rule] of Object.entries(rules.web)) {
      expect([name, rule]).toEqual([name, recent.includes(name) ? recentBrowser : browser]);
    }
    expect(Object.keys(rules.web)).toHaveLength(7);
    expect(
      [...passkeyOnly, ...recent].every((name) => name in rules.general || name in rules.web),
    ).toBe(true);
  });
});

describe("the scopes a key may hold", () => {
  it("are today's eight, those the operations a key may call require", () => {
    expect(grantableScopes(generalOperations, rules.general)).toEqual([
      "threads:read",
      "threads:write",
      "sessions:read",
      "sessions:write",
      "sessions:approve",
      "saved-views:read",
      "saved-views:write",
      "audit:read",
    ]);
  });

  it("follow the rules: an operation opened to keys makes its scope grantable", () => {
    const opened = { ...rules.general, listPasskeys: operator };
    expect(grantableScopes(generalOperations, opened).toSorted()).toEqual(
      [...grantableScopes(generalOperations, rules.general), "passkeys:read"].toSorted(),
    );
    // One opened only with a recent sign-in, which a key never has, does not.
    const recentOnly = {
      ...rules.general,
      listPasskeys: { actors: ["person"], methods: ["api_key"], recentSignIn: true } as const,
    };
    expect(grantableScopes(generalOperations, recentOnly)).toEqual(
      grantableScopes(generalOperations, rules.general),
    );
  });
});

describe("deciding a call", () => {
  const now = 1_000_000_000;
  const signedIn = (at: number): Caller => ({
    actorType: "person",
    method: "passkey",
    signedInAt: at,
  });
  const key: Caller = { actorType: "person", method: "api_key" };
  const session: Caller = { actorType: "session", method: "signed_request" };

  it("refuses an operation the rules do not name to every caller", () => {
    for (const caller of [signedIn(now), key, session]) {
      for (const group of ["general", "web"] as const) {
        for (const name of ["noSuchOperation", "toString", "constructor", "__proto__"]) {
          const call = group === "web" ? { group, name: name as WebRouteName } : { group, name };
          expect([group, name, decideCall(caller, call, now)]).toEqual([group, name, "refused"]);
        }
      }
    }
  });

  it("refuses an actor type or a method its rule leaves out", () => {
    expect(decideCall(session, { group: "general", name: "listThreads" }, now)).toBe("refused");
    expect(decideCall(key, { group: "general", name: "updateSession" }, now)).toBe("refused");
    expect(decideCall(session, { group: "general", name: "getThread" }, now)).toBe("allowed");
    expect(decideCall(key, { group: "general", name: "listApiKeys" }, now)).toBe("refused");
    expect(decideCall(key, { group: "web", name: "refreshDevice" }, now)).toBe("refused");
    expect(decideCall(key, { group: "general", name: "listThreads" }, now)).toBe("allowed");
  });

  it("allows a recent sign-in until the window's end, and asks none where none is needed", () => {
    const call = { group: "general", name: "createApiKey" } as const;
    expect(decideCall(signedIn(now - recentSignInWindow + 1), call, now)).toBe("allowed");
    expect(decideCall(signedIn(now - recentSignInWindow), call, now)).toBe("not_recent");
    expect(
      decideCall(
        signedIn(now - recentSignInWindow),
        { group: "general", name: "listApiKeys" },
        now,
      ),
    ).toBe("allowed");
    expect(signedInRecently(key, now)).toBe(false);
  });
});
