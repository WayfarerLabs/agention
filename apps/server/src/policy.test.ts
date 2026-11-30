import { describe, expect, it } from "vitest";
import { agentOperations } from "./http/agent-operations.ts";
import { operatorOperations } from "./http/operator-operations.ts";
import {
  agent,
  browser,
  type Caller,
  decideCall,
  type Group,
  operator,
  recentBrowser,
  recentSignInWindow,
  rules,
  signedInRecently,
  type WebRouteName,
} from "./policy.ts";

const namesOf = (group: Group) => Object.keys(rules[group]).sort();

// The web mount's own routes that need a recent sign-in.
const recent = [
  "beginAddingPasskey",
  "finishAddingPasskey",
  "removePasskey",
  "saveVoiceSettings",
  "clearVoiceSettings",
  "createApiKey",
  "revokeApiKey",
  "turnOnDevice",
];

describe("the rules", () => {
  it("name exactly the agent mount's and the shared operator operations", () => {
    expect(namesOf("agent")).toEqual(agentOperations.map((each) => each.name).sort());
    expect(namesOf("operator")).toEqual(operatorOperations.map((each) => each.name).sort());
  });

  it("name today's four kinds of caller", () => {
    expect([agent, operator, browser, recentBrowser]).toEqual([
      { actors: ["session"], methods: ["signed_request"], recentSignIn: false },
      { actors: ["person"], methods: ["passkey", "api_key"], recentSignIn: false },
      { actors: ["person"], methods: ["passkey"], recentSignIn: false },
      { actors: ["person"], methods: ["passkey"], recentSignIn: true },
    ]);
  });

  it("give each operation the callers its mounts take today", () => {
    for (const rule of Object.values(rules.agent)) {
      expect(rule).toBe(agent);
    }
    for (const rule of Object.values(rules.operator)) {
      expect(rule).toBe(operator);
    }
    for (const [name, rule] of Object.entries(rules.web)) {
      expect([name, rule]).toEqual([name, recent.includes(name) ? recentBrowser : browser]);
    }
    expect(recent.every((name) => name in rules.web)).toBe(true);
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
      for (const group of ["agent", "operator", "web"] as const) {
        for (const name of ["noSuchOperation", "toString", "constructor", "__proto__"]) {
          const call = group === "web" ? { group, name: name as WebRouteName } : { group, name };
          expect([group, name, decideCall(caller, call, now)]).toEqual([group, name, "refused"]);
        }
      }
    }
  });

  it("refuses an actor type or a method its rule leaves out", () => {
    expect(decideCall(session, { group: "operator", name: "listThreads" }, now)).toBe("refused");
    expect(decideCall(key, { group: "agent", name: "getThread" }, now)).toBe("refused");
    expect(decideCall(signedIn(now), { group: "agent", name: "getThread" }, now)).toBe("refused");
    expect(decideCall(key, { group: "web", name: "listApiKeys" }, now)).toBe("refused");
    expect(decideCall(key, { group: "operator", name: "listThreads" }, now)).toBe("allowed");
    expect(decideCall(session, { group: "agent", name: "getThread" }, now)).toBe("allowed");
  });

  it("allows a recent sign-in until the window's end, and asks none where none is needed", () => {
    const call = { group: "web", name: "createApiKey" } as const;
    expect(decideCall(signedIn(now - recentSignInWindow + 1), call, now)).toBe("allowed");
    expect(decideCall(signedIn(now - recentSignInWindow), call, now)).toBe("not_recent");
    expect(
      decideCall(signedIn(now - recentSignInWindow), { group: "web", name: "listApiKeys" }, now),
    ).toBe("allowed");
    expect(signedInRecently(key, now)).toBe(false);
  });
});
