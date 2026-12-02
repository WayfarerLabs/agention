import {
  maxWaitingTests,
  scheduleTestInput,
  type ScheduledTest,
  sessionsQuery,
  sessionThreadsQuery,
  threadFilters,
  threadsQuery,
  waitQuery,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../errors.ts";
import type { Identity } from "../identity.ts";
import { countAttention } from "./attention.ts";
import { archiveThread, bulkRead, markRead, markUnread } from "./marks.ts";
import { findThreadId } from "./old-format.ts";
import { listSessions } from "./sessions.ts";
import {
  deliverDueTests,
  deliverTestsRegularly,
  deliveryInterval,
  scheduleTest,
} from "./test-messages.ts";
import { type Agent, Fixture, testOrigin } from "./test-fixture.ts";
import { asOf, countThreads, listSessionThreads, listThreads, threadKept } from "./thread-lists.ts";
import { getThread } from "./threads.ts";
import { pollEverySession, waitForThreads } from "./wait.ts";

let fixture: Fixture;
let agent: Agent;
let logged: string[];

beforeEach(() => {
  fixture = new Fixture();
  agent = fixture.registerAgent("builder", "main");
  logged = [];
});

afterEach(() => {
  vi.useRealTimers();
  fixture.close();
});

const second = 1000;

function schedule(
  fields: Record<string, unknown> = {},
  identity: Identity = agent.identity,
  target = agent.target,
): ScheduledTest {
  return scheduleTest(
    fixture.store,
    identity,
    target,
    scheduleTestInput.parse({ delay_seconds: 0, ...fields }),
  );
}

const deliver = () => deliverDueTests(fixture.store, (message) => logged.push(message));

// codeOf runs a call expected to fail and answers its error's code and field.
function refusal(call: () => unknown): { code: string; field?: string | undefined } {
  try {
    call();
  } catch (error) {
    if (error instanceof ApiError) {
      return { code: error.code, field: error.field };
    }
    throw error;
  }
  throw new Error("the call did not fail");
}

const waiting = () =>
  (fixture.db.prepare("SELECT count(*) AS n FROM test_messages").get() as { n: number }).n;

const auditEvents = () =>
  (fixture.db.prepare("SELECT count(*) AS n FROM audit_events").get() as { n: number }).n;

// The session's identity as a bridge speaking general API version 10, from
// before test messages, sees it.
const olderBridge = (): Identity => ({
  ...agent.identity,
  origin: { ...testOrigin, service: "api", generalApiVersion: 10 },
});

describe("scheduling a test message", () => {
  it("starts a test thread, read through its opening, and answers when the message is due", () => {
    const scheduled = schedule({ delay_seconds: 90 });
    expect(scheduled).toEqual({
      thread_id: scheduled.thread_id,
      due_at: new Date(fixture.now + 90 * second).toISOString(),
      waiting: 1,
    });
    const { thread, messages } = fixture.thread(agent.identity, { id: scheduled.thread_id });
    expect(thread).toMatchObject({ test: true, unread: 0, last_seq: 1, read_through: 1 });
    expect(messages).toMatchObject([{ seq: 1, author: { kind: "test" } }]);
    // Nothing is delivered before it is due.
    fixture.advance(89 * second);
    expect(deliver()).toBe(0);
    expect(fixture.lastSeq({ id: scheduled.thread_id })).toBe(1);
  });

  it("reuses a test thread it names, and says how many wait", () => {
    const first = schedule({ delay_seconds: 60 });
    expect(schedule({ thread_id: first.thread_id, delay_seconds: 30 })).toMatchObject({
      thread_id: first.thread_id,
      waiting: 2,
    });
    expect(schedule().thread_id).not.toBe(first.thread_id);
  });

  it("refuses a thread that is not one of the session's test threads", () => {
    const ordinary = fixture.createThread(agent).thread_id;
    const other = fixture.registerAgent("builder", "side");
    const othersTest = schedule({}, other.identity, other.target).thread_id;
    for (const thread_id of [ordinary, othersTest, 999_999]) {
      expect(refusal(() => schedule({ thread_id }))).toEqual({
        code: "invalid_input",
        field: "thread_id",
      });
    }
    expect(waiting()).toBe(1);
  });

  it("refuses the operator, another session, and a bridge from before test messages", () => {
    const other = fixture.registerAgent("builder", "side");
    expect(refusal(() => schedule({}, fixture.operator))).toMatchObject({ code: "not_found" });
    expect(refusal(() => schedule({}, other.identity))).toMatchObject({ code: "not_found" });
    expect(refusal(() => schedule({}, olderBridge()))).toMatchObject({ code: "not_found" });
    expect(waiting()).toBe(0);
  });

  it(`keeps at most ${maxWaitingTests} waiting, and counts none once delivered`, () => {
    const { thread_id } = schedule({ delay_seconds: 60 });
    for (let index = 1; index < maxWaitingTests; index += 1) {
      schedule({ thread_id, delay_seconds: 60 });
    }
    const threads = () => fixture.db.prepare("SELECT count(*) AS n FROM threads").get();
    const before = threads();
    expect(refusal(() => schedule({ thread_id }))).toEqual({
      code: "invalid_input",
      field: undefined,
    });
    expect(refusal(() => schedule())).toMatchObject({ code: "invalid_input" });
    expect([waiting(), threads()]).toEqual([maxWaitingTests, before]);
    fixture.advance(60 * second);
    expect(deliver()).toBe(maxWaitingTests);
    expect(schedule({ thread_id }).waiting).toBe(1);
  });

  it("records nothing in the audit log, nor any status for the session", () => {
    const before = auditEvents();
    fixture.report(agent, { state: "idle" });
    const { thread_id } = schedule();
    deliver();
    markRead(fixture.store, agent.identity, { id: thread_id }, { through: 2 });
    markUnread(fixture.store, agent.identity, { id: thread_id }, { from: 2 });
    archiveThread(fixture.store, agent.identity, { id: thread_id }, { through: 2 });
    // The idle report is the only event, and the session stays idle.
    expect(auditEvents()).toBe(before + 1);
    const session = listSessions(fixture.store, fixture.operator, sessionsQuery.parse({}))
      .agents.find((each) => each.agent === "builder")
      ?.sessions.find((each) => each.session === "main");
    expect(session?.status).toMatchObject({ state: "idle" });
  });
});

describe("delivering a test message", () => {
  it("writes it once its due time comes, exactly once, as the session's test actor", () => {
    const { thread_id } = schedule({ delay_seconds: 30, text: "Ping." });
    fixture.advance(30 * second);
    expect(deliver()).toBe(1);
    expect(deliver()).toBe(0);
    const { thread, messages } = fixture.thread(agent.identity, { id: thread_id });
    expect(thread).toMatchObject({ test: true, unread: 1, last_seq: 2 });
    expect(messages[1]).toEqual({
      seq: 2,
      author: { kind: "test" },
      method: "signed_request",
      authority: { kind: "test" },
      created_at: new Date(fixture.now).toISOString(),
      live: true,
      text: "Ping.",
    });
    const stored = fixture.db
      .prepare("SELECT registration_id FROM messages WHERE thread_id = ? AND seq = 2")
      .get(thread_id);
    expect(stored).toEqual({ registration_id: agent.registrationId });
    expect(waiting()).toBe(0);
    expect(logged).toEqual([]);
  });

  it("says it is a test without text of its own", () => {
    const { thread_id } = schedule();
    deliver();
    const { messages } = fixture.thread(agent.identity, { id: thread_id });
    expect(messages[1]?.text).toEqual(expect.any(String));
  });

  it("delivers oldest due first, each into its own thread", () => {
    const later = schedule({ delay_seconds: 20, text: "Later." });
    const sooner = schedule({ thread_id: later.thread_id, delay_seconds: 10, text: "Sooner." });
    const elsewhere = schedule({ delay_seconds: 15, text: "Elsewhere." });
    fixture.advance(20 * second);
    expect(deliver()).toBe(3);
    const texts = (id: number) =>
      fixture
        .thread(agent.identity, { id })
        .messages.slice(1)
        .map((message) => message.text);
    expect(texts(sooner.thread_id)).toEqual(["Sooner.", "Later."]);
    expect(texts(elsewhere.thread_id)).toEqual(["Elsewhere."]);
  });

  it("delivers within a pass of its due time, and at once on start for one due while down", () => {
    vi.useFakeTimers();
    // Due between passes: the pass after it delivers it, within the minute.
    const passes = deliverTestsRegularly(fixture.store, (message) => logged.push(message));
    const { thread_id } = schedule({ delay_seconds: 20 });
    const elapse = (milliseconds: number) => {
      fixture.advance(milliseconds);
      vi.advanceTimersByTime(milliseconds);
    };
    elapse(deliveryInterval);
    expect(fixture.lastSeq({ id: thread_id })).toBe(1);
    elapse(deliveryInterval);
    expect(fixture.lastSeq({ id: thread_id })).toBe(2);
    expect(deliveryInterval * 2 - 20 * second).toBeLessThan(60 * second);
    passes.stop();

    // Due while the server is down: the first pass, as it starts, delivers it.
    schedule({ thread_id, delay_seconds: 10 });
    fixture.advance(60 * 60 * second);
    const restarted = deliverTestsRegularly(fixture.store, (message) => logged.push(message));
    expect(fixture.lastSeq({ id: thread_id })).toBe(3);
    restarted.stop();
    expect(logged).toEqual([]);
  });

  it("wakes the session's wait, which reports it unread, and moves since past it", async () => {
    const { thread_id } = schedule({ delay_seconds: 5 });
    const first = await waitForThreads(
      fixture.store,
      agent.identity,
      agent.target,
      waitQuery.parse({}),
    );
    expect(first.threads).toEqual([]);
    const woken = waitForThreads(
      fixture.store,
      agent.identity,
      agent.target,
      waitQuery.parse({ since: first.since, wait: "20" }),
    );
    fixture.advance(5 * second);
    deliver();
    const result = await woken;
    expect(result.threads).toMatchObject([{ id: thread_id, test: true, unread: 1 }]);
    expect(result.since).not.toBe(first.since);
    markRead(fixture.store, agent.identity, { id: thread_id }, { through: 2 });
    const after = await waitForThreads(
      fixture.store,
      agent.identity,
      agent.target,
      waitQuery.parse({ since: result.since }),
    );
    expect(after.threads).toEqual([]);
  });

  it("never runs the check of whether an agent's message notifies the operator", () => {
    const heard: unknown[] = [];
    fixture.close();
    fixture = new Fixture({ afterAgentMessage: (message) => heard.push(message) });
    agent = fixture.registerAgent("builder", "main");
    const before = heard.length;
    schedule();
    deliver();
    expect(heard).toHaveLength(before);
  });
});

describe("a test thread", () => {
  let thread: number;

  beforeEach(() => {
    thread = schedule().thread_id;
    deliver();
  });

  it("is listed, read, marked and archived by its session like any other", () => {
    const listed = listSessionThreads(fixture.store, agent.identity, agent.target, {
      ...sessionThreadsQuery.parse({}),
    });
    expect(listed.threads).toMatchObject([{ id: thread, test: true, unread: 1 }]);
    markRead(fixture.store, agent.identity, { id: thread }, { through: 2 });
    expect(archiveThread(fixture.store, agent.identity, { id: thread }, { through: 2 })).toEqual({
      marks: { read_through: 2, archived_through: 2 },
    });
  });

  it("holds only test messages: the session's message and a reference to it are refused", () => {
    expect(refusal(() => fixture.write(agent.identity, { id: thread }, { text: "Hi." }))).toEqual({
      code: "not_allowed",
      field: undefined,
    });
    const ordinary = fixture.createThread(agent).thread_id;
    const referring = (identity: Identity) => () =>
      fixture.write(
        identity,
        { id: ordinary },
        {
          text: "See.",
          references: [{ label: "Tests", thread_id: thread }],
        },
      );
    expect(refusal(referring(agent.identity))).toEqual({
      code: "invalid_input",
      field: "references.0.thread_id",
    });
    expect(refusal(referring(fixture.operator))).toEqual({
      code: "invalid_input",
      field: "references.0.thread_id",
    });
  });

  it("is hidden from the operator wherever they read", async () => {
    // The ordinary thread the operator does see, unread for them.
    const ordinary = fixture.createThread(agent, { text: "Hello." }).thread_id;
    const notFound = (call: () => unknown) =>
      expect(refusal(call)).toMatchObject({ code: "not_found" });
    notFound(() => fixture.thread(fixture.operator, { id: thread }));
    notFound(() => markRead(fixture.store, fixture.operator, { id: thread }, { through: 1 }));
    notFound(() =>
      bulkRead(fixture.store, fixture.operator, { threads: [{ thread_id: thread, through: 1 }] }),
    );
    notFound(() =>
      findThreadId(fixture.store, fixture.operator, {
        ...agent.target,
        number: fixture.numberOf(thread),
      }),
    );
    const listed = listThreads(fixture.store, fixture.operator, threadsQuery.parse({}));
    expect(listed.threads.map((each) => each.id)).toEqual([ordinary]);
    expect(listed.total).toBe(1);
    const searched = listThreads(
      fixture.store,
      fixture.operator,
      threadsQuery.parse({ search: "test" }),
    );
    expect(searched.total).toBe(0);
    expect(countThreads(fixture.store, fixture.operator, threadFilters.parse({})).unread).toEqual({
      any: 1,
      unread: 1,
    });
    expect(countAttention(fixture.store, fixture.operator).unread_threads).toBe(1);
    const waited = pollEverySession(fixture.store, fixture.operator, 0, 50).result;
    expect(waited.threads.map((each) => each.id)).toEqual([ordinary]);
    const everything = threadFilters.parse({ include_archived: "true" });
    expect(threadKept(fixture.store, thread, fixture.operator.actor, everything, fixture.now)).toBe(
      false,
    );
    expect(
      threadKept(fixture.store, ordinary, fixture.operator.actor, everything, fixture.now),
    ).toBe(true);
    const session = listSessions(fixture.store, fixture.operator, sessionsQuery.parse({}))
      .agents.find((each) => each.agent === "builder")
      ?.sessions.find((each) => each.session === "main");
    expect(session?.threads).toEqual({ total: 1, unread: 1, stranded: 0, settled: 0 });
  });

  it("leaves where the operator's wait and list stand unmoved as one is delivered", () => {
    const standing = () => ({
      since: pollEverySession(fixture.store, fixture.operator, 0, 50).result.since,
      asOf: asOf(fixture.db),
    });
    const before = standing();
    expect(pollEverySession(fixture.store, fixture.operator, 0, 50).result.threads).toEqual([]);
    schedule({ thread_id: thread });
    expect(deliver()).toBe(1);
    expect(standing()).toEqual(before);
    // An ordinary message moves both.
    fixture.createThread(agent, { text: "Hello." });
    expect(standing().since).not.toBe(before.since);
    expect(standing().asOf).not.toBe(before.asOf);
  });

  it("is hidden from a bridge from before test messages", () => {
    const older = olderBridge();
    expect(
      refusal(() => getThread(fixture.store, older, { id: thread }, { after: 0, limit: 10 })),
    ).toMatchObject({ code: "not_found" });
    const listed = listSessionThreads(fixture.store, older, agent.target, {
      ...sessionThreadsQuery.parse({}),
    });
    expect(listed.threads).toEqual([]);
  });
});
