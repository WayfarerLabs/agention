import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGroup } from "../store/index.ts";
import { Fixture } from "../store/test-fixture.ts";
import {
  advanceCursor,
  cursorsOf,
  noteSinkFailure,
  openCursor,
  readBatch,
  type SkipEvent,
  skipEvent,
} from "./cursors.ts";
import { eventsAfter, lastSeq, parsed, problemsOf } from "./test-events.ts";

// agention audit skip-event's store function: it moves a paused sink past
// the one event its destination refused alone, recording that it did, and
// changes nothing in any other state.

let fixture: Fixture;

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
});

afterEach(() => {
  fixture.close();
});

let groups = 0;
const record = () => createGroup(fixture.store, fixture.operator, { name: `g${(groups += 1)}` });
const cursor = () => cursorsOf(fixture.store).find((each) => each.kind === "otlp")?.delivered;
const row = () =>
  fixture.db.one<{
    error_class: string | null;
    error_status: number | null;
    refused_seq: number | null;
  }>("SELECT error_class, error_status, refused_seq FROM audit_sinks WHERE name = 'otlp'");

// pauseOn has the sink's destination refuse a request, as the dispatcher
// notes it: of the single event at seq, or of several events.
const pauseOn = (seq: number | undefined, status = 413) =>
  noteSinkFailure(fixture.store, "otlp", { errorClass: "refused", status, refusedSeq: seq });

describe("skipping a refused event", () => {
  it("moves a sink paused on a single event past exactly that one, recording which", () => {
    record();
    record();
    record();
    openCursor(fixture.store, "otlp");
    advanceCursor(fixture.store, "otlp", 1);
    pauseOn(2);
    const before = lastSeq(fixture.db);
    const skipped = eventsAfter(fixture.db, 1)[0];

    expect(skipEvent(fixture.store, "otlp")).toEqual({
      outcome: "skipped",
      seq: 2,
      uid: skipped?.uid,
    });
    expect(cursor()).toBe(2);
    // The sink stays paused until the next start, which resumes it from the
    // event after.
    expect(row()).toEqual({ error_class: "refused", error_status: 413, refused_seq: 2 });
    expect(readBatch(fixture.store, 2).map((each) => each.seq)).toEqual([3, 4]);

    const [event, ...more] = eventsAfter(fixture.db, before);
    expect(more).toEqual([]);
    expect(event).toMatchObject({
      action: "skipEvent",
      credential_kind: "cli",
      outcome: "success",
    });
    expect(problemsOf(event?.event ?? "")).toEqual([]);
    const ocsf = parsed(event as never);
    expect(ocsf.resources).toEqual([
      { type: "audit_sink", uid: "audit_sink:otlp", name: "otlp", data: { delivered_seq: 2 } },
      { type: "audit_event", uid: `audit_event:${skipped?.uid}`, data: { sequence: 2 } },
    ]);
    expect(ocsf.actor).toMatchObject({ process: { cmd_line: "agention audit skip-event" } });
  });

  it("skips no more once it has, until a later refusal of a single event", () => {
    record();
    record();
    openCursor(fixture.store, "otlp");
    pauseOn(1);
    expect(skipEvent(fixture.store, "otlp")).toMatchObject({ outcome: "skipped", seq: 1 });
    const recorded = lastSeq(fixture.db);
    expect(skipEvent(fixture.store, "otlp")).toEqual({ outcome: "skipped_already", seq: 1 });
    expect([cursor(), lastSeq(fixture.db)]).toEqual([1, recorded]);
    // The next start's next refusal of one event can be skipped in turn.
    pauseOn(2);
    expect(skipEvent(fixture.store, "otlp")).toMatchObject({ outcome: "skipped", seq: 2 });
  });

  it.each<[string, () => unknown, SkipEvent]>([
    ["a sink with no cursor", () => undefined, { outcome: "not_paused" }],
    ["a sink delivering", () => openCursor(fixture.store, "otlp"), { outcome: "not_paused" }],
    [
      "a sink failing in a way it retries",
      () => {
        openCursor(fixture.store, "otlp");
        noteSinkFailure(fixture.store, "otlp", { errorClass: "retryable", status: 503 });
      },
      { outcome: "not_paused" },
    ],
    [
      "a sink paused by a refusal that named no single event",
      () => {
        openCursor(fixture.store, "otlp");
        pauseOn(undefined, 400);
      },
      { outcome: "no_single_event", status: 400 },
    ],
    [
      "a sink that delivered since a refusal of one event",
      () => {
        openCursor(fixture.store, "otlp");
        pauseOn(1);
        advanceCursor(fixture.store, "otlp", 1);
      },
      { outcome: "not_paused" },
    ],
  ])("changes nothing for %s", (_, arrange, outcome) => {
    record();
    record();
    arrange();
    const sinks = fixture.db.all("SELECT * FROM audit_sinks");
    const recorded = lastSeq(fixture.db);
    expect(skipEvent(fixture.store, "otlp")).toEqual(outcome);
    expect([fixture.db.all("SELECT * FROM audit_sinks"), lastSeq(fixture.db)]).toEqual([
      sinks,
      recorded,
    ]);
  });

  it("keeps a refused event only with the refusal that named it", () => {
    record();
    openCursor(fixture.store, "otlp");
    pauseOn(1);
    noteSinkFailure(fixture.store, "otlp", { errorClass: "retryable", code: "ECONNREFUSED" });
    expect(row()).toMatchObject({ error_class: "retryable", refused_seq: null });
    pauseOn(1);
    advanceCursor(fixture.store, "otlp", 1);
    expect(row()).toEqual({ error_class: null, error_status: null, refused_seq: null });
  });
});
