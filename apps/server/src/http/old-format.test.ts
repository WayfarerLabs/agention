import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AgentKey, codeOf, Harness, newThread } from "./test-harness.ts";

// The web mount's lookup of a thread by the old format, its session and its
// number within it, which agention#218 removes with old-format.ts.

let harness: Harness;
let agent: AgentKey;

beforeEach(async () => {
  harness = new Harness();
  agent = await harness.approvedAgent("builder", "main");
  await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-1"));
  await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-2"));
});

afterEach(() => {
  harness.close();
});

describe("the old-address lookup", () => {
  it("finds a thread's number by its session and its number within it", async () => {
    const found = await harness.web("GET", "/s/builder/main/threads/2/id");
    expect(found.body).toEqual({ id: harness.threadId("builder", "main", 2) });
    expect(harness.threadId("builder", "main", 2)).not.toBe(2);
    for (const path of ["/s/builder/main/threads/9/id", "/s/builder/elsewhere/threads/1/id"]) {
      expect([path, codeOf(await harness.web("GET", path))]).toEqual([path, "not_found"]);
    }
    expect(codeOf(await harness.web("GET", "/s/builder/main/threads/x/id"))).toBe("invalid_input");
  });

  it("is the web UI's own, which no API key reaches", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    const lookup = await harness.operator(secret, "GET", "/s/builder/main/threads/1/id");
    expect(codeOf(lookup)).toBe("not_found");
  });
});
