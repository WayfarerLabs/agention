import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Fixture } from "../store/test-fixture.ts";
import { advanceCursor, forgetSink, openCursor } from "./cursors.ts";
import { pruneAuditEvents } from "./retention.ts";
import {
  auditWarning,
  oldestEventTime,
  removableEvents,
  saveAuditSettings,
  warningDays,
} from "./settings.ts";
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

// delivered gives a sink a cursor past every event, so age alone decides what
// a pass removes.
function delivered(): void {
  openCursor(fixture.store, "stdout");
  advanceCursor(fixture.store, "stdout", lastSeq(fixture.db));
}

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
  delivered();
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
  delivered();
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

it("counts what a pass would remove by its own rule, a kept cursor's and a stepped-back clock's included", async () => {
  const now = fixture.now;
  insert(now - 10 * day, now - 9 * day, now - day, now - 10 * day);
  openCursor(fixture.store, "file");
  // Each count is what the pass then removes: none before the cursor moves,
  // only what it has passed, and never past the first event too new.
  for (const cursor of [0, 1, 4, 4]) {
    advanceCursor(fixture.store, "file", cursor);
    const count = removableEvents(fixture.db, 5, now);
    expect(await pruneAuditEvents(fixture.store, { retentionDays: 5 })).toBe(count);
  }
  expect(kept()).toEqual([3, 4]);
  expect(removableEvents(fixture.db, 0, now + 100_000 * day)).toBe(0);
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

describe("with no sink, removing nothing until the warning has stood 5 days", () => {
  const wait = warningDays * day;

  // pass runs a prune pass at time under the window given, or the one in
  // effect, answering how many events it removed.
  async function pass(time: number, given: { retentionDays?: number } = {}) {
    fixture.now = time;
    return pruneAuditEvents(fixture.store, given);
  }

  const deletesAt = (retentionDays: number) =>
    auditWarning(fixture.db, retentionDays, oldestEventTime(fixture.db), fixture.now)?.deletesAt;

  it("warns at once of history past the default, as on an upgrade, and removes it 5 days on", async () => {
    const start = fixture.now;
    insert(start - 300 * day, start - 100 * day, start - 10 * day);
    // The browser's read, before any pass has recorded the warning.
    expect(deletesAt(30)).toBe(start + wait);
    expect(await pass(start)).toBe(0);
    expect(deletesAt(30)).toBe(start + wait);
    expect(await pass(start + wait)).toBe(0);
    expect(await pass(start + wait + 1)).toBe(2);
    expect(kept()).toEqual([3]);
  });

  it("waits 5 days under a window shorter than 5 days", async () => {
    const start = fixture.now;
    insert(start);
    expect(await pass(start, { retentionDays: 1 })).toBe(0);
    expect(await pass(start + day + 1, { retentionDays: 1 })).toBe(0);
    expect(deletesAt(1)).toBe(start + wait);
    expect(await pass(start + wait + 1, { retentionDays: 1 })).toBe(1);
  });

  it("waits 5 days again under a shorter window", async () => {
    const start = fixture.now;
    insert(start - 100 * day, start - 20 * day);
    expect(await pass(start, { retentionDays: 30 })).toBe(0);
    expect(await pass(start + wait + 1, { retentionDays: 30 })).toBe(1);
    // The next event, 25 days old, is within its 5 days under 30, and long
    // past 10.
    const shortened = start + wait + 2;
    expect(await pass(shortened, { retentionDays: 10 })).toBe(0);
    expect(deletesAt(10)).toBe(shortened + wait);
    expect(await pass(shortened + wait, { retentionDays: 10 })).toBe(0);
    expect(await pass(shortened + wait + 1, { retentionDays: 10 })).toBe(1);
  });

  it("waits 5 days for the next event after a pass removes the last one due, though the server stops before another pass", async () => {
    const start = fixture.now;
    // The first falls due at 30 days, the second at 40.
    insert(start, start + 10 * day);
    expect(await pass(start + 25 * day)).toBe(0);
    expect(await pass(start + 30 * day + 1)).toBe(1);
    // The server stops, and starts again once the second's warning stands.
    const restart = start + 39 * day;
    expect(await pass(restart)).toBe(0);
    expect(deletesAt(30)).toBe(restart + wait);
    expect(await pass(start + 40 * day + 1)).toBe(0);
    expect(await pass(restart + wait + 1)).toBe(1);
  });

  it("waits 5 days again once a warning that stopped stands again, as when the last sink is forgotten", async () => {
    const start = fixture.now;
    insert(start - 100 * day);
    expect(await pass(start)).toBe(0);
    openCursor(fixture.store, "file");
    expect(await pass(start + day)).toBe(0);
    expect(deletesAt(30)).toBeUndefined();
    forgetSink(fixture.store, "file");
    const forgotten = start + wait + day;
    expect(await pass(forgotten)).toBe(0);
    expect(deletesAt(30)).toBe(forgotten + wait);
    expect(await pass(forgotten + wait + 1)).toBe(1);
  });

  it("waits 5 days again when a cursor opens and is forgotten with no pass between, as across a stop", async () => {
    const start = fixture.now;
    insert(start - 100 * day);
    expect(await pass(start)).toBe(0);
    openCursor(fixture.store, "file");
    forgetSink(fixture.store, "file");
    const forgotten = start + wait + day;
    expect(await pass(forgotten)).toBe(0);
    expect(deletesAt(30)).toBe(forgotten + wait);
  });
});
