import {
  type AuditSettings,
  auditKeepDays,
  auditRetentionDays,
  type ErrorBody,
} from "@wayfarerlabs/agention-api";
import { afterEach, describe, expect, it } from "vitest";
import { grantable } from "../http/general-operations.ts";
import { codeOf, Harness, type Response } from "../http/test-harness.ts";
import { recentSignInWindow } from "../policy.ts";
import type { SinkKind } from "./actions.ts";
import { forgetSink, openCursor } from "./cursors.ts";
import { auditSettingsInEffect, type GivenWindows } from "./settings.ts";
import { eventsAfter, lastSeq, parsed, problemsOf } from "./test-events.ts";

// The audit log's settings: the database's window from agention serve's
// option, else Settings, else the default, saved behind a recent sign-in,
// lengthening freely and shortening only while a configured sink has its
// cursor, and recorded when it changes; and the files' keep from the option,
// else the default, which Settings never saves.

let harness: Harness;

afterEach(() => {
  harness.close();
});

// start opens a server delivering to the sinks given, each with its cursor,
// as agention serve's start makes them, and given the windows' options.
function start(options: { sinks?: SinkKind[]; given?: GivenWindows; cursors?: boolean } = {}) {
  const sinks = options.sinks ?? [];
  harness = new Harness({ auditSinks: sinks, auditWindows: options.given ?? {} });
  if (options.cursors ?? true) {
    for (const kind of sinks) {
      openCursor(harness.fixture.store, kind);
    }
  }
}

async function read(): Promise<AuditSettings> {
  const response = await harness.web("GET", "/audit/settings");
  expect(codeOf(response)).toBe("ok");
  return response.body as AuditSettings;
}

const save = (body: unknown): Promise<Response> => harness.web("POST", "/audit/settings", body);

const saved = async (body: unknown): Promise<AuditSettings> => {
  const response = await save(body);
  expect(codeOf(response)).toBe("ok");
  return response.body as AuditSettings;
};

const fieldOf = (response: Response) => (response.body as ErrorBody).error.field;

const row = () => harness.fixture.db.prepare("SELECT id, retention_days FROM audit_settings").all();

const recorded = (before: number) =>
  eventsAfter(harness.fixture.db, before).filter((each) => each.action === "setAuditSettings");

describe("what is in effect", () => {
  it("is the option, else the value saved, else the default, and for the files the option or the default", () => {
    start();
    const { db } = harness.fixture;
    expect(auditSettingsInEffect(db, {})).toEqual({
      retention_days: { value: auditRetentionDays.default, source: "default" },
      keep_days: { value: auditKeepDays.default, source: "default" },
    });
    db.prepare("INSERT INTO audit_settings (id, retention_days) VALUES (1, 400)").run();
    expect(auditSettingsInEffect(db, {})).toEqual({
      retention_days: { value: 400, source: "settings" },
      keep_days: { value: auditKeepDays.default, source: "default" },
    });
    expect(auditSettingsInEffect(db, { retentionDays: 0, keepDays: 3 })).toEqual({
      retention_days: { value: 0, source: "option" },
      keep_days: { value: 3, source: "option" },
    });
  });

  it("is what the operations answer, with the oldest event's time", async () => {
    harness = new Harness({ auditWindows: { retentionDays: 30 }, otherThreads: 0 });
    expect((await read()).oldest_event_at).toBeNull();
    const first = harness.fixture.now;
    await harness.web("POST", "/groups", { name: "Infra" });
    harness.fixture.advance(60_000);
    await harness.web("POST", "/groups", { name: "Docs" });
    expect(await read()).toEqual({
      retention_days: { value: 30, source: "option" },
      keep_days: { value: 0, source: "default" },
      oldest_event_at: new Date(first).toISOString(),
      warning: null,
    });
  });

  it("answers the warning without recording it, which only the prune does", async () => {
    start({ given: { retentionDays: 1 } });
    await harness.web("POST", "/groups", { name: "Infra" });
    harness.fixture.advance(2 * 24 * 60 * 60_000);
    // Under a window of 1 day, the removal waits for the warning's 5 days,
    // counted from now while no pass has recorded it.
    expect((await read()).warning).toEqual({
      deletes_at: new Date(harness.fixture.now + 5 * 24 * 60 * 60_000).toISOString(),
    });
    expect(harness.fixture.db.prepare("SELECT * FROM audit_settings").all()).toEqual([]);
  });
});

describe("saving the settings", () => {
  it("saves the window, keeps it when left out, and records each change with its values", async () => {
    start({ sinks: ["stdout"] });
    const before = lastSeq(harness.fixture.db);
    expect((await saved({ retention_days: 400 })).retention_days).toEqual({
      value: 400,
      source: "settings",
    });
    expect((await saved({})).retention_days).toEqual({ value: 400, source: "settings" });
    expect((await saved({ retention_days: 30 })).retention_days).toEqual({
      value: 30,
      source: "settings",
    });
    const settings = await saved({ retention_days: null });
    expect(settings.retention_days).toEqual({
      value: auditRetentionDays.default,
      source: "default",
    });
    // Clearing it leaves the row, read as nothing saved.
    expect(row()).toEqual([{ id: 1, retention_days: null }]);
    const events = recorded(before);
    const recordedOf = (after: number | null, was: number | null) => [
      {
        type: "audit_settings",
        uid: "audit_settings",
        data: { retention_days: after, previous: { retention_days: was } },
      },
    ];
    expect(events.map((each) => parsed(each).resources)).toEqual([
      recordedOf(400, null),
      recordedOf(30, 400),
      recordedOf(null, 30),
    ]);
    for (const event of events) {
      expect(problemsOf(event.event)).toEqual([]);
    }
  });

  it("records nothing for a save that changes nothing", async () => {
    start();
    await saved({ retention_days: 400 });
    const before = lastSeq(harness.fixture.db);
    await saved({ retention_days: 400 });
    await saved({});
    expect(lastSeq(harness.fixture.db)).toBe(before);
  });

  it("saves nothing of the files' keep, ignoring it as any field it does not name", async () => {
    start({ sinks: ["file", "otlp", "stdout"] });
    const before = lastSeq(harness.fixture.db);
    for (const body of [{ keep_days: 30 }, { keep_days: 0 }, { retention: 30 }]) {
      expect((await saved(body)).keep_days).toEqual({ value: 0, source: "default" });
    }
    expect(row()).toEqual([]);
    expect(lastSeq(harness.fixture.db)).toBe(before);
  });

  it("refuses the window while agention serve's option sets it, changing nothing", async () => {
    start({ given: { retentionDays: 30 } });
    const before = lastSeq(harness.fixture.db);
    for (const value of [400, null]) {
      const refused = await save({ retention_days: value });
      expect([codeOf(refused), fieldOf(refused)]).toEqual(["invalid_input", "retention_days"]);
    }
    expect(row()).toEqual([]);
    expect(lastSeq(harness.fixture.db)).toBe(before);
  });

  it("refuses a value beyond the window's bounds", async () => {
    start();
    for (const body of [
      { retention_days: auditRetentionDays.max + 1 },
      { retention_days: -1 },
      { retention_days: 1.5 },
    ]) {
      expect([body, codeOf(await save(body))]).toEqual([body, "invalid_input"]);
    }
    expect(row()).toEqual([]);
  });
});

describe("shortening the window", () => {
  it("always lengthens it, 0 counting as the longest", async () => {
    start();
    await saved({ retention_days: 400 });
    expect((await saved({ retention_days: 0 })).retention_days.value).toBe(0);
  });

  it("shortens it while a configured sink has its cursor", async () => {
    start({ sinks: ["stdout"] });
    expect((await saved({ retention_days: 1 })).retention_days).toEqual({
      value: 1,
      source: "settings",
    });
  });

  it.each([
    ["no sink", {}],
    ["only a cursor kept for a sink no longer configured", { kept: "file" as const }],
    ["a configured sink whose cursor was forgotten", { sinks: ["stdout" as const], forget: true }],
  ])("refuses it shorter with %s, changing nothing", async (_, setUp) => {
    start({ sinks: "sinks" in setUp ? setUp.sinks : [] });
    const { store } = harness.fixture;
    if ("kept" in setUp) {
      openCursor(store, setUp.kept);
    }
    if ("forget" in setUp) {
      forgetSink(store, "stdout");
    }
    const before = lastSeq(harness.fixture.db);
    const refused = await save({ retention_days: auditRetentionDays.default - 1 });
    expect([codeOf(refused), fieldOf(refused)]).toEqual(["invalid_input", "retention_days"]);
    expect(row()).toEqual([]);
    expect(lastSeq(harness.fixture.db)).toBe(before);
  });

  it("counts clearing to a shorter default as shortening", async () => {
    start();
    await saved({ retention_days: 0 });
    const refused = await save({ retention_days: null });
    expect([codeOf(refused), fieldOf(refused)]).toEqual(["invalid_input", "retention_days"]);
    expect((await read()).retention_days).toEqual({ value: 0, source: "settings" });
  });
});

describe("who reads and saves the settings", () => {
  it("saves only with a recent sign-in", async () => {
    start();
    harness.fixture.advance(recentSignInWindow);
    expect(codeOf(await save({ retention_days: 400 }))).toBe("not_allowed");
    expect(row()).toEqual([]);
  });

  it("reads with a key holding audit:read, writing nothing, and never saves with a key", async () => {
    start();
    const { secret } = await harness.createKey([...grantable]);
    await harness.operator(secret, "GET", "/audit/sinks");
    const before = lastSeq(harness.fixture.db);
    expect(codeOf(await harness.operator(secret, "GET", "/audit/settings"))).toBe("ok");
    expect(lastSeq(harness.fixture.db)).toBe(before);
    expect(
      codeOf(await harness.operator(secret, "POST", "/audit/settings", { retention_days: 400 })),
    ).toBe("not_found");
    expect(row()).toEqual([]);
  });

  it("refuses an agent's signed requests as not_found, recording nothing", async () => {
    start();
    const agent = await harness.approvedAgent("builder", "main");
    const before = lastSeq(harness.fixture.db);
    expect(codeOf(await harness.signed(agent, "GET", "/audit/settings"))).toBe("not_found");
    expect(
      codeOf(await harness.signed(agent, "POST", "/audit/settings", { retention_days: 400 })),
    ).toBe("not_found");
    expect(lastSeq(harness.fixture.db)).toBe(before);
  });
});
