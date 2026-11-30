import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { authenticateApiKey, createApiKey } from "../auth/api-keys.ts";
import { type Agent, Fixture, testOrigin } from "./test-fixture.ts";
import { actOnThreads } from "./thread-actions.ts";

let fixture: Fixture;
let agent: Agent;

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
  agent = fixture.registerAgent("builder", "main");
});

afterEach(() => {
  fixture.close();
});

// The method each of a thread's messages was written with, in order.
const methodsOf = (id: number) =>
  (
    fixture.db.prepare("SELECT method FROM messages WHERE thread_id = ? ORDER BY seq").all(id) as {
      method: string | null;
    }[]
  ).map((row) => row.method);

describe("every message", () => {
  it("records the method of the credential it was written with", () => {
    const { secret } = createApiKey(fixture.store, fixture.operator, {
      name: "script",
      scopes: ["threads:write"],
      expiry: { kind: "none" },
    });
    const key = authenticateApiKey(fixture.store, `Bearer ${secret}`, testOrigin).identity;

    const asked = fixture.createThread(agent, { asks: [{ question: "Ship it?" }] }).thread_id;
    fixture.write(fixture.operator, { id: asked }, { text: "Looking." });
    fixture.write(key, { id: asked }, { text: "From a script." });
    actOnThreads(fixture.store, fixture.operator, {
      action: "decline_read_and_archive",
      threads: [{ thread_id: asked, through: fixture.lastSeq({ id: asked }) }],
    });
    expect(methodsOf(asked)).toEqual(["signed_request", "passkey", "api_key", "passkey"]);

    const started = fixture.startThread(agent).thread_id;
    fixture.write(agent.identity, { id: started }, { text: "On it." });
    expect(methodsOf(started)).toEqual(["passkey", "signed_request"]);
  });
});
