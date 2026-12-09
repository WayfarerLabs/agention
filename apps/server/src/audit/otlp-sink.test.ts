import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGroup } from "../store/index.ts";
import { Fixture } from "../store/test-fixture.ts";
import type { AuditRecord } from "./cursors.ts";
import { cursorsOf, skipEvent } from "./cursors.ts";
import { AuditDispatcher } from "./dispatcher.ts";
import {
  type AnswerSort,
  fetchBadPorts,
  type OtlpAnswer,
  OtlpSink,
  readOtlpHeaders,
  retryAfterOf,
  sortAnswer,
} from "./sinks/otlp.ts";
import { eventsAfter } from "./test-events.ts";

// The OTLP sink: how it sorts a destination's answers, and what it sends to
// a receiver on the loopback and does with each answer, through the
// dispatcher.

describe("sorting an answer", () => {
  const cases: [string, OtlpAnswer, number, AnswerSort][] = [
    ["a 200", { status: 200 }, 3, "accepted"],
    ["a 202", { status: 202 }, 1, "accepted"],
    ["a 408", { status: 408 }, 3, "retry"],
    ["a 429", { status: 429 }, 3, "retry"],
    ["a 502", { status: 502 }, 3, "retry"],
    ["a 503", { status: 503 }, 3, "retry"],
    ["a 504", { status: 504 }, 3, "retry"],
    ["a timeout", { failure: "timeout" }, 3, "retry"],
    ["a network error", { failure: "network" }, 3, "retry"],
    ["a 401", { status: 401 }, 3, "paused"],
    ["a 403", { status: 403 }, 3, "paused"],
    ["a 404", { status: 404 }, 3, "paused"],
    ["a 500", { status: 500 }, 3, "paused"],
    ["a 501", { status: 501 }, 3, "paused"],
    ["a 301", { status: 301 }, 3, "paused"],
    ["a 302", { status: 302 }, 3, "paused"],
    ["a 307", { status: 307 }, 3, "paused"],
    ["a 308", { status: 308 }, 3, "paused"],
    ["a 400 for several events", { status: 400 }, 2, "narrow"],
    ["a 400 for a single event", { status: 400 }, 1, "paused"],
    ["a 413 for several events", { status: 413 }, 2, "halve"],
    ["a 413 for a single event", { status: 413 }, 1, "paused"],
    ["a 422 for several events", { status: 422 }, 2, "narrow"],
    ["a 422 for a single event", { status: 422 }, 1, "paused"],
  ];
  it.each(cases)("sorts %s", (_, answer, events, sorted) => {
    expect(sortAnswer(answer, events)).toBe(sorted);
  });
});

describe("the ports fetch never reaches", () => {
  it("are each refused by fetch before it connects", async () => {
    for (const port of fetchBadPorts) {
      const refusal = await fetch(`http://127.0.0.1:${port}/`).then(
        () => undefined,
        (error: unknown) => (error as { cause?: { message?: string } }).cause?.message,
      );
      expect([port, refusal]).toEqual([port, "bad port"]);
    }
  });
});

describe("reading Retry-After", () => {
  const now = Date.UTC(2026, 11, 7, 12);
  it.each([
    ["seconds", "30", 30_000],
    ["no seconds", "0", 0],
    ["an HTTP date ahead", new Date(now + 90_000).toUTCString(), 90_000],
    ["an HTTP date past", new Date(now - 90_000).toUTCString(), 0],
    ["nothing readable", "soon", undefined],
    ["a negative number", "-5", undefined],
  ])("reads %s", (_, header, wait) => {
    expect(retryAfterOf(header, now)).toBe(wait);
  });

  it("reads no header as none", () => {
    expect(retryAfterOf(null, now)).toBeUndefined();
  });
});

describe("reading the OTLP headers", () => {
  it("reads name=value pairs, decoding each value and lowering each name", () => {
    expect(readOtlpHeaders(" Authorization=Bearer%20token , dd-api-key=abc=def ")).toEqual(
      new Map([
        ["authorization", "Bearer token"],
        ["dd-api-key", "abc=def"],
      ]),
    );
    expect(readOtlpHeaders("")).toEqual(new Map());
    // A name an object's prototype would swallow is kept as any other.
    expect(readOtlpHeaders("__proto__=secret")).toEqual(new Map([["__proto__", "secret"]]));
  });

  it.each([
    ["a pair without =", "secret"],
    ["a name that is no token", "x y=secret"],
    ["an empty name", "=secret"],
    ["an empty value", "x="],
    ["a value with a line break", "x=secret%0A"],
    ["a value outside ASCII", "x=secret%C3%A9"],
    ["a value badly encoded", "x=secret%zz"],
    ["a header the sink sets", "Content-Type=secret"],
    ["a header fetch refuses, Expect", "Expect=secret"],
    ["a header fetch refuses, Upgrade", "Upgrade=secret"],
    ["a header fetch refuses, Keep-Alive", "Keep-Alive=secret"],
    ["a header twice", "x=secret,X=secret"],
  ])("refuses %s without quoting it", (_, value) => {
    const read = readOtlpHeaders(value);
    expect(read).toHaveProperty("problem");
    expect(JSON.stringify(read)).not.toContain("secret");
  });
});

// A receiver on the loopback, as a collector's OTLP/HTTP endpoint, keeping
// each request and answering as told: 200 with an empty body by default,
// or never, holding the request open.
interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: ExportRequest;
}

type Answer = { status: number; headers?: Record<string, string>; body?: string } | "never";

class Receiver {
  readonly received: Received[] = [];
  answer: (request: Received) => Answer = () => ({ status: 200 });
  readonly #server: Server;

  private constructor(server: Server) {
    this.#server = server;
  }

  static async start(): Promise<Receiver> {
    const server = createServer();
    const receiver = new Receiver(server);
    server.on("request", (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const received = {
          path: request.url ?? "",
          headers: request.headers,
          body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as ExportRequest,
        };
        receiver.received.push(received);
        const answer = receiver.answer(received);
        if (answer !== "never") {
          response.writeHead(answer.status, answer.headers).end(answer.body ?? "");
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return receiver;
  }

  url(path = "/v1/logs"): string {
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}${path}`;
  }

  // The sequences each request carried, in order.
  get sequences(): number[][] {
    return this.received.map((each) => sequencesOf(each.body));
  }

  close(): Promise<void> {
    this.#server.closeAllConnections();
    return new Promise((resolve) => this.#server.close(() => resolve()));
  }
}

// The request's JSON, as far as the tests read it.
interface AnyValue {
  stringValue?: string;
  boolValue?: boolean;
  intValue?: string;
  doubleValue?: number;
  arrayValue?: { values: AnyValue[] };
  kvlistValue?: { values: { key: string; value: AnyValue }[] };
}
interface LogRecord {
  timeUnixNano: string;
  severityNumber: number;
  severityText: string;
  eventName: string;
  body: AnyValue;
  attributes: { key: string; value: AnyValue }[];
}
interface ExportRequest {
  resourceLogs: {
    resource: { attributes: { key: string; value: AnyValue }[] };
    scopeLogs: { logRecords: LogRecord[] }[];
  }[];
}

// plain reads an AnyValue back as the JSON it was written from.
function plain(value: AnyValue): unknown {
  if (value.stringValue !== undefined) {
    return value.stringValue;
  }
  if (value.boolValue !== undefined) {
    return value.boolValue;
  }
  if (value.intValue !== undefined) {
    return Number(value.intValue);
  }
  if (value.doubleValue !== undefined) {
    return value.doubleValue;
  }
  if (value.arrayValue !== undefined) {
    return value.arrayValue.values.map(plain);
  }
  if (value.kvlistValue !== undefined) {
    return Object.fromEntries(
      value.kvlistValue.values.map((each) => [each.key, plain(each.value)]),
    );
  }
  return null;
}

const recordsOf = (body: ExportRequest) =>
  body.resourceLogs.flatMap((each) => each.scopeLogs.flatMap((scope) => scope.logRecords));

const sequencesOf = (body: ExportRequest) =>
  recordsOf(body).map((record) =>
    Number(
      record.attributes.find((each) => each.key === "agention.audit.sequence")?.value.intValue,
    ),
  );

let fixture: Fixture;
let receiver: Receiver;
let logged: string[];
const running: { stop(): Promise<void> }[] = [];

beforeEach(async () => {
  fixture = new Fixture({ otherThreads: 0 });
  receiver = await Receiver.start();
  logged = [];
});

afterEach(async () => {
  for (const each of running.splice(0)) {
    await each.stop();
  }
  await receiver.close();
  fixture.close();
});

let groups = 0;
const record = () => createGroup(fixture.store, fixture.operator, { name: `g${(groups += 1)}` });
const cursor = () => cursorsOf(fixture.store).find((each) => each.kind === "otlp")?.delivered;
const refused = () =>
  (sinkRow() as { error_class: string | null } | undefined)?.error_class === "refused";
const sinkRow = () =>
  fixture.db
    .prepare(
      "SELECT failing_since, error_class, error_code, error_status FROM audit_sinks WHERE name = 'otlp'",
    )
    .get();

// start runs a dispatcher delivering to an OTLP sink sending to the
// receiver, with the headers given.
function start(options: { headers?: Record<string, string>; url?: string; timeout?: number } = {}) {
  const sink = new OtlpSink({
    url: options.url ?? receiver.url(),
    headers: new Map(Object.entries(options.headers ?? {})),
    timeout: options.timeout ?? 2_000,
  });
  const dispatcher = new AuditDispatcher(fixture.store, [sink], {
    log: (line) => logged.push(line),
    pollInterval: 60_000,
    backoff: { first: 5, longest: 5 },
    checkInterval: 5,
    shutdownGrace: 50,
  });
  dispatcher.start();
  const run = {
    sink,
    stop: async () => {
      await dispatcher.stop();
      await sink.close();
    },
  };
  running.push(run);
  return run;
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !condition(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(condition()).toBe(true);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("the OTLP sink", () => {
  it("sends each event as a log record, its OCSF event the body, with the headers given", async () => {
    record();
    record();
    start({ headers: { authorization: "Bearer token", "x-scope-orgid": "tenant" } });
    await until(() => cursor() === 2);
    expect(receiver.received).toHaveLength(1);
    const [request] = receiver.received;
    expect(request?.path).toBe("/v1/logs");
    expect(request?.headers).toMatchObject({
      "content-type": "application/json",
      authorization: "Bearer token",
      "x-scope-orgid": "tenant",
    });
    expect(request?.headers["user-agent"]).toMatch(/^agention\//);
    const body = request?.body as ExportRequest;
    expect(body.resourceLogs).toHaveLength(1);
    expect(
      plain({ kvlistValue: { values: body.resourceLogs[0]?.resource.attributes ?? [] } }),
    ).toEqual({ "service.name": "agention", "service.version": expect.any(String) });
    const stored = eventsAfter(fixture.db);
    expect(recordsOf(body)).toEqual(
      stored.map((each) => ({
        timeUnixNano: `${each.time}000000`,
        severityNumber: 9,
        severityText: "INFO",
        eventName: "ocsf.api_activity",
        body: expect.anything(),
        attributes: [
          { key: "ocsf.class_uid", value: { intValue: "6003" } },
          { key: "ocsf.activity_id", value: { intValue: "1" } },
          { key: "agention.audit.sequence", value: { intValue: String(each.seq) } },
        ],
      })),
    );
    expect(recordsOf(body).map((each) => plain(each.body))).toEqual(
      stored.map((each) => JSON.parse(each.event)),
    );
  });

  it("marks a failure's record WARN, as an Authentication event", async () => {
    const sink = new OtlpSink({ url: receiver.url(), headers: new Map() });
    const failure: AuditRecord = {
      seq: 1,
      uid: "u",
      time: 1,
      json: JSON.stringify({ class_uid: 3002, activity_id: 1, status_id: 2 }),
    };
    expect(await sink.deliver([failure])).toEqual({ outcome: "accepted", count: 1, rejected: 0 });
    expect(recordsOf(receiver.received[0]?.body as ExportRequest)[0]).toMatchObject({
      severityNumber: 13,
      severityText: "WARN",
      eventName: "ocsf.authentication",
    });
  });

  it("pauses on a refusal for good, sending that one request and nothing more, until the next start", async () => {
    record();
    receiver.answer = () => ({ status: 401 });
    const first = start();
    await until(() => logged.length === 1);
    expect(logged[0]).toContain("401");
    expect(sinkRow()).toEqual({
      failing_since: fixture.now,
      error_class: "refused",
      error_code: null,
      error_status: 401,
    });
    record();
    await settle();
    fixture.advance(60_000);
    record();
    await settle();
    expect([receiver.received.length, cursor()]).toEqual([1, 0]);
    // Every report interval it says so again, with how far behind it is.
    expect(logged).toHaveLength(1);
    fixture.advance(15 * 60_000);
    await until(() => logged.length === 2);
    expect(logged[1]).toContain("401");
    expect(logged[1]).toMatch(/\b3\b/);
    expect(receiver.received).toHaveLength(1);
    await first.stop();

    // The next start sends the batch again, and its result overwrites the
    // refusal.
    receiver.answer = () => ({ status: 200 });
    start();
    await until(() => cursor() === 3);
    expect(receiver.sequences).toEqual([[1], [1, 2, 3]]);
    expect(sinkRow()).toEqual({
      failing_since: null,
      error_class: null,
      error_code: null,
      error_status: null,
    });
  });

  it("counts a partial success's rejected events in what it answers", async () => {
    receiver.answer = () => ({
      status: 200,
      body: JSON.stringify({ partialSuccess: { rejectedLogRecords: "1" } }),
    });
    const sink = new OtlpSink({ url: receiver.url(), headers: new Map() });
    const event: AuditRecord = { seq: 1, uid: "u", time: 1, json: "{}" };
    expect(await sink.deliver([event, { ...event, seq: 2 }])).toEqual({
      outcome: "accepted",
      count: 2,
      rejected: 1,
    });
  });

  it("dates a pause from the refusal, not from failures before it", async () => {
    record();
    let refusing = false;
    receiver.answer = () => ({ status: refusing ? 401 : 503 });
    start();
    await until(() => (sinkRow() as { error_status: number | null }).error_status === 503);
    const failingFrom = (sinkRow() as { failing_since: number }).failing_since;
    fixture.advance(60_000);
    refusing = true;
    await until(refused);
    expect([failingFrom, (sinkRow() as { failing_since: number }).failing_since]).toEqual([
      fixture.now - 60_000,
      fixture.now,
    ]);
  });

  it("pauses on a status beyond HTTP's, keeping it", async () => {
    record();
    receiver.answer = () => ({ status: 600 });
    start();
    await until(refused);
    expect(sinkRow()).toMatchObject({ error_class: "refused", error_status: 600 });
  });

  it("follows no redirect, pausing on it", async () => {
    record();
    receiver.answer = (request) =>
      request.path === "/v1/logs"
        ? { status: 307, headers: { location: receiver.url("/elsewhere") } }
        : { status: 200 };
    start();
    await until(refused);
    await settle();
    expect(receiver.received.map((each) => each.path)).toEqual(["/v1/logs"]);
    expect(sinkRow()).toMatchObject({ error_class: "refused", error_status: 307 });
  });

  it("retries a busy destination, keeping the status as a retryable failure", async () => {
    record();
    let busy = 2;
    receiver.answer = () =>
      busy-- > 0 ? { status: 503, headers: { "retry-after": "0" } } : { status: 200 };
    start();
    await until(() => (sinkRow() as { error_status: number | null }).error_status === 503);
    expect(sinkRow()).toMatchObject({ error_class: "retryable", error_status: 503 });
    await until(() => cursor() === 1);
    expect(receiver.sequences).toEqual([[1], [1], [1]]);
    expect(sinkRow()).toMatchObject({ error_class: null, error_status: null });
  });

  it("answers how long a busy destination asks to wait", async () => {
    receiver.answer = () => ({ status: 429, headers: { "retry-after": "7" } });
    const sink = new OtlpSink({ url: receiver.url(), headers: new Map() });
    const event: AuditRecord = { seq: 1, uid: "u", time: 1, json: "{}" };
    expect(await sink.deliver([event])).toEqual({
      outcome: "retry",
      reason: "HTTP 429",
      status: 429,
      retryAfter: 7_000,
    });
  });

  it("retries a destination that does not answer within its timeout, or cannot be reached", async () => {
    record();
    receiver.answer = () => "never";
    const timing = start({ timeout: 50 });
    const code = () => (sinkRow() as { error_code: string | null }).error_code;
    await until(() => code() === "ETIMEDOUT");
    expect(sinkRow()).toMatchObject({ error_class: "retryable", error_code: "ETIMEDOUT" });
    await timing.stop();
    const port = new URL(receiver.url()).port;
    await receiver.close();
    // A first try may meet the closing receiver's socket; the tries after it
    // find the port closed.
    start({ url: `http://127.0.0.1:${port}/v1/logs` });
    await until(() => code() === "ECONNREFUSED");
    expect(sinkRow()).toMatchObject({ error_class: "retryable", error_code: "ECONNREFUSED" });
    receiver = await Receiver.start();
  });

  it("advances past the events a partial success rejected, counting them, never sending them again", async () => {
    record();
    record();
    let first = true;
    receiver.answer = () => {
      const rejected = first ? 1 : 0;
      first = false;
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          partialSuccess: { rejectedLogRecords: String(rejected), errorMessage: "bad record" },
        }),
      };
    };
    start();
    await until(() => cursor() === 2);
    expect(logged).toHaveLength(1);
    record();
    await until(() => cursor() === 3);
    expect(receiver.sequences).toEqual([[1, 2], [3]]);
    expect(logged).toHaveLength(1);
  });

  it("halves a batch a 413 refuses, keeping it halved, and pauses on a single event refused", async () => {
    for (let i = 0; i < 5; i++) {
      record();
    }
    // The destination takes at most two events in a request.
    receiver.answer = (request) =>
      sequencesOf(request.body).length > 2 ? { status: 413 } : { status: 200 };
    start();
    await until(() => cursor() === 5);
    expect(receiver.sequences).toEqual([[1, 2, 3, 4, 5], [1, 2, 3], [1, 2], [3, 4], [5]]);
    // Later batches stay halved.
    record();
    record();
    record();
    await until(() => cursor() === 8);
    expect(receiver.sequences.slice(5)).toEqual([[6, 7], [8]]);
    // Then it takes none.
    receiver.answer = () => ({ status: 413 });
    record();
    record();
    await until(refused);
    expect(receiver.sequences.slice(7)).toEqual([[9, 10], [9]]);
    expect([cursor(), sinkRow()]).toMatchObject([8, { error_class: "refused", error_status: 413 }]);
    // The event it refused alone is kept, for agention audit skip-event.
    expect(
      fixture.db.prepare("SELECT refused_seq FROM audit_sinks WHERE name = 'otlp'").get(),
    ).toEqual({ refused_seq: 9 });
  });

  it.each([400, 422])(
    "halves a batch an HTTP %i refuses down to the one event refused, which skip-event moves past",
    async (status) => {
      for (let i = 0; i < 5; i++) {
        record();
      }
      // The destination refuses the third event's content, alone or not.
      receiver.answer = (request) =>
        sequencesOf(request.body).includes(3) ? { status } : { status: 200 };
      const first = start();
      await until(refused);
      expect(receiver.sequences).toEqual([[1, 2, 3, 4, 5], [1, 2, 3], [1, 2], [3, 4], [3]]);
      expect([cursor(), logged.at(-1)]).toEqual([
        2,
        expect.stringContaining("agention audit skip-event --data DIR otlp"),
      ]);
      expect(skipEvent(fixture.store, "otlp")).toMatchObject({ outcome: "skipped", seq: 3 });
      await first.stop();

      // The next start resumes from the event after, the skip's own included.
      start();
      await until(() => cursor() === 6);
      expect(receiver.sequences.slice(5)).toEqual([[4, 5, 6]]);
    },
  );

  it("narrows a batch a stray 400 refuses only until it delivers that batch's events", async () => {
    for (let i = 0; i < 8; i++) {
      record();
    }
    // The destination refuses the first request alone, then takes all.
    receiver.answer = () => (receiver.received.length === 1 ? { status: 400 } : { status: 200 });
    start();
    await until(() => cursor() === 8);
    expect(receiver.sequences).toEqual([
      [1, 2, 3, 4, 5, 6, 7, 8],
      [1, 2, 3, 4],
      [5, 6, 7, 8],
    ]);
    // Later batches go at full size again.
    for (let i = 0; i < 8; i++) {
      record();
    }
    await until(() => cursor() === 16);
    expect(receiver.sequences.slice(3)).toEqual([[9, 10, 11, 12, 13, 14, 15, 16]]);
    expect(logged).toEqual([]);
  });

  it("narrows a batch a restart sends to the event refused alone before it, so skip-event still reaches it", async () => {
    record();
    // The destination refuses the first event's content, alone or not.
    receiver.answer = (request) =>
      sequencesOf(request.body).includes(1) ? { status: 400 } : { status: 200 };
    const first = start();
    await until(refused);
    expect(logged.at(-1)).toContain("agention audit skip-event --data DIR otlp");
    // More are recorded, and the server restarts before anyone skips it.
    record();
    record();
    await first.stop();

    const lines = logged.length;
    const second = start();
    await until(() => logged.length > lines);
    expect(receiver.sequences).toEqual([[1], [1, 2, 3], [1, 2], [1]]);
    expect(logged.at(-1)).toContain("agention audit skip-event --data DIR otlp");
    expect(skipEvent(fixture.store, "otlp")).toMatchObject({ outcome: "skipped", seq: 1 });
    await second.stop();

    start();
    await until(() => cursor() === 4);
    expect(receiver.sequences.slice(4)).toEqual([[2, 3, 4]]);
  });

  it.each([401, 403, 404])(
    "sends a batch an HTTP %i refuses once, without halving it, naming no event to skip",
    async (status) => {
      record();
      record();
      record();
      receiver.answer = () => ({ status });
      start();
      await until(refused);
      await settle();
      expect(receiver.sequences).toEqual([[1, 2, 3]]);
      expect(logged.at(-1)).not.toContain("skip-event");
      expect(skipEvent(fixture.store, "otlp")).toEqual({ outcome: "no_single_event", status });
      // Nor for a single event.
      const sink = new OtlpSink({ url: receiver.url(), headers: new Map() });
      const event: AuditRecord = { seq: 1, uid: "u", time: 1, json: "{}" };
      expect(await sink.deliver([event])).toStrictEqual({
        outcome: "paused",
        status,
        refusedSeq: undefined,
      });
    },
  );

  it("keeps its headers and its URL out of every event, stderr line and audit_sinks row", async () => {
    const marker = "MARKER";
    record();
    let answers: Answer[] = [{ status: 503 }, "never", { status: 401 }];
    // The row as each request arrives holds the failure before it.
    const rows = () => JSON.stringify(fixture.db.prepare("SELECT * FROM audit_sinks").all());
    const kept: string[] = [];
    receiver.answer = () => {
      kept.push(rows());
      return answers.shift() ?? { status: 401 };
    };
    const headers = { authorization: `Bearer ${marker}-token`, "x-api-key": `${marker}-key` };
    const url = receiver.url(`/${marker}/v1/logs`);
    const run = start({ headers, url, timeout: 50 });
    await until(refused);
    const lines = logged.length;
    fixture.advance(15 * 60_000);
    await until(() => logged.length > lines);
    await run.stop();
    // And once the destination is gone.
    answers = [];
    const port = new URL(url).port;
    await receiver.close();
    const before = logged.length;
    start({ headers, url: `http://127.0.0.1:${port}/${marker}/v1/logs` });
    await until(() => logged.length > before);
    receiver = await Receiver.start();
    expect(logged.length).toBeGreaterThanOrEqual(4);
    expect(kept).toEqual([
      expect.stringContaining(`"error_class":null`),
      expect.stringContaining('"error_status":503'),
      expect.stringContaining('"error_code":"ETIMEDOUT"'),
    ]);
    const events = eventsAfter(fixture.db).map((each) => each.event);
    for (const text of [...events, ...logged, ...kept, rows()]) {
      expect(text).not.toContain(marker);
    }
  });
});
