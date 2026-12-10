import { refusedSinkFix } from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { issuePasskeyLink } from "../auth/passkey-links.ts";
import { createGroup, type Store } from "../store/index.ts";
import { Fixture, testOrigin } from "../store/test-fixture.ts";
import type { SinkKind } from "./actions.ts";
import {
  advanceCursor,
  batchQuery,
  cursorsOf,
  forgetSink,
  nextOpenEnd,
  noteSinkFailure,
  openCursor,
  openEndQuery,
  skipEvent,
} from "./cursors.ts";
import { accepted, type Delivery } from "./delivery.ts";
import { AuditDispatcher, type Sink } from "./dispatcher.ts";
import { recordFailure } from "./record.ts";
import { pruneAuditEvents } from "./retention.ts";
import { eventsAfter, lastSeq } from "./test-events.ts";
import type { AuditRecord } from "./cursors.ts";

// Its subject is every event the server records, so it starts with no other session's threads
// (otherThreads).

let fixture: Fixture;
let logged: string[];
const dispatchers: AuditDispatcher[] = [];

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
  logged = [];
});

afterEach(async () => {
  for (const dispatcher of dispatchers.splice(0)) {
    await dispatcher.stop();
  }
  fixture.close();
});

// A sink that keeps what it takes, answering each batch as told: taken whole,
// by default, failed by throwing, or with the delivery answered, of whose
// events it keeps the ones a delivery accepted.
class FakeSink implements Sink {
  readonly kind: SinkKind;
  readonly received: AuditRecord[] = [];
  readonly offered: (readonly AuditRecord[])[] = [];
  answer: (batch: readonly AuditRecord[]) => void | Delivery | Promise<void | Delivery> = () =>
    undefined;
  closed = false;

  constructor(kind: SinkKind = "file") {
    this.kind = kind;
  }

  async deliver(batch: readonly AuditRecord[]): Promise<Delivery> {
    this.offered.push(batch);
    const delivery = (await this.answer(batch)) ?? accepted(batch);
    if (delivery.outcome === "accepted") {
      this.received.push(...batch.slice(0, delivery.count));
    }
    return delivery;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

function start(store: Store, sinks: Sink[], options: { pollInterval?: number } = {}) {
  const dispatcher = new AuditDispatcher(store, sinks, {
    log: (message) => logged.push(message),
    pollInterval: options.pollInterval ?? 60_000,
    backoff: { first: 5, longest: 5 },
    checkInterval: 5,
    shutdownGrace: 50,
  });
  dispatcher.start();
  dispatchers.push(dispatcher);
  return dispatcher;
}

// until waits for a condition the dispatcher's loops bring about.
async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !condition(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(condition()).toBe(true);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

let groups = 0;
const record = () => createGroup(fixture.store, fixture.operator, { name: `g${(groups += 1)}` });
const seqs = (sink: FakeSink) => sink.received.map((each) => each.seq);
const cursor = (kind: SinkKind) => cursorsOf(fixture.store).find((each) => each.kind === kind);
const failure = { action: "signIn" } as const;
const state = (kind: SinkKind) =>
  fixture.db
    .prepare("SELECT delivered_at, failing_since, error_code FROM audit_sinks WHERE name = ?")
    .get(kind) as
    | {
        delivered_at: number | null;
        failing_since: number | null;
        error_code: string | null;
      }
    | undefined;

describe("the dispatcher", () => {
  it("delivers every event retained to a new sink, then each new one as it is recorded", async () => {
    record();
    record();
    const sink = new FakeSink();
    start(fixture.store, [sink]);
    await until(() => sink.received.length === 2);
    record();
    await until(() => sink.received.length === 3);
    expect(seqs(sink)).toEqual([1, 2, 3]);
    expect(cursor("file")?.delivered).toBe(3);
    expect(JSON.parse(sink.received[2]?.json ?? "{}")).toMatchObject({ metadata: { sequence: 3 } });
  });

  it("starts a new sink at the oldest event retained, or the latest taken when none is", async () => {
    record();
    record();
    fixture.advance(400 * 24 * 60 * 60_000);
    expect(await pruneAuditEvents(fixture.store, { retentionDays: 365 })).toBe(2);
    expect(openCursor(fixture.store, "stdout")).toBe(2);
    // The browser session has long expired; the command line records still.
    issuePasskeyLink(fixture.store, "operator");
    expect(openCursor(fixture.store, "file")).toBe(2);
  });

  it("sends a failed batch again, and resumes from its cursor after a restart", async () => {
    record();
    record();
    const sink = new FakeSink();
    let failing = true;
    sink.answer = () => {
      if (failing) {
        failing = false;
        throw new Error("EIO");
      }
    };
    const first = start(fixture.store, [sink]);
    await until(() => sink.received.length === 2);
    await first.stop();
    expect(sink.closed).toBe(false);
    record();
    const again = new FakeSink();
    start(fixture.store, [again]);
    await until(() => again.received.length === 1);
    expect([seqs(sink), seqs(again)]).toEqual([[1, 2], [3]]);
  });

  it("says when a sink starts failing, every report interval while it fails, and when it recovers", async () => {
    record();
    const sink = new FakeSink();
    let failing = true;
    sink.answer = () => {
      if (failing) {
        throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      }
    };
    start(fixture.store, [sink]);
    await until(() => logged.length === 1);
    // Retries go on, saying nothing more until the interval has passed.
    await settle();
    expect(logged).toHaveLength(1);
    fixture.advance(15 * 60_000);
    await until(() => logged.length === 2);
    failing = false;
    await until(() => logged.length === 3);
    expect(seqs(sink)).toEqual([1]);
  });

  it("holds an open failure, and the events after it, until its minute ends", async () => {
    fixture.now = Math.floor(fixture.now / 60_000) * 60_000;
    record();
    recordFailure(fixture.store, { kind: "none", origin: testOrigin }, failure);
    record();
    const sink = new FakeSink();
    start(fixture.store, [sink], { pollInterval: 10 });
    await until(() => sink.received.length === 1);
    recordFailure(fixture.store, { kind: "none", origin: testOrigin }, failure);
    await settle();
    expect(seqs(sink)).toEqual([1]);
    fixture.advance(60_000);
    await until(() => sink.received.length === 3);
    expect(JSON.parse(sink.received[1]?.json ?? "{}")).toMatchObject({ count: 2 });
  });

  it("holds back nothing for a failure recorded before the clock stepped back", async () => {
    recordFailure(fixture.store, { kind: "none", origin: testOrigin }, failure);
    fixture.advance(-60 * 60_000);
    record();
    const sink = new FakeSink();
    start(fixture.store, [sink], { pollInterval: 10 });
    await until(() => sink.received.length === 2);
  });

  it("holds back nothing for a delivered failure that a small step back makes look open", async () => {
    fixture.now = Math.floor(fixture.now / 60_000) * 60_000 + 10_000;
    recordFailure(fixture.store, { kind: "none", origin: testOrigin }, failure);
    fixture.advance(55_000);
    const sink = new FakeSink();
    start(fixture.store, [sink], { pollInterval: 10 });
    await until(() => sink.received.length === 1);
    fixture.advance(-30_000);
    expect(nextOpenEnd(fixture.store, 1)).toBeUndefined();
    record();
    await until(() => sink.received.length === 2);
  });

  it("closes a failure once it takes it, so a count made while it is in flight starts a new event", async () => {
    fixture.now = Math.floor(fixture.now / 60_000) * 60_000 + 10_000;
    recordFailure(fixture.store, { kind: "none", origin: testOrigin }, failure);
    fixture.advance(55_000);
    const sink = new FakeSink();
    let exported: readonly AuditRecord[] = [];
    let release: (() => void) | undefined;
    sink.answer = (batch) =>
      new Promise<void>((resolve) => {
        exported = batch;
        release = resolve;
      });
    start(fixture.store, [sink]);
    await until(() => release !== undefined);
    fixture.advance(-30_000);
    recordFailure(fixture.store, { kind: "none", origin: testOrigin }, failure);
    const counts = () =>
      eventsAfter(fixture.db).map((each) => [
        each.seq,
        (JSON.parse(each.event) as { count: number }).count,
      ]);
    expect([JSON.parse(exported[0]?.json ?? "{}").count, counts()]).toEqual([
      1,
      [
        [1, 1],
        [2, 1],
      ],
    ]);
    release?.();
    await until(() => cursor("file")?.delivered === 1);
  });

  it("reads for delivery through the open events' index", () => {
    for (const [query, parameters] of [
      [batchQuery, { delivered: 0, now: 0 }],
      [openEndQuery, { delivered: 0, now: 0 }],
    ] as const) {
      const plan = fixture.db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(parameters) as {
        detail: string;
      }[];
      expect(plan.map((row) => row.detail)).toContainEqual(
        expect.stringMatching(/USING (COVERING )?INDEX audit_events_open/),
      );
    }
  });

  it("names a stalled delivery without ending it, until it completes", async () => {
    record();
    const sink = new FakeSink();
    let release: (() => void) | undefined;
    sink.answer = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    start(fixture.store, [sink]);
    await until(() => release !== undefined);
    await settle();
    expect(logged).toHaveLength(0);
    fixture.advance(60_000);
    await until(() => logged.length === 1);
    await settle();
    expect(logged).toHaveLength(1);
    fixture.advance(15 * 60_000);
    await until(() => logged.length === 2);
    expect(cursor("file")?.delivered).toBe(0);
    release?.();
    await until(() => logged.length === 3);
    await until(() => cursor("file")?.delivered === 1);
  });

  it("delivers what is pending when it stops", async () => {
    const sink = new FakeSink();
    const dispatcher = start(fixture.store, [sink]);
    record();
    record();
    await dispatcher.stop();
    expect(seqs(sink)).toEqual([1, 2]);
  });

  it("never holds up a write while a sink is stalled, and stops it after the grace", async () => {
    const sink = new FakeSink();
    sink.answer = () => new Promise<void>(() => undefined);
    const dispatcher = start(fixture.store, [sink]);
    record();
    record();
    expect(lastSeq(fixture.db)).toBe(2);
    const stopping = Date.now();
    await dispatcher.stop();
    expect(Date.now() - stopping).toBeLessThan(1000);
    expect(cursor("file")?.delivered).toBe(0);
  });

  it("keeps a sink's delivery: when it last delivered, and since when and why it fails, until it delivers again", async () => {
    record();
    const sink = new FakeSink();
    let code: string | undefined = "ENOSPC";
    sink.answer = () => {
      if (code !== undefined) {
        throw Object.assign(new Error("no space left on /var/lib/agention-audit"), { code });
      }
    };
    const failingFrom = fixture.now;
    start(fixture.store, [sink]);
    await until(() => state("file")?.error_code === "ENOSPC");
    expect(state("file")).toEqual({
      delivered_at: null,
      failing_since: failingFrom,
      error_code: "ENOSPC",
    });
    fixture.advance(1_000);
    code = "EACCES";
    await until(() => state("file")?.error_code === "EACCES");
    expect(state("file")?.failing_since).toBe(failingFrom);
    code = undefined;
    await until(() => sink.received.length === 1);
    await until(() => state("file")?.delivered_at !== null);
    expect(state("file")).toEqual({
      delivered_at: fixture.now,
      failing_since: null,
      error_code: null,
    });
  });

  it("keeps a failure from before a restart until the sink next delivers, and says since when", async () => {
    record();
    openCursor(fixture.store, "file");
    advanceCursor(fixture.store, "file", 1);
    const failingFrom = fixture.now;
    noteSinkFailure(fixture.store, "file", { errorClass: "retryable", code: "EIO" });
    fixture.advance(60_000);
    const sink = new FakeSink();
    sink.answer = () => {
      throw new Error("no code");
    };
    start(fixture.store, [sink]);
    await settle();
    // Nothing to deliver yet, so the failure stands as it was.
    expect(state("file")?.error_code).toBe("EIO");
    record();
    // A failure with no code clears the code, keeping since when.
    await until(() => logged.some((line) => line.includes("is failing")));
    expect(state("file")).toMatchObject({ failing_since: failingFrom, error_code: null });
    fixture.advance(15 * 60_000);
    await until(() => logged.some((line) => line.includes("still failing")));
    expect(logged.find((line) => line.includes("still failing"))).toContain(
      `since ${new Date(failingFrom).toISOString()}`,
    );
  });

  it("notes a failure of reading the database as the sink's, so Settings and stderr agree", async () => {
    record();
    const sink = new FakeSink();
    start(fixture.store, [sink]);
    await until(() => sink.received.length === 1);
    // Reading the next batch fails, as a database that cannot be read does.
    const prepare = fixture.db.prepare.bind(fixture.db);
    const reading = vi.spyOn(fixture.db, "prepare").mockImplementation((sql: string) => {
      if (sql === batchQuery) {
        throw Object.assign(new Error("disk I/O error"), { code: "ERR_SQLITE_ERROR" });
      }
      return prepare(sql);
    });
    record();
    await until(() => state("file")?.error_code === "ERR_SQLITE_ERROR");
    expect(logged.some((line) => line.includes("is failing: ERR_SQLITE_ERROR"))).toBe(true);
    reading.mockRestore();
    await until(() => sink.received.length === 2);
    await until(() => state("file")?.error_code === null);
  });

  it("advances by the events a delivery accepted, sending the rest in the next batch", async () => {
    record();
    record();
    record();
    const sink = new FakeSink();
    sink.answer = (batch) => ({ outcome: "accepted", count: Math.min(2, batch.length) });
    start(fixture.store, [sink]);
    await until(() => cursor("file")?.delivered === 3);
    expect(sink.offered.map((batch) => batch.map((each) => each.seq))).toEqual([[1, 2, 3], [3]]);
  });

  it("waits as long as a failing destination asks before sending again, whatever is recorded meanwhile", async () => {
    record();
    const sink = new FakeSink();
    const tried: number[] = [];
    sink.answer = () => {
      tried.push(Date.now());
      return tried.length === 1
        ? { outcome: "retry", reason: "HTTP 429", status: 429, retryAfter: 200 }
        : undefined;
    };
    const dispatcher = new AuditDispatcher(fixture.store, [sink], {
      log: (message) => logged.push(message),
      backoff: { first: 5, longest: 1_000 },
      checkInterval: 5,
    });
    dispatcher.start();
    dispatchers.push(dispatcher);
    // The failure is noted just before the retry's wait begins.
    await until(() => logged.length === 1);
    record();
    await until(() => sink.received.length === 2);
    expect((tried[1] ?? 0) - (tried[0] ?? 0)).toBeGreaterThanOrEqual(190);
    expect(logged[0]).toContain("429");
  });

  it("pauses a sink its destination refused, keeping its cursor and events from retention, until the next start", async () => {
    record();
    const sink = new FakeSink();
    sink.answer = (batch) => ({ outcome: "paused", status: 400, refused: batch.length });
    const first = start(fixture.store, [sink]);
    await until(() => logged.length === 1);
    expect(logged[0]).toContain("400");
    expect(logged[0]).toContain(refusedSinkFix(400));
    expect(
      fixture.db.prepare("SELECT failing_since, error_class, error_status FROM audit_sinks").get(),
    ).toEqual({ failing_since: fixture.now, error_class: "refused", error_status: 400 });
    record();
    await settle();
    expect(sink.offered).toHaveLength(1);
    fixture.advance(400 * 24 * 60 * 60_000);
    expect(await pruneAuditEvents(fixture.store, { retentionDays: 365 })).toBe(0);
    await first.stop();
    sink.answer = () => undefined;
    start(fixture.store, [sink]);
    await until(() => sink.received.length === 2);
    expect(state("file")).toMatchObject({ failing_since: null, error_code: null });
  });

  it("names agention audit skip-event only for a refusal of a single event, keeping which", async () => {
    record();
    record();
    record();
    const sink = new FakeSink("otlp");
    // The destination refuses the batch as sent; then, as a 413 does once
    // the sink has halved its way down to one event, that one alone.
    sink.answer = (batch) => ({ outcome: "paused", status: 400, refused: batch.length });
    const first = start(fixture.store, [sink]);
    await until(() => logged.length === 1);
    const refused = () =>
      fixture.db.prepare("SELECT refused_seq FROM audit_sinks WHERE name = 'otlp'").get();
    expect([logged[0], refused()]).toEqual([
      expect.not.stringContaining("skip-event"),
      { refused_seq: null },
    ]);
    await first.stop();

    sink.answer = () => ({ outcome: "paused", status: 413, refused: 1 });
    start(fixture.store, [sink]);
    await until(() => logged.length === 2);
    expect([logged[1], refused()]).toEqual([
      expect.stringContaining("agention audit skip-event --data DIR otlp"),
      { refused_seq: 1 },
    ]);
    // It says so again every report interval while the sink stays paused.
    fixture.advance(15 * 60_000);
    await until(() => logged.length === 3);
    expect(logged[2]).toContain("agention audit skip-event --data DIR otlp");
  });

  it("names no event to skip once a restart before the skip sends it with the events behind it", async () => {
    record();
    const sink = new FakeSink("otlp");
    // A destination that refuses the first event's content, alone or not.
    sink.answer = (batch) => ({ outcome: "paused", status: 400, refused: batch.length });
    const first = start(fixture.store, [sink]);
    await until(() => logged.length === 1);
    expect(logged[0]).toContain("skip-event");
    record();
    record();
    await first.stop();

    start(fixture.store, [sink]);
    await until(() => logged.length === 2);
    expect([sink.offered.at(-1)?.length, logged[1]]).toEqual([
      3,
      expect.not.stringContaining("skip-event"),
    ]);
    expect(skipEvent(fixture.store, "otlp")).toEqual({ outcome: "no_single_event", status: 400 });
  });

  it.each([
    [400, true],
    [413, true],
    [422, true],
    [401, false],
    [403, false],
    [404, false],
    [405, false],
    [407, false],
    [302, false],
    [500, false],
  ])("names the single event an HTTP %i refused for skip-event: %s", async (status, named) => {
    record();
    const sink = new FakeSink("otlp");
    sink.answer = () => ({ outcome: "paused", status, refused: 1 });
    start(fixture.store, [sink]);
    await until(() => logged.length === 1);
    expect([
      logged[0]?.includes("agention audit skip-event"),
      fixture.db.prepare("SELECT refused_seq FROM audit_sinks").get(),
    ]).toEqual([named, { refused_seq: named ? 1 : null }]);
    expect(skipEvent(fixture.store, "otlp")).toMatchObject({
      outcome: named ? "skipped" : "no_single_event",
    });
  });

  it("stops a sink whose cursor is removed while it runs, giving it no new one", async () => {
    record();
    const sink = new FakeSink();
    start(fixture.store, [sink]);
    await until(() => sink.received.length === 1);
    expect(forgetSink(fixture.store, "file")).toBe(1);
    // The forgetting's own event is delivered, and the sink then stops.
    await until(() => logged.length === 1);
    const received = sink.received.length;
    record();
    await settle();
    expect([sink.received.length, cursor("file")]).toEqual([received, undefined]);
  });
});

describe("a cursor no sink is configured for", () => {
  it("is kept, named at start and every report interval, and holds back retention until forgotten", async () => {
    record();
    openCursor(fixture.store, "stdout");
    start(fixture.store, [new FakeSink("file")]);
    expect(logged).toHaveLength(1);
    await settle();
    expect(logged).toHaveLength(1);
    fixture.advance(15 * 60_000);
    await until(() => logged.length === 2);
    expect(cursor("stdout")?.delivered).toBe(0);
    fixture.advance(400 * 24 * 60 * 60_000);
    expect(await pruneAuditEvents(fixture.store, { retentionDays: 365 })).toBe(0);
    const before = lastSeq(fixture.db);
    expect(forgetSink(fixture.store, "stdout")).toBe(0);
    expect(forgetSink(fixture.store, "stdout")).toBeUndefined();
    expect(cursor("stdout")).toBeUndefined();
    const [forgotten] = eventsAfter(fixture.db, before);
    expect(forgotten).toMatchObject({ action: "forgetSink", credential_kind: "cli" });
    expect(JSON.parse(forgotten?.event ?? "{}")).toMatchObject({
      resources: [{ type: "audit_sink", uid: "audit_sink:stdout", data: { delivered_seq: 0 } }],
    });
  });
});
