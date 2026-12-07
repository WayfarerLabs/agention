import {
  type AuditEvent,
  type AuditEventList,
  type AuditSinkList,
  type ErrorBody,
  generalApi,
  generalApiHeader,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { issuePasskeyLink } from "../auth/passkey-links.ts";
import { hashOfSecret } from "../auth/secrets.ts";
import { TestAuthenticator, TestBrowser } from "../http/test-browser.ts";
import { codeOf, Harness } from "../http/test-harness.ts";
import { advanceCursor, noteSinkFailure, openCursor } from "./cursors.ts";
import { auditEventsStatement, listAuditSinks } from "./read.ts";
import { eventsAfter, lastSeq } from "./test-events.ts";

// Reading the audit log: a page of its events, newest first, filtered by one
// credential, an action or an outcome, and each sink's delivery; read by the
// operator's browser and by a key holding audit:read, never an agent, and
// never recorded.

let harness: Harness;

beforeEach(() => {
  harness = new Harness({ name: "Work" });
});

afterEach(() => {
  harness.close();
});

const read = async (query = "") => {
  const response = await harness.web("GET", `/audit/events${query}`);
  expect(codeOf(response)).toBe("ok");
  return (response.body as AuditEventList).events;
};

const seqs = (events: AuditEvent[]) => events.map((each) => each.seq);

// A log with events of several credentials of each kind, actions and
// outcomes: groups made through two browser sessions and two keys, threads
// started by two agents' sessions, a link issued on the command line, and a
// failed sign-in. It answers the credentials of the first of each kind.
async function seed(): Promise<{ keyId: number; browserId: string; registrationId: number }> {
  const { db } = harness.fixture;
  // The browser session the harness's cookie names.
  const sessionId = () =>
    (
      db
        .prepare("SELECT id FROM browser_sessions WHERE hash = ?")
        .get(hashOfSecret(harness.cookie) ?? null) as { id: string }
    ).id;
  const browserId = sessionId();
  await harness.web("POST", "/groups", { name: "Infra" });
  const { key, secret } = await harness.createKey(["sessions:read", "sessions:write"]);
  await harness.operator(secret, "POST", "/groups", { name: "Docs" });
  await harness.operator(secret, "POST", "/groups", { name: "Ops" });
  const { secret: other } = await harness.createKey(["sessions:write"], { kind: "none" }, "other");
  await harness.operator(other, "POST", "/groups", { name: "Other" });
  const builder = await harness.approvedAgent("builder", "main");
  const reviewer = await harness.approvedAgent("reviewer", "main");
  for (const [agent, path] of [
    [builder, "/s/builder/main/threads"],
    [reviewer, "/s/reviewer/main/threads"],
  ] as const) {
    await harness.signed(agent, "POST", path, { request_id: "r-1", title: "A question" });
  }
  // A second browser session, which writes too.
  harness.signIn();
  expect(sessionId()).not.toBe(browserId);
  await harness.web("POST", "/groups", { name: "Later" });
  issuePasskeyLink(harness.fixture.store, "operator");
  await new TestBrowser(harness).signIn(new TestAuthenticator());
  return { keyId: key.id, browserId, registrationId: harness.registrationId(builder) };
}

describe("reading the audit log's events", () => {
  it("answers newest first, in pages that together are the whole log", async () => {
    await seed();
    const whole = await read("?limit=100");
    expect(seqs(whole)).toEqual(
      eventsAfter(harness.fixture.db)
        .map((each) => each.seq)
        .reverse(),
    );
    const paged: AuditEvent[] = [];
    let page = await read("?limit=2");
    while (page.length > 0) {
      paged.push(...page);
      if (page.length < 2) {
        break;
      }
      page = await read(`?limit=2&before=${page.at(-1)?.seq}`);
    }
    expect(paged).toEqual(whole);
    // Each event carries its columns beside the OCSF object as delivered.
    const stored = eventsAfter(harness.fixture.db).at(-1);
    expect(whole[0]).toMatchObject({
      seq: stored?.seq,
      action: stored?.action,
      outcome: stored?.outcome,
      event: JSON.parse(stored?.event ?? "{}") as object,
    });
  });

  it("filters by one credential, an action and an outcome, alone and together", async () => {
    const { keyId, browserId, registrationId } = await seed();
    const stored = eventsAfter(harness.fixture.db);
    const expected = (keep: (each: (typeof stored)[number]) => boolean) =>
      stored
        .filter(keep)
        .map((each) => each.seq)
        .reverse();
    const key = `credential_kind=api_key&credential_id=${keyId}`;
    const browser = `credential_kind=browser_session&credential_id=${browserId}`;
    const agent = `credential_kind=registration&credential_id=${registrationId}`;
    // Each kind holds another credential's events too, which the filter by
    // one leaves out.
    for (const kind of ["api_key", "browser_session", "registration"]) {
      const ids = new Set(
        stored.filter((each) => each.credential_kind === kind).map((each) => each.credential_id),
      );
      expect(ids.size).toBeGreaterThan(1);
    }
    const cases: [string, (each: (typeof stored)[number]) => boolean][] = [
      [key, (each) => each.credential_kind === "api_key" && each.credential_id === String(keyId)],
      [
        browser,
        (each) => each.credential_kind === "browser_session" && each.credential_id === browserId,
      ],
      [
        agent,
        (each) =>
          each.credential_kind === "registration" && each.credential_id === String(registrationId),
      ],
      ["credential_kind=cli", (each) => each.credential_kind === "cli"],
      ["credential_kind=none", (each) => each.credential_kind === "none"],
      ["action=createGroup", (each) => each.action === "createGroup"],
      ["outcome=failure", (each) => each.outcome === "failure"],
      ["outcome=success", (each) => each.outcome === "success"],
      [
        `${key}&action=createGroup`,
        (each) => each.credential_id === String(keyId) && each.action === "createGroup",
      ],
      [
        "action=createGroup&outcome=failure",
        (each) => each.action === "createGroup" && each.outcome === "failure",
      ],
    ];
    for (const [query, keep] of cases) {
      const answered = seqs(await read(`?${query}&limit=100`));
      expect([query, answered]).toEqual([query, expected(keep)]);
      if ([key, browser, agent].includes(query)) {
        expect([query, answered.length]).not.toEqual([query, 0]);
      }
    }
    expect(seqs(await read(`?${key}`))).toHaveLength(3);
    // A page of one filter goes on from where the last ended.
    const first = await read(`?${key}&limit=2`);
    const rest = await read(`?${key}&limit=2&before=${first.at(-1)?.seq}`);
    expect(seqs([...first, ...rest])).toEqual(seqs(await read(`?${key}`)));
  });

  it("refuses a credential id missing, or given where no credential has one", async () => {
    for (const query of [
      "credential_kind=api_key",
      "credential_kind=cli&credential_id=1",
      "credential_id=1",
      "action=create-group",
    ]) {
      const response = await harness.web("GET", `/audit/events?${query}`);
      expect([query, codeOf(response), (response.body as ErrorBody).error.field]).toEqual([
        query,
        "invalid_input",
        query.startsWith("action") ? "action" : "credential_id",
      ]);
    }
  });

  it("answers a failure still counting as open, with its count so far", async () => {
    await new TestBrowser(harness).signIn(new TestAuthenticator());
    const [counting] = await read("?outcome=failure");
    expect([counting?.open, counting?.event.count]).toEqual([true, 1]);
    harness.fixture.advance(60_000);
    const [final] = await read("?outcome=failure");
    expect([final?.seq, final?.open]).toEqual([counting?.seq, false]);
  });

  it("reads each filter's page through its index, in the log's order, sorting nothing", () => {
    const { db } = harness.fixture;
    // Each filter's index, or the primary key, which no index names.
    const cases: [Parameters<typeof auditEventsStatement>[0], string | undefined][] = [
      [{ credential_kind: "api_key", credential_id: "1", limit: 50 }, "audit_events_credentials"],
      [{ credential_kind: "cli", limit: 50 }, "audit_events_credentials"],
      [
        { credential_kind: "api_key", credential_id: "1", action: "createGroup", limit: 50 },
        "audit_events_credentials",
      ],
      [{ action: "createGroup", outcome: "failure", limit: 50 }, "audit_events_actions"],
      [{ outcome: "failure", before: 10, limit: 50 }, "audit_events_failures"],
      [{ outcome: "success", limit: 50 }, undefined],
      [{ before: 10, limit: 50 }, undefined],
    ];
    for (const [query, index] of cases) {
      const { sql, parameters } = auditEventsStatement(query, 0);
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(parameters) as { detail: string }[])
        .map((row) => row.detail)
        .join("; ");
      expect([query, plan]).toEqual([
        query,
        index === undefined ? expect.not.stringContaining("INDEX") : expect.stringContaining(index),
      ]);
      expect([query, plan]).toEqual([query, expect.not.stringContaining("TEMP B-TREE")]);
    }
  });
});

describe("who reads the audit log", () => {
  it("is the operator's browser, and a key holding audit:read, and reading records nothing", async () => {
    await seed();
    expect(codeOf(await harness.web("GET", "/audit/events"))).toBe("ok");
    expect(codeOf(await harness.web("GET", "/audit/sinks"))).toBe("ok");
    const { secret } = await harness.createKey(["audit:read"]);
    // A key's first use is recorded, whatever it calls; reading after it is not.
    await harness.operator(secret, "GET", "/audit/sinks");
    const before = lastSeq(harness.fixture.db);
    const events = await harness.operator(secret, "GET", "/audit/events");
    const sinks = await harness.operator(secret, "GET", "/audit/sinks");
    expect([codeOf(events), codeOf(sinks)]).toEqual(["ok", "ok"]);
    expect((events.body as AuditEventList).events[0]?.seq).toBe(before);
    expect(lastSeq(harness.fixture.db)).toBe(before);
  });

  it("refuses a key without audit:read as not_found, recording the refusal under the key", async () => {
    const { key, secret } = await harness.createKey(["threads:read"]);
    const before = lastSeq(harness.fixture.db);
    const refused = await harness.operator(secret, "GET", "/audit/events");
    expect(codeOf(refused)).toBe("not_found");
    const recorded = eventsAfter(harness.fixture.db, before).filter(
      (each) => each.outcome === "failure",
    );
    expect(recorded.map((each) => [each.action, each.credential_id])).toEqual([
      ["authorizeScope", String(key.id)],
    ]);
  });

  it("refuses an agent's signed request as not_found, recording nothing", async () => {
    const agent = await harness.approvedAgent("builder", "main");
    const before = lastSeq(harness.fixture.db);
    for (const path of ["/audit/events", "/audit/sinks"]) {
      expect(codeOf(await harness.signed(agent, "GET", path))).toBe("not_found");
    }
    expect(lastSeq(harness.fixture.db)).toBe(before);
  });
});

describe("reading the audit sinks", () => {
  const sinks = (configured: ("stdout" | "file" | "otlp")[]) =>
    listAuditSinks(harness.fixture.store, harness.fixture.operator, configured);

  it("answers none with no sink configured and no cursor kept", async () => {
    expect((await harness.web("GET", "/audit/sinks")).body as AuditSinkList).toEqual({ sinks: [] });
  });

  it("answers each sink configured and each cursor kept, with how far behind and why it fails", async () => {
    const { db, store } = harness.fixture;
    await seed();
    const head = lastSeq(db);
    openCursor(store, "file");
    advanceCursor(store, "file", head - 2);
    const deliveredAt = harness.fixture.now;
    harness.fixture.advance(1_000);
    noteSinkFailure(store, "file", { errorClass: "retryable", code: "ENOSPC" });
    const oldest = eventsAfter(db, head - 2)[0]?.time ?? 0;
    const at = (time: number) => new Date(time).toISOString();
    // The file sink keeps its cursor but is no longer configured; stdout is
    // configured, its cursor forgotten while the server ran.
    expect(sinks(["stdout"])).toEqual({
      sinks: [
        {
          kind: "file",
          configured: false,
          delivered_seq: head - 2,
          behind: 2,
          oldest_undelivered: at(oldest),
          delivered_at: at(deliveredAt),
          failing_since: at(harness.fixture.now),
          error_class: "retryable",
          error_code: "ENOSPC",
        },
        { kind: "stdout", configured: true },
      ],
    });
    advanceCursor(store, "file", head);
    expect(sinks(["file"]).sinks).toEqual([
      {
        kind: "file",
        configured: true,
        delivered_seq: head,
        behind: 0,
        delivered_at: at(harness.fixture.now),
      },
    ]);
  });
  it("answers a paused sink's refusal, by its class and status", async () => {
    const { db, store } = harness.fixture;
    await seed();
    openCursor(store, "otlp");
    noteSinkFailure(store, "otlp", { errorClass: "refused", status: 401 });
    expect(sinks(["otlp"]).sinks).toEqual([
      expect.objectContaining({
        kind: "otlp",
        behind: lastSeq(db),
        failing_since: new Date(harness.fixture.now).toISOString(),
        error_class: "refused",
        error_status: 401,
      }),
    ]);
  });

  it("leaves the OTLP sink and each failure's class and status out for a version before them", async () => {
    const { store } = harness.fixture;
    openCursor(store, "otlp");
    noteSinkFailure(store, "otlp", { errorClass: "retryable", status: 503 });
    openCursor(store, "file");
    noteSinkFailure(store, "file", { errorClass: "retryable", code: "ENOSPC" });
    const { secret } = await harness.createKey(["audit:read"]);
    const read = async (version: number) =>
      (
        await harness.operator(secret, "GET", "/audit/sinks", undefined, {
          [generalApiHeader]: String(version),
        })
      ).body as AuditSinkList;
    const current = await read(generalApi.version);
    expect(current.sinks.map((sink) => [sink.kind, sink.error_class, sink.error_status])).toEqual([
      ["file", "retryable", undefined],
      ["otlp", "retryable", 503],
    ]);
    const { error_class: _, ...file } = current.sinks[0] ?? {};
    expect(await read(11)).toEqual({ sinks: [file] });
  });
});
