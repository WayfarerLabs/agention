import {
  generalApiHeader,
  type ScheduledTest,
  type ThreadGetResult,
  type ThreadPage,
  type WaitResult,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { grantable } from "./general-operations.ts";
import { deliverDueTests } from "../store/test-messages.ts";
import { type AgentKey, codeOf, Harness } from "./test-harness.ts";

// Test messages through the general API: only a session's own signed
// requests schedule one, never the operator's key or browser; a session's
// bridge sees its test threads only through version 11, which added them; and
// a refusal is recorded as any refused request is.

let harness: Harness;
let agent: AgentKey;

beforeEach(async () => {
  harness = new Harness();
  agent = await harness.approvedAgent("builder", "main");
});

afterEach(() => {
  harness.close();
});

const deliver = () =>
  deliverDueTests(harness.fixture.store, (message) => harness.logged.push(message));

// asVersion states a general API version on a session's signed request.
const asVersion = (version: number) => ({ headers: { [generalApiHeader]: String(version) } });

async function schedule(body: Record<string, unknown> = {}): Promise<ScheduledTest> {
  const response = await harness.signed(agent, "POST", "/s/builder/main/tests", {
    delay_seconds: 0,
    ...body,
  });
  expect(codeOf(response)).toBe("ok");
  return response.body as ScheduledTest;
}

describe("scheduling a test message", () => {
  it("lands in the session's wait as a test, read by its thread", async () => {
    const before = (await harness.signed(agent, "GET", "/s/builder/main/wait")).body as WaitResult;
    const { thread_id } = await schedule({ text: "Ping." });
    deliver();
    const woken = await harness.signed(
      agent,
      "GET",
      `/s/builder/main/wait?since=${before.since}&wait=0`,
    );
    expect((woken.body as WaitResult).threads).toMatchObject([
      { id: thread_id, test: true, unread: 1 },
    ]);
    const read = (await harness.signed(agent, "GET", `/t/${thread_id}`)).body as ThreadGetResult;
    expect(read.messages.at(-1)).toMatchObject({
      author: { kind: "test" },
      authority: { kind: "test" },
      text: "Ping.",
    });
    expect(read.participants).toMatchObject([
      { role: "requester", actor: { kind: "session", agent: "builder", session: "main" } },
      { role: "audience", actor: { kind: "test" } },
    ]);
  });

  it("is refused to the operator's key and browser, and recorded as the key's refusal", async () => {
    const { secret } = await harness.createKey([...grantable]);
    const failures = () =>
      harness.fixture.db
        .prepare("SELECT action FROM audit_events WHERE outcome = 'failure'")
        .all()
        .map((row) => (row as { action: string }).action);
    const before = failures();
    const keyed = await harness.operator(secret, "POST", "/s/builder/main/tests", {
      delay_seconds: 0,
    });
    expect(codeOf(keyed)).toBe("insufficient_scope");
    expect(failures()).toEqual([...before, "admitCall"]);
    const browsed = await harness.web("POST", "/s/builder/main/tests", { delay_seconds: 0 });
    expect(codeOf(browsed)).toBe("insufficient_scope");
    expect(harness.fixture.db.prepare("SELECT count(*) AS n FROM test_messages").get()).toEqual({
      n: 0,
    });
  });

  it("is hidden from the operator's key", async () => {
    // Created first, so its deliveries start before the test message.
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const { thread_id } = await schedule();
    deliver();
    expect(codeOf(await harness.operator(secret, "GET", `/t/${thread_id}`))).toBe("not_found");
    const listed = await harness.operator(secret, "GET", "/threads?include_archived=true");
    expect((listed.body as ThreadPage).threads.map((each) => each.id)).not.toContain(thread_id);
    const waited = await harness.operator(secret, "GET", "/deliveries?wait=0");
    expect((waited.body as WaitResult).threads.map((each) => each.id)).not.toContain(thread_id);
  });
});

describe("a bridge speaking version 10, from before test messages", () => {
  it("cannot schedule one, and never sees a test thread or message", async () => {
    const older = asVersion(10);
    const refused = await harness.signed(
      agent,
      "POST",
      "/s/builder/main/tests",
      { delay_seconds: 0 },
      older,
    );
    expect(codeOf(refused)).toBe("not_found");
    const before = (await harness.signed(agent, "GET", "/s/builder/main/wait", undefined, older))
      .body as WaitResult;
    const { thread_id } = await schedule();
    deliver();
    const waited = await harness.signed(
      agent,
      "GET",
      `/s/builder/main/wait?since=${before.since}&wait=0`,
      undefined,
      older,
    );
    expect((waited.body as WaitResult).threads).toEqual([]);
    const listed = await harness.signed(
      agent,
      "GET",
      "/s/builder/main/threads?include_archived=true",
      undefined,
      older,
    );
    expect((listed.body as ThreadPage).threads).toEqual([]);
    const read = await harness.signed(agent, "GET", `/t/${thread_id}`, undefined, older);
    expect(codeOf(read)).toBe("not_found");
    // The same session's current bridge sees it.
    const current = await harness.signed(agent, "GET", "/s/builder/main/threads");
    expect((current.body as ThreadPage).threads).toMatchObject([{ id: thread_id, test: true }]);
  });
});
