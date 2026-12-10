import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Fixture } from "../store/test-fixture.ts";
import { advanceCursor, openCursor } from "./cursors.ts";
import { pruneAuditEvents } from "./retention.ts";
import { auditWarning, oldestEventTime, saveAuditSettings, warningDays } from "./settings.ts";
import { eventsAfter, lastSeq } from "./test-events.ts";

// Its subject is every event the server records, so it starts with no other session's threads
// (otherThreads).

let fixture: Fixture;
const day = 24 * 60 * 60_000;

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
});

afterEach(() => {
  fixture.close();
});

// insert records events at the times given, in one transaction, as the
// recorder would.
function insert(...times: number[]): void {
  fixture.db.transaction(() => {
    for (const time of times) {
      const seq = lastSeq(fixture.db) + 1;
      const uid = randomUUID();
      fixture.db
        .prepare(
          `INSERT INTO audit_events (seq, uid, time, class_uid, action, outcome, credential_kind,
             credential_id, event)
           VALUES (?, ?, ?, 6003, 'createGroup', 'success', 'cli', NULL, ?)`,
        )
        .run(seq, uid, time, JSON.stringify({ metadata: { uid, sequence: seq } }));
    }
  });
}

const kept = () => eventsAfter(fixture.db).map((event) => event.seq);

it("removes events past retention oldest first, and only once every sink has them", async () => {
  const now = fixture.now;
  insert(now - 10 * day, now - 9 * day, now - day);
  expect(openCursor(fixture.store, "file")).toBe(0);
  expect(await pruneAuditEvents(fixture.store, { retentionDays: 5 })).toBe(0);
  advanceCursor(fixture.store, "file", 1);
  expect(await pruneAuditEvents(fixture.store, { retentionDays: 5 })).toBe(1);
  advanceCursor(fixture.store, "file", 3);
  expect(await pruneAuditEvents(fixture.store, { retentionDays: 5 })).toBe(1);
  expect(kept()).toEqual([3]);
});

it("stops at the first event too new, whatever the times after it", async () => {
  const now = fixture.now;
  insert(now - 10 * day, now - day, now - 10 * day);
  expect(await pruneAuditEvents(fixture.store, { retentionDays: 5 })).toBe(1);
  expect(kept()).toEqual([2, 3]);
});

it("keeps every event for a retention of 0", async () => {
  insert(fixture.now - 100_000 * day);
  expect(await pruneAuditEvents(fixture.store, { retentionDays: 0 })).toBe(0);
  expect(kept()).toHaveLength(1);
});

it("removes a backlog larger than a batch", async () => {
  insert(...Array.from({ length: 2500 }, () => fixture.now - 10 * day));
  expect(await pruneAuditEvents(fixture.store, { retentionDays: 5 })).toBe(2500);
  expect(kept()).toEqual([]);
});

it("prunes under a window saved while it runs, at the next pass, with no restart", async () => {
  const now = fixture.now;
  insert(now - 10 * day, now - day);
  openCursor(fixture.store, "stdout");
  advanceCursor(fixture.store, "stdout", lastSeq(fixture.db));
  expect(await pruneAuditEvents(fixture.store, {})).toBe(0);
  saveAuditSettings(
    fixture.store,
    fixture.operator,
    { given: {}, configured: ["stdout"] },
    { retention_days: 5 },
  );
  expect(await pruneAuditEvents(fixture.store, {})).toBe(1);
  expect(kept()).toHaveLength(2);
});

describe("the warning and the prune", () => {
  const retention = 30;
  const due = (oldest: number) => oldest + retention * day;

  // at runs the warning and then a prune pass over the same log at time,
  // answering when the warning says the oldest event falls due, and how
  // many events the pass removed.
  async function at(time: number, retentionDays = retention) {
    fixture.now = time;
    const warning = auditWarning(fixture.db, retentionDays, oldestEventTime(fixture.db), time);
    const removed = await pruneAuditEvents(fixture.store, { retentionDays });
    return { deletesAt: warning?.deletesAt, removed };
  }

  it("stands from 5 days before the oldest event falls due, and the pass removes it once past", async () => {
    const oldest = fixture.now - 100 * day;
    insert(oldest, oldest + day);
    const deletesAt = due(oldest);
    expect(await at(deletesAt - warningDays * day - 1)).toEqual({
      deletesAt: undefined,
      removed: 0,
    });
    expect(await at(deletesAt - warningDays * day)).toEqual({ deletesAt, removed: 0 });
    expect(await at(deletesAt)).toEqual({ deletesAt, removed: 0 });
    expect(await at(deletesAt + 1)).toEqual({ deletesAt, removed: 1 });
    // The next event is then the oldest, already within its 5 days.
    expect(await at(deletesAt + 2)).toEqual({ deletesAt: due(oldest + day), removed: 0 });
  });

  it("stands whenever the log holds an event, for a retention of 5 days or less", async () => {
    insert(fixture.now);
    expect(await at(fixture.now, warningDays)).toEqual({
      deletesAt: fixture.now + warningDays * day,
      removed: 0,
    });
  });

  it("never stands for a retention of 0, which removes nothing", async () => {
    const oldest = fixture.now - 100_000 * day;
    insert(oldest);
    expect(await at(fixture.now, 0)).toEqual({ deletesAt: undefined, removed: 0 });
  });

  it("never stands while a cursor is kept, even for a sink no longer configured", async () => {
    const oldest = fixture.now - 100 * day;
    insert(oldest);
    openCursor(fixture.store, "file");
    expect(await at(due(oldest) + 1)).toEqual({ deletesAt: undefined, removed: 0 });
  });

  it("never stands over an empty log", async () => {
    expect(await at(fixture.now)).toEqual({ deletesAt: undefined, removed: 0 });
  });
});
