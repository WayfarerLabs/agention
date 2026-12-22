import {
  type DeliveriesResult,
  type ErrorBody,
  generalApiAddedIn,
  generalApiHeader,
  maxDeliveredBytes,
  maxMessageDetail,
  type OperatorWaitResult,
  type ThreadGetResult,
} from "@wayfarerlabs/agention-api";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Database } from "../database/database.ts";
import { identityForApiKey } from "../identity.ts";
import {
  type Channel,
  checkReadMarkWait,
  createStore,
  deliverDueTests,
  everySession,
  maxOperatorWaits,
} from "../store/index.ts";
import { readMarksByRole, unusedThreadId } from "../store/test-fixture.ts";
import { createApp } from "./app.ts";
import { grantable } from "./general-operations.ts";
import {
  type AgentKey,
  codeOf,
  generalHeaders,
  Harness,
  host,
  newThread,
  origin,
  type Response,
} from "./test-harness.ts";

// Deliveries over HTTP, to an API key and to a session, and acknowledging
// them; and, from the version of the general API that has them, a key's wait
// refused and a message that marks nothing read.

let harness: Harness;
let builder: AgentKey;
let reviewer: AgentKey;
let secret: string;
let requests = 0;

beforeEach(async () => {
  harness = new Harness();
  builder = await harness.approvedAgent("builder", "main");
  reviewer = await harness.approvedAgent("reviewer", "other");
  ({ secret } = await harness.createKey(["threads:write"]));
});

afterEach(() => {
  harness.close();
});

const older = { [generalApiHeader]: String(generalApiAddedIn.acknowledgments - 1) };
const requestId = () => `ack-${(requests += 1)}`;

const wait = (query = "", key = secret) => harness.operator(key, "GET", `/deliveries?${query}`);
const sessionWait = (query = "", key = builder) =>
  harness.signed(key, "GET", `/deliveries?${query}`);

type Pair = [thread: number, through: number];
const acksOf = (pairs: Pair[]) => ({
  threads: pairs.map(([thread_id, through]) => ({ thread_id, through })),
});
const ack = (pairs: Pair[], key = secret) => harness.operator(key, "POST", "/acks", acksOf(pairs));

function answerOf(response: Response): DeliveriesResult {
  expect(codeOf(response)).toBe("ok");
  return response.body as DeliveriesResult;
}

// heldBy names what an answer delivers: each thread, its messages'
// sequences, and its ack.
const heldBy = (response: Response) =>
  answerOf(response).threads.map((thread) => [
    thread.id,
    thread.messages.map((each) => each.seq),
    thread.ack,
  ]);

const pairsOf = (response: Response): Pair[] =>
  answerOf(response).threads.map((thread) => [thread.id, thread.ack]);

// started has an agent start a thread, and answers its id.
async function started(key = builder, session = "builder/main", fields = {}): Promise<number> {
  const response = await harness.signed(
    key,
    "POST",
    `/s/${session}/threads`,
    newThread(requestId(), fields),
  );
  expect(codeOf(response)).toBe("ok");
  return (response.body as { thread_id: number }).thread_id;
}

const messageOf = (thread: number, fields: object) => ({
  request_id: requestId(),
  seen_through: harness.fixture.lastSeq({ id: thread }),
  text: "More.",
  ...fields,
});

// said has an agent write in a thread; answered, the operator in the web UI.
async function said(thread: number, fields = {}, key = builder): Promise<void> {
  const body = messageOf(thread, fields);
  expect(codeOf(await harness.signed(key, "POST", `/t/${thread}/messages`, body))).toBe("ok");
}
async function answered(thread: number, fields = {}): Promise<void> {
  const body = messageOf(thread, fields);
  expect(codeOf(await harness.web("POST", `/t/${thread}/messages`, body))).toBe("ok");
}

// waiting waits until count waits are held on a channel.
async function waiting(channel: Channel, count = 1) {
  const { notifier } = harness.fixture.store;
  for (let i = 0; i < 100 && notifier.waiting(channel) < count; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(notifier.waiting(channel)).toBe(count);
}

const sessionId = (key: AgentKey) =>
  harness.fixture.db.mustOne<{ session_id: number }>(
    "SELECT session_id FROM registrations WHERE id = ?",
    harness.registrationId(key),
  ).session_id;

// marksOf reads how far each party has read a thread.
async function marksOf(thread: number) {
  const read = await harness.web("GET", `/t/${thread}`);
  return readMarksByRole((read.body as ThreadGetResult).participants);
}

describe("an API key's deliveries", () => {
  it("delivers a message again until it is acknowledged, across a restart of the server", async () => {
    const thread = await started();
    await said(thread);
    const first = await wait();
    expect(heldBy(first)).toEqual([[thread, [1, 2], 2]]);
    expect(answerOf(first).more).toBe(false);
    expect(heldBy(await wait())).toEqual([[thread, [1, 2], 2]]);

    // A server started again holds nothing but the database.
    const { fixture } = harness;
    fixture.db.close();
    const database = Database.open(path.join(fixture.root, "agention.db"), { log: () => {} });
    try {
      const store = createStore(database, { clock: () => fixture.now, grantableScopes: grantable });
      const app = createApp({
        store,
        origin,
        name: "Agention",
        webRoot: undefined,
        shutdown: harness.shutdown.signal,
        log: () => {},
        pushPublicKey: harness.pushKey.publicKey,
      });
      const call = async (method: string, at: string, body?: string): Promise<Response> => {
        const response = await app.request(`/api${at}`, {
          method,
          headers: {
            host,
            authorization: `Bearer ${secret}`,
            ...generalHeaders,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...(body === undefined ? {} : { "content-length": String(body.length) }),
          },
          ...(body === undefined ? {} : { body }),
        });
        return { status: response.status, headers: response.headers, body: await response.json() };
      };
      expect(heldBy(await call("GET", "/deliveries"))).toEqual([[thread, [1, 2], 2]]);
      const acked = await call("POST", "/acks", JSON.stringify(acksOf([[thread, 2]])));
      expect(codeOf(acked)).toBe("ok");
      expect(heldBy(await call("GET", "/deliveries"))).toEqual([]);
    } finally {
      database.close();
    }
  });

  it("loops, waiting and acknowledging, with a key holding threads:read alone", async () => {
    const { secret: watcher } = await harness.createKey(["threads:read"]);
    const thread = await started();
    for (const seq of [1, 2, 3]) {
      const answer = await wait("", watcher);
      expect(heldBy(answer)).toEqual([[thread, [seq], seq]]);
      expect(codeOf(await ack(pairsOf(answer), watcher))).toBe("ok");
      expect(heldBy(await wait("", watcher))).toEqual([]);
      await said(thread);
    }
    const read = await harness.signed(builder, "GET", `/t/${thread}`);
    expect(readMarksByRole((read.body as ThreadGetResult).participants).audience).toBe(0);
    const marking = await harness.operator(watcher, "POST", `/t/${thread}/read`, { through: 1 });
    expect(codeOf(marking)).toBe("insufficient_scope");
  });

  it("keeps a message waiting whatever the operator reads, archives or snoozes meanwhile", async () => {
    const read = await started();
    const archived = await started();
    const snoozed = await started();
    await harness.web("POST", `/t/${read}/read`, { through: 1 });
    await harness.web("POST", `/t/${archived}/archive`, { through: 1 });
    const until = new Date(harness.fixture.now + 3_600_000).toISOString();
    await harness.web("POST", `/t/${snoozed}/snooze`, { seen_through: 1, until });
    expect(heldBy(await wait())).toEqual([
      [read, [1], 1],
      [archived, [1], 1],
      [snoozed, [1], 1],
    ]);
  });

  it("starts with the messages after the key was created, in an earlier thread too", async () => {
    const thread = await started();
    const { secret: later } = await harness.createKey(["threads:write"]);
    expect(heldBy(await wait("", later))).toEqual([]);
    await said(thread);
    expect(heldBy(await wait("", later))).toEqual([[thread, [2], 2]]);
    expect(heldBy(await wait())).toEqual([[thread, [1, 2], 2]]);
  });

  it("keeps two keys' acknowledgments apart, telling neither of the other's", async () => {
    const { secret: other } = await harness.createKey(["threads:write"]);
    const thread = await started();
    await said(thread);
    await ack([[thread, 2]]);
    expect(heldBy(await wait())).toEqual([]);
    expect(heldBy(await wait("", other))).toEqual([[thread, [1, 2], 2]]);
    expect((await ack([[thread, 1]], other)).body).toEqual({});
    expect(heldBy(await wait("", other))).toEqual([[thread, [2], 2]]);
  });

  it("leaves out replaced messages and the operator's own, which wake no wait alone", async () => {
    const thread = await started();
    await said(thread, { text: "Draft." });
    await said(thread, { text: "Final.", replaces: 2 });
    await answered(thread);
    expect(heldBy(await wait())).toEqual([[thread, [1, 3], 3]]);
    await ack([[thread, 3]]);
    // The operator's reply stays past the key's acknowledgment.
    expect(heldBy(await wait())).toEqual([]);
    const pending = wait("wait=1");
    await waiting(everySession);
    await answered(thread);
    expect(heldBy(await pending)).toEqual([]);
  });

  it("delivers a message that lands between a wait and its acknowledgment", async () => {
    const thread = await started();
    const first = await wait();
    await said(thread);
    await ack(pairsOf(first));
    expect(heldBy(await wait())).toEqual([[thread, [2], 2]]);
  });

  it("wakes when a message arrives, and not when another client acknowledges", async () => {
    const { secret: other } = await harness.createKey(["threads:write"]);
    const thread = await started();
    await ack([[thread, 1]]);
    const pending = wait("wait=25");
    await waiting(everySession);
    let woken = false;
    const { notifier } = harness.fixture.store;
    void notifier.wait(everySession, 25_000).then(() => (woken = true));
    await ack([[thread, 1]], other);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(woken).toBe(false);
    await said(thread);
    expect(heldBy(await pending)).toEqual([[thread, [2], 2]]);
    expect(woken).toBe(true);
  });

  it("answers past a test message a session scheduled to itself, which is no key's", async () => {
    await harness.signed(builder, "POST", "/s/builder/main/tests", { delay_seconds: 0 });
    deliverDueTests(harness.fixture.store, (message) => harness.logged.push(message));
    const thread = await started();
    const answer = await wait("limit=1");
    expect(heldBy(answer)).toEqual([[thread, [1], 1]]);
    expect(answerOf(answer).more).toBe(false);
  });

  it("counts toward the waits a key holds at once, and a session's toward none", async () => {
    const held = Array.from({ length: maxOperatorWaits }, () => wait("wait=25"));
    await waiting(everySession, maxOperatorWaits);
    expect(codeOf(await wait("wait=25"))).toBe("rate_limited");
    const own = Array.from({ length: maxOperatorWaits + 1 }, () => sessionWait("wait=25"));
    await waiting(sessionId(builder), maxOperatorWaits + 1);
    const thread = await started();
    await answered(thread);
    for (const answer of await Promise.all([...held, ...own])) {
      expect(answerOf(answer).threads.map((each) => each.id)).toEqual([thread]);
    }
  });

  it("is refused to the browser, as acknowledging is", async () => {
    expect(codeOf(await harness.web("GET", "/deliveries"))).toBe("insufficient_scope");
    const thread = await started();
    expect(codeOf(await harness.web("POST", "/acks", acksOf([[thread, 1]])))).toBe(
      "insufficient_scope",
    );
  });
});

describe("what one answer holds", () => {
  it("is the oldest messages across threads, up to limit, an ack covering none left out", async () => {
    const first = await started();
    const second = await started(reviewer, "reviewer/other");
    await said(first);
    await said(second, {}, reviewer);
    await said(first);
    const answer = await wait("limit=3");
    expect(heldBy(answer)).toEqual([
      [first, [1, 2], 2],
      [second, [1], 1],
    ]);
    expect(answerOf(answer).more).toBe(true);
    await ack(pairsOf(answer));
    const rest = await wait("limit=3");
    expect(heldBy(rest)).toEqual([
      [second, [2], 2],
      [first, [3], 3],
    ]);
    expect(answerOf(rest).more).toBe(false);
  });

  it("stays within its bytes, and drains a backlog in order", async () => {
    // Each detail is 3 bytes a character, so about 17 of these fill an answer.
    const detail = "\u6f22".repeat(maxMessageDetail);
    const threads = [await started(), await started()];
    for (let i = 0; i < 40; i += 1) {
      harness.fixture.advance(60_000);
      await said(threads[i % 2] ?? 0, { detail });
    }
    // Every message in the order it arrived: the threads' first, then the
    // others by turns.
    const arrived = Array.from({ length: 42 }, (_, index) => ({
      thread: threads[index % 2] ?? 0,
      seq: Math.floor(index / 2) + 1,
    }));
    let answers = 0;
    for (let more = true; more; answers += 1) {
      const response = await wait("limit=100");
      const answer = answerOf(response);
      const messages = answer.threads.flatMap((thread) => thread.messages);
      expect(Buffer.byteLength(JSON.stringify(messages))).toBeLessThan(maxDeliveredBytes + 1024);
      // The answer holds the next that arrived, under their threads.
      expect(messages.length).toBeGreaterThan(0);
      const next = Map.groupBy(arrived.splice(0, messages.length), (each) => each.thread);
      expect(heldBy(response)).toEqual(
        [...next].map(([id, each]) => [id, each.map(({ seq }) => seq), each.at(-1)?.seq]),
      );
      expect(codeOf(await ack(pairsOf(response)))).toBe("ok");
      more = answer.more;
    }
    expect(answers).toBeGreaterThan(2);
    expect(arrived).toEqual([]);
    expect(heldBy(await wait())).toEqual([]);
  });
});

describe("deliveries of one thread", () => {
  it("are that thread's alone, for a key and a session", async () => {
    const first = await started();
    const second = await started();
    await answered(first);
    await answered(second);
    expect(heldBy(await wait(`thread_id=${second}`))).toEqual([[second, [1], 1]]);
    expect(heldBy(await sessionWait(`thread_id=${second}`))).toEqual([[second, [2], 2]]);
  });

  it("are not_found at once for a thread that does not exist or is out of reach", async () => {
    const theirs = await started(reviewer, "reviewer/other");
    await harness.signed(builder, "POST", "/s/builder/main/tests", { delay_seconds: 0 });
    const { id: test } = harness.fixture.db.mustOne<{ id: number }>(
      "SELECT max(id) AS id FROM threads",
    );
    for (const response of [
      await wait(`wait=25&thread_id=${unusedThreadId}`),
      await wait(`wait=25&thread_id=${test}`),
      await sessionWait(`wait=25&thread_id=${theirs}`),
    ]) {
      expect((response.body as ErrorBody).error).toMatchObject({
        code: "not_found",
        field: "thread_id",
      });
    }
    expect(heldBy(await sessionWait(`thread_id=${test}`))).toEqual([]);
  });
});

describe("acknowledging", () => {
  it("only rises, and is safe to repeat", async () => {
    const thread = await started();
    await said(thread);
    for (const seq of [1, 2, 2, 1]) {
      expect((await ack([[thread, seq]])).body).toEqual({});
    }
    expect(heldBy(await wait())).toEqual([]);
  });

  it("records every thread's or none", async () => {
    const first = await started();
    const second = await started();
    for (const [bad, code] of [
      [[second, 2], "invalid_input"],
      [[unusedThreadId, 1], "not_found"],
    ] as const) {
      const refused = await ack([[first, 1], [...bad]]);
      expect((refused.body as ErrorBody).error.code).toBe(code);
      expect((refused.body as ErrorBody).error.field).toMatch(/^threads\.1/);
      expect(heldBy(await wait())).toEqual([
        [first, [1], 1],
        [second, [1], 1],
      ]);
    }
  });

  it("by a key leaves the operator's marks and notification as they were", async () => {
    const thread = await started();
    const marks = () =>
      harness.fixture.db.all<{ read_seq: number; notified_seq: number | null }>(
        "SELECT * FROM thread_marks WHERE actor_id = ? AND thread_id = ?",
        harness.fixture.operator.actor,
        thread,
      );
    harness.fixture.db
      .prepare("INSERT INTO thread_marks (actor_id, thread_id, notified_seq) VALUES (?, ?, 1)")
      .run(harness.fixture.operator.actor, thread);
    const before = marks();
    expect(before).toMatchObject([{ read_seq: 0, notified_seq: 1 }]);
    await ack([[thread, 1]]);
    expect(marks()).toEqual(before);
    const read = await harness.signed(builder, "GET", `/t/${thread}`);
    expect(readMarksByRole((read.body as ThreadGetResult).participants).audience).toBe(0);
  });

  it("goes with the key when a revoked one is deleted", async () => {
    const thread = await started();
    const { key, secret: gone } = await harness.createKey(["threads:write"]);
    await said(thread);
    expect(codeOf(await ack([[thread, 2]], gone))).toBe("ok");
    const held = () =>
      harness.fixture.db.all("SELECT key_id FROM api_key_acks WHERE key_id = ?", key.id).length;
    await harness.web("POST", `/keys/${key.id}/revoke`);
    expect(held()).toBe(1);
    await harness.createKey(["threads:read"]);
    expect(held()).toBe(0);
  });
});

describe("a session's deliveries", () => {
  it("come until acknowledged, which is its read mark the operator sees", async () => {
    const thread = await started();
    await answered(thread, { text: "Ship it." });
    await answered(thread, { text: "Now." });
    expect(heldBy(await sessionWait("limit=1"))).toEqual([[thread, [2], 2]]);
    const answer = await sessionWait();
    expect(heldBy(answer)).toEqual([[thread, [2, 3], 3]]);
    expect(answerOf(answer).threads[0]?.messages[0]).toMatchObject({ text: "Ship it." });
    expect(heldBy(await sessionWait())).toEqual([[thread, [2, 3], 3]]);
    await harness.signed(builder, "POST", "/acks", acksOf([[thread, 2]]));
    expect((await marksOf(thread)).requester).toBe(2);
    expect(heldBy(await sessionWait())).toEqual([[thread, [3], 3]]);
  });

  it("stop as it archives the thread, and resume with a later message", async () => {
    const thread = await started();
    await answered(thread);
    await harness.signed(builder, "POST", `/t/${thread}/archive`, { through: 2 });
    expect(heldBy(await sessionWait())).toEqual([]);
    await answered(thread);
    expect(heldBy(await sessionWait())).toEqual([[thread, [3], 3]]);
  });

  it("are its test messages too, once they are due", async () => {
    const pending = sessionWait("wait=25");
    await waiting(sessionId(builder));
    const scheduled = await harness.signed(builder, "POST", "/s/builder/main/tests", {
      delay_seconds: 0,
    });
    deliverDueTests(harness.fixture.store, (message) => harness.logged.push(message));
    const { thread_id: test } = scheduled.body as { thread_id: number };
    expect(heldBy(await pending)).toEqual([[test, [2], 2]]);
  });

  it("end with the session's refusal when its key is revoked", async () => {
    const pending = sessionWait("wait=25");
    await waiting(sessionId(builder));
    await harness.web("POST", `/registrations/${harness.registrationId(builder)}/revoke`);
    expect(codeOf(await pending)).toBe("unauthenticated");
  });

  it("leave an idle session idle as they are acknowledged, where marking read does not", async () => {
    const thread = await started();
    await answered(thread);
    const state = async () => {
      const session = await harness.web("GET", "/s/builder/main");
      return (session.body as { status: { state: string } }).status.state;
    };
    await harness.signed(builder, "POST", "/s/builder/main/status", { state: "idle" });
    const acked = await harness.signed(builder, "POST", "/acks", acksOf([[thread, 2]]));
    expect([codeOf(acked), await state()]).toEqual(["ok", "idle"]);
    await harness.signed(builder, "POST", `/t/${thread}/read`, { through: 2 });
    expect(await state()).toBe("working");
  });

  it("cannot be acknowledged for another session's thread", async () => {
    const theirs = await started(reviewer, "reviewer/other");
    const refused = await harness.signed(builder, "POST", "/acks", acksOf([[theirs, 1]]));
    expect(codeOf(refused)).toBe("not_found");
  });
});

describe("the version of the general API", () => {
  it("decides a key's wait: the operator's read mark before deliveries, and refused from then", async () => {
    const thread = await started();
    await ack([[thread, 1]]);
    const refused = await harness.operator(secret, "GET", "/wait");
    expect(codeOf(refused)).toBe("invalid_input");
    const before = await harness.operator(secret, "GET", "/wait", undefined, older);
    expect((before.body as OperatorWaitResult).threads.map((each) => each.id)).toEqual([thread]);
    // A session's own wait, and the browser's, are every version's.
    expect(codeOf(await harness.signed(builder, "GET", "/s/builder/main/wait"))).toBe("ok");
    expect(codeOf(await harness.web("GET", "/wait"))).toBe("ok");
  });

  it("refuses a key that wait for what is wrong with the key first, whatever it holds", async () => {
    const refusalOf = async (key: string) =>
      codeOf(await harness.operator(key, "GET", "/wait?wait=25"));
    const { key, secret: held } = await harness.createKey(["threads:read"]);
    const pending = Array.from({ length: maxOperatorWaits }, () => wait("wait=25", held));
    await waiting(everySession, maxOperatorWaits);
    expect(await refusalOf(held)).toBe("invalid_input");
    // The store asks again, since the key can end once the request is
    // authenticated.
    const identity = identityForApiKey({
      id: key.id,
      actor: harness.fixture.operator.actor,
      scopes: ["threads:read"],
      origin: harness.fixture.operator.origin,
    });
    const { store } = harness.fixture;
    const unscoped = { ...identity, grants: { ...identity.grants, scopes: [] } };
    expect(() => checkReadMarkWait(store, unscoped)).toThrow(
      expect.objectContaining({ code: "insufficient_scope" }),
    );
    await harness.web("POST", `/keys/${key.id}/revoke`);
    await Promise.all(pending);
    expect(() => checkReadMarkWait(store, identity)).toThrow(
      expect.objectContaining({ code: "unauthenticated" }),
    );
    expect(await refusalOf(held)).toBe("unauthenticated");
  });

  it("leaves deliveries and acknowledging out of an older one", async () => {
    const thread = await started();
    const body = acksOf([[thread, 1]]);
    const refused = [
      await harness.operator(secret, "GET", "/deliveries", undefined, older),
      await harness.operator(secret, "POST", "/acks", body, older),
      await harness.signed(builder, "GET", "/deliveries", undefined, { headers: older }),
      await harness.signed(builder, "POST", "/acks", body, { headers: older }),
    ];
    expect(refused.map(codeOf)).toEqual(Array.from(refused, () => "not_found"));
  });

  it("decides what a message without read_through reads: nothing, or, before, through itself", async () => {
    for (const [headers, requester, audience] of [
      [{}, 0, 0],
      [older, 3, 4],
    ] as const) {
      const thread = await started();
      await answered(thread);
      harness.fixture.db.prepare("DELETE FROM thread_marks WHERE thread_id = ?").run(thread);
      const sent = [
        await harness.signed(builder, "POST", `/t/${thread}/messages`, messageOf(thread, {}), {
          headers,
        }),
        await harness.operator(
          secret,
          "POST",
          `/t/${thread}/messages`,
          messageOf(thread, {}),
          headers,
        ),
      ];
      expect(sent.map(codeOf)).toEqual(["ok", "ok"]);
      expect(await marksOf(thread)).toEqual({ requester, audience });
      const rows = harness.fixture.db.all("SELECT 1 FROM thread_marks WHERE thread_id = ?", thread);
      expect(rows).toHaveLength(headers === older ? 2 : 0);
    }
  });

  it("decides what stating all a writer has seen reads: its message too, or, before, not", async () => {
    for (const [headers, requester] of [
      [{}, 3],
      [older, 2],
    ] as const) {
      const thread = await started();
      await answered(thread);
      const body = messageOf(thread, { read_through: 2 });
      const sent = await harness.signed(builder, "POST", `/t/${thread}/messages`, body, {
        headers,
      });
      expect(codeOf(sent)).toBe("ok");
      expect((await marksOf(thread)).requester).toBe(requester);
    }
  });

  it("still has a message read through its read_through, and the asks it answers", async () => {
    const asks = [{ question: "Ship it?" }];
    const thread = await started(builder, "builder/main", { asks });
    await said(thread);
    await said(thread);
    const send = (fields: object) =>
      harness.operator(secret, "POST", `/t/${thread}/messages`, messageOf(thread, fields));
    expect(codeOf(await send({ answers: [{ ask: 1, text: "Yes." }] }))).toBe("ok");
    expect((await marksOf(thread)).audience).toBe(1);
    expect(codeOf(await send({ read_through: 2 }))).toBe("ok");
    expect((await marksOf(thread)).audience).toBe(2);
    // Neither acknowledged anything for the key that sent them.
    expect(heldBy(await wait())).toEqual([[thread, [1, 2, 3], 3]]);
  });

  it("has the web UI's message without read_through read through itself", async () => {
    const thread = await started();
    await answered(thread);
    expect((await marksOf(thread)).audience).toBe(2);
  });
});
