import {
  generalApiAddedIn,
  maxSnoozeDays,
  type PushSubscriptionInput,
  savedViewCreateInput,
  savedViewViewInput,
  sessionsQuery,
  snoozeInput,
  threadDraftSave,
  threadFilters,
  threadsQuery,
  threadsView,
} from "@wayfarerlabs/agention-api";
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eventsAfter, lastSeq } from "../audit/test-events.ts";
import { ApiError } from "../errors.ts";
import type { Identity } from "../identity.ts";
import { countAttention } from "./attention.ts";
import { saveThreadDraft } from "./drafts.ts";
import { archiveThread, markRead } from "./marks.ts";
import {
  checkNotification,
  clearNotified,
  closeStillWanted,
  closeOf,
  forgetDevice,
  type Notification,
  notifyView,
  stillWanted,
  stopNotifying,
  turnOnDevice,
} from "./notifications.ts";
import {
  createSavedView,
  listSavedViews,
  removeSavedView,
  replaceSavedView,
} from "./saved-views.ts";
import { getSession, listSessions } from "./sessions.ts";
import {
  snoozeThread,
  unsnoozeThread,
  wakeDueSnoozes,
  wakeInterval,
  wakeSnoozesRegularly,
} from "./snoozes.ts";
import type { AgentMessage, ClearedNotified } from "./store.ts";
import { type Agent, Fixture, hour } from "./test-fixture.ts";
import { actOnMatchingThreads } from "./thread-actions.ts";
import { countThreads } from "./thread-counts.ts";
import { asOf, findThreadNeighbors, listThreads } from "./thread-lists.ts";
import { marksOf } from "./thread-reads.ts";
import { pollEverySession } from "./wait.ts";

// The operator's snooze on a thread: what snoozing refuses and writes, what
// leaves the list and the sessions view's counts while it is in effect, each
// way it ends, the notifications it closes and the wake's, which a device
// orders by the thread's wake count before its message, what an agent sees of
// it, and what a request stating a version of the general API from before it
// meets.

let fixture: Fixture;
let builder: Agent;
// The agents' messages the store handed its hook, and the notified marks
// committed writes cleared, as agention serve's sender hears them.
let heard: AgentMessage[];
let cleared: ClearedNotified[];

beforeEach(() => {
  heard = [];
  cleared = [];
  fixture = new Fixture({
    afterAgentMessage: (message) => heard.push(message),
    afterNotifiedCleared: (mark) => cleared.push(mark),
  });
  builder = fixture.registerAgent("builder", "main");
  heard.splice(0);
});

afterEach(() => {
  vi.useRealTimers();
  fixture.close();
});

const store = () => fixture.store;
const operator = () => fixture.operator;
const target = (number: number) => fixture.threadTarget(builder, number);
const blockingAsk = { asks: [{ question: "Ship it?", impact: "blocking" }] };
const at = (milliseconds: number) => new Date(milliseconds).toISOString();

// snooze snoozes the builder's thread, by its number within the session, as
// the identity, through its latest message unless told otherwise, until an
// hour from now unless told otherwise.
function snooze(
  number: number,
  {
    until = fixture.now + hour,
    seen,
    as = operator(),
  }: Partial<{
    until: number;
    seen: number;
    as: Identity;
  }> = {},
) {
  return snoozeThread(
    store(),
    as,
    target(number),
    snoozeInput.parse({ seen_through: seen ?? fixture.lastSeq(target(number)), until: at(until) }),
  );
}

function failure(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the operation to fail");
}

// listed answers the builder's threads the operator's list holds, by their
// numbers within the session, in its order.
const listed = (query: Record<string, string | string[]> = {}, as = operator()) =>
  fixture.numbersIn(builder, listThreads(store(), as, threadsQuery.parse(query)).threads);

// summary reads the builder's thread as the operator sees it.
const summary = (number: number) => fixture.thread(operator(), target(number)).thread;

// The operator's participant entry, as the agent reads the thread.
const operatorAsAgentSees = (number: number) =>
  fixture
    .thread(builder.identity, target(number))
    .participants.find((each) => each.actor.kind === "person");

// The operator's marks on the builder's thread as the database holds them.
const stored = (number: number) =>
  fixture.db
    .prepare(
      `SELECT snooze_seq, snooze_until, notified_seq, wakes FROM thread_marks
       WHERE actor_id = ? AND thread_id = ?`,
    )
    .get(operator().actor, target(number).id) as
    | {
        snooze_seq: number | null;
        snooze_until: number | null;
        notified_seq: number | null;
        wakes: number;
      }
    | undefined;

function subscription(): PushSubscriptionInput {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
    label: "Chrome on Android",
    can_close: true,
  };
}

// checked runs the check on each agent's message heard since the last call,
// as agention serve does, answering what it decided.
const checked = (): Notification[] =>
  heard.splice(0).flatMap((message) => checkNotification(store(), message.threadId) ?? []);

// woken runs the wake pass, answering the notifications it handed on.
function woken(): Notification[] {
  const handed: Notification[] = [];
  wakeDueSnoozes(
    store(),
    (message) => expect.fail(message),
    (each) => handed.push(each),
  );
  return handed;
}

// The pairs, by wake count and message, of the notified marks cleared since
// the last call.
const closes = () => cleared.splice(0).map(({ wake, seq }) => [wake, seq]);

// The audit log's actions a change records.
function recorded(change: () => unknown): string[] {
  const before = lastSeq(fixture.db);
  change();
  return eventsAfter(fixture.db, before).map((event) => event.action);
}

describe("snoozing", () => {
  beforeEach(() => {
    fixture.createThread(builder, blockingAsk);
  });

  it("refuses a wake time now or past, or more than 365 days ahead", () => {
    const limit = fixture.now + maxSnoozeDays * 24 * hour;
    for (const until of [fixture.now - 1, fixture.now, limit + 1]) {
      const refused = failure(() => snooze(1, { until }));
      expect([refused.code, refused.field]).toEqual(["invalid_input", "until"]);
    }
    expect(stored(1)).toBeUndefined();
    snooze(1, { until: limit });
    expect(stored(1)?.snooze_until).toBe(limit);
  });

  it("refuses a watermark past the latest message, and one before it as stale with what was missed", () => {
    fixture.write(builder.identity, target(1), { text: "More." });
    const beyond = failure(() => snooze(1, { seen: 3 }));
    expect([beyond.code, beyond.field]).toEqual(["invalid_input", "seen_through"]);
    const stale = failure(() => snooze(1, { seen: 1 }));
    expect([stale.code, stale.missed?.map((message) => message.seq)]).toEqual(["stale", [2]]);
    expect(stored(1)).toBeUndefined();
    snooze(1, { seen: 2 });
    expect(stored(1)?.snooze_seq).toBe(2);
  });

  it("changes no read or archive mark, no message, and no ask", () => {
    fixture.write(builder.identity, target(1), { text: "More." });
    markRead(store(), operator(), target(1), { through: 1 });
    const before = fixture.thread(operator(), target(1));
    snooze(1);
    const after = fixture.thread(operator(), target(1));
    expect(marksOf(fixture.db, operator().actor, target(1).id)).toEqual(before.marks);
    expect(after.messages).toEqual(before.messages);
    expect(after.thread.open_asks).toEqual(before.thread.open_asks);
    expect(after.thread.read_through).toBe(1);
    expect(after.thread.unread).toBe(1);
  });

  it("again replaces the wake time and the watermark", () => {
    snooze(1, { until: fixture.now + hour });
    fixture.write(builder.identity, target(1), { text: "More." });
    snooze(1, { until: fixture.now + 2 * hour });
    expect(stored(1)).toMatchObject({ snooze_seq: 2, snooze_until: fixture.now + 2 * hour });
    expect(summary(1).snoozed_until).toBe(at(fixture.now + 2 * hour));
  });

  it("and unsnoozing are recorded in the audit log, unsnoozing no snooze too", () => {
    expect(recorded(() => snooze(1))).toEqual(["snoozeThread"]);
    for (let i = 0; i < 2; i++) {
      expect(recorded(() => unsnoozeThread(store(), operator(), target(1)))).toEqual([
        "unsnoozeThread",
      ]);
    }
  });
});

describe("while a thread is snoozed", () => {
  beforeEach(() => {
    fixture.createThread(builder, blockingAsk);
    fixture.advance(1);
    fixture.createThread(builder, { title: "Unasked" });
    fixture.advance(1);
    fixture.createThread(builder, blockingAsk);
  });

  it("leaves it out of the list, every count, the unread count, and the starting view", () => {
    const blocking = threadsView.parse({ impact: "blocking" });
    expect(listed()).toEqual([1, 3, 2]);
    expect(listed({ impact: "blocking" })).toEqual([1, 3]);
    snooze(1);
    expect(listed()).toEqual([3, 2]);
    expect(listed({ impact: "blocking" })).toEqual([3]);
    expect(listed({ unread: "true" })).toEqual([3, 2]);
    expect(listed({ include_archived: "true" })).toEqual([3, 2]);
    const counts = countThreads(store(), operator(), threadFilters.parse({}));
    expect(counts.reset).toBe(2);
    expect(counts.impact.blocking).toBe(1);
    expect(counts.snoozed).toEqual({ hide: 2, only: 1 });
    expect(countThreads(store(), operator(), blocking).snoozed).toEqual({ hide: 1, only: 1 });
    expect(countAttention(store(), operator()).unread_threads).toBe(2);
  });

  it("lists it under only, alone, in the list's order, archived ones included", () => {
    snooze(1);
    fixture.write(operator(), target(2), { text: "Noted." });
    archiveThread(store(), operator(), target(2), { through: 2 });
    snooze(2);
    snooze(3);
    expect(listed()).toEqual([]);
    expect(listed({ snoozed: "only" })).toEqual([1, 3, 2]);
    expect(listed({ snoozed: "only", sort: "created" })).toEqual([3, 2, 1]);
    expect(listed({ snoozed: "only", impact: "blocking" })).toEqual([1, 3]);
    expect(
      listThreads(store(), operator(), threadsQuery.parse({ snoozed: "only" })).threads.map(
        (thread) => thread.snoozed_until,
      ),
    ).toEqual([at(fixture.now + hour), at(fixture.now + hour), at(fixture.now + hour)]);
  });

  it("keeps the filter in a saved view, which lists it", () => {
    const view = createSavedView(
      store(),
      operator(),
      savedViewCreateInput.parse({ name: "Later", view: { snoozed: "only" } }),
    );
    expect(view.view.snoozed).toBe("only");
    snooze(1);
    const page = listThreads(store(), operator(), { ...threadsQuery.parse({}), ...view.view });
    expect(fixture.numbersIn(builder, page.threads)).toEqual([1]);
  });

  it("leaves it and its asks out of the sessions view's counts", () => {
    const counts = () => {
      const session = getSession(store(), operator(), builder.target);
      return [session.threads.total, session.threads.unread, session.open_asks];
    };
    expect(counts()).toEqual([3, 3, { count: 2, blocking_count: 2 }]);
    snooze(1);
    expect(counts()).toEqual([2, 2, { count: 1, blocking_count: 1 }]);
    const listedSession = listSessions(store(), operator(), sessionsQuery.parse({})).agents.find(
      (each) => each.agent === "builder",
    )?.sessions[0];
    expect(listedSession?.open_asks).toEqual({ count: 1, blocking_count: 1 });
  });

  it("keeps its asks open and answerable, and its summary says when it wakes", () => {
    snooze(1);
    expect(summary(1)).toMatchObject({
      status: "open",
      open_asks: { count: 1, blocking: true },
      snoozed_until: at(fixture.now + hour),
    });
    expect(summary(2).snoozed_until).toBeUndefined();
    fixture.write(operator(), target(1), { answers: [{ ask: 1, text: "Yes" }] });
    expect(summary(1).status).toBe("answered");
  });
});

describe("a snooze ends", () => {
  beforeEach(() => {
    fixture.createThread(builder, blockingAsk);
    snooze(1);
    expect(listed()).toEqual([]);
  });

  it.each<[string, () => unknown]>([
    ["with the agent's message", () => fixture.write(builder.identity, target(1), { text: "?" })],
    ["with the operator's message", () => fixture.write(operator(), target(1), { text: "Soon." })],
    [
      "with the operator's answer",
      () => fixture.write(operator(), target(1), { answers: [{ ask: 1, text: "Yes" }] }),
    ],
    [
      "with the operator's decline",
      () => fixture.write(operator(), target(1), { answers: [{ ask: 1, declined: true }] }),
    ],
    ["on unsnoozing", () => unsnoozeThread(store(), operator(), target(1))],
    [
      "at its wake time",
      () => {
        fixture.advance(hour);
        woken();
      },
    ],
  ])("%s", (_, end) => {
    end();
    expect(listed()).toEqual([1]);
    expect(summary(1).snoozed_until).toBeUndefined();
    expect(operatorAsAgentSees(1)?.snoozed_until).toBeUndefined();
  });

  it("within a minute of its wake time, the pass after it falling due ending it", () => {
    vi.useFakeTimers();
    const pass = wakeSnoozesRegularly(
      store(),
      (message) => expect.fail(message),
      () => {},
    );
    const elapse = (milliseconds: number) => {
      fixture.advance(milliseconds);
      vi.advanceTimersByTime(milliseconds);
    };
    elapse(hour - wakeInterval / 2);
    expect(stored(1)?.snooze_seq).toBe(1);
    elapse(wakeInterval);
    expect(stored(1)?.snooze_seq).toBeNull();
    expect(wakeInterval).toBeLessThan(60 * 1000);
    pass.stop();
  });

  it("not before its wake time, with nothing written", () => {
    fixture.advance(hour - 1);
    expect(woken()).toEqual([]);
    expect(listed()).toEqual([]);
    expect(stored(1)?.snooze_seq).toBe(1);
  });
});

describe("notifications", () => {
  beforeEach(() => {
    turnOnDevice(store(), operator(), subscription());
    fixture.createThread(builder, blockingAsk);
  });

  it("close as the thread is snoozed, the close naming the notification's pair", () => {
    expect(checked().map((each) => [each.wake, each.seq])).toEqual([[0, 1]]);
    snooze(1);
    expect(closes()).toEqual([[0, 1]]);
    expect(stored(1)?.notified_seq).toBeNull();
  });

  it("never come of a snoozed thread, even one a notifying view keeps", () => {
    // A view of the drafts, which keeps snoozed threads, notifies, and the
    // operator snoozes between the agent's message and its check.
    saveThreadDraft(
      store(),
      operator(),
      target(1),
      threadDraftSave.parse({
        revision: 0,
        draft: {
          text: "Later.",
          detail: "",
          details_open: false,
          settles: false,
          basis: 1,
          files: [],
        },
      }),
    );
    const view = createSavedView(
      store(),
      operator(),
      savedViewCreateInput.parse({ name: "Drafts", view: { draft: "only" } }),
    );
    notifyView(store(), operator(), view.id);
    snooze(1);
    expect(checked()).toEqual([]);
    expect(stored(1)?.notified_seq).toBeNull();
  });

  it("come once at the wake time, read or not, by the wake's pair and the thread's reason", () => {
    checked();
    markRead(store(), operator(), target(1), { through: 1 });
    snooze(1);
    cleared.splice(0);
    fixture.advance(hour);
    const [wake, ...rest] = woken();
    expect(rest).toEqual([]);
    expect(wake).toMatchObject({ seq: 1, wake: 1, payload: { seq: 1, wake: 1, why: "blocking" } });
    expect(stored(1)).toMatchObject({ snooze_seq: null, notified_seq: 1, wakes: 1 });
    expect(woken()).toEqual([]);
    // Reading closes the wake's notification by its own pair.
    markRead(store(), operator(), target(1), { through: 1 });
    expect(closes()).toEqual([[1, 1]]);
  });

  it("come of no wake that no notifying view keeps, nor one a message ended first", () => {
    fixture.createThread(builder, { title: "Unasked" });
    checked();
    snooze(1);
    snooze(2);
    fixture.write(builder.identity, target(1), { text: "Done?" });
    checked();
    fixture.advance(hour);
    expect(woken()).toEqual([]);
    expect([stored(1)?.snooze_seq, stored(2)?.snooze_seq]).toEqual([null, null]);
    // Only the snooze still in effect counts as a wake.
    expect([stored(1)?.wakes, stored(2)?.wakes]).toEqual([0, 1]);
  });

  it("leave the snooze's close wanted when its wake notifies nothing", () => {
    const [older] = checked();
    const device = older?.targets[0];
    if (device === undefined) {
      throw new Error("no device");
    }
    snooze(1);
    const [snoozeClose] = cleared.splice(0);
    const starting = fixture.db
      .prepare("SELECT id FROM saved_views WHERE name = 'Blocking asks'")
      .get() as { id: number };
    stopNotifying(store(), operator(), starting.id);
    fixture.advance(hour);
    expect(woken()).toEqual([]);
    expect(stored(1)).toMatchObject({ notified_seq: null, wakes: 1 });
    const close = closeOf(store(), snoozeClose as ClearedNotified);
    expect(close && closeStillWanted(store(), close, device)).toBe(true);
  });

  it("come of nothing, and mark nothing, once every device is gone", () => {
    const [older] = checked();
    const device = older?.targets[0];
    if (device === undefined) {
      throw new Error("no device");
    }
    markRead(store(), operator(), target(1), { through: 1 });
    snooze(1);
    fixture.advance(hour);
    expect(woken()).toHaveLength(1);
    forgetDevice(store(), device.id);
    fixture.write(builder.identity, target(1), {
      asks: [{ question: "And this?", impact: "blocking" }],
    });
    expect(checked()).toEqual([]);
    expect(stored(1)?.notified_seq).toBeNull();
  });

  it("come again of the agent's next message after a wake of a thread already read", () => {
    checked();
    markRead(store(), operator(), target(1), { through: 1 });
    snooze(1);
    fixture.advance(hour);
    expect(woken().map((each) => [each.wake, each.seq])).toEqual([[1, 1]]);
    cleared.splice(0);
    // Opening the thread reads nothing new, so no read clears the wake's
    // mark; the agent's next message closes it and notifies.
    fixture.write(builder.identity, target(1), {
      asks: [{ question: "And this?", impact: "blocking" }],
    });
    expect(checked().map((each) => [each.wake, each.seq])).toEqual([[1, 2]]);
    expect(closes()).toEqual([[1, 1]]);
    expect(stored(1)).toMatchObject({ notified_seq: 2, wakes: 1 });
  });

  it("come of no unsnoozing", () => {
    checked();
    snooze(1);
    unsnoozeThread(store(), operator(), target(1));
    expect(checked()).toEqual([]);
    expect(stored(1)?.notified_seq).toBeNull();
    fixture.advance(hour);
    expect(woken()).toEqual([]);
  });

  it("of a snooze due while the server was down come from the pass it starts with", () => {
    snooze(1);
    fixture.advance(2 * hour);
    const handed: Notification[] = [];
    const pass = wakeSnoozesRegularly(
      store(),
      () => {},
      (each) => handed.push(each),
    );
    pass.stop();
    expect(handed.map((each) => [each.wake, each.seq])).toEqual([[1, 1]]);
  });

  it("leave an older send still retrying unwanted once a wake renotifies, and its failure the wake's mark", () => {
    const [older] = checked();
    if (older === undefined) {
      throw new Error("no notification");
    }
    const [device] = older.targets;
    if (device === undefined) {
      throw new Error("no device");
    }
    snooze(1);
    const [snoozeClose] = cleared.splice(0);
    fixture.advance(hour);
    const [wake] = woken();
    expect([wake?.wake, wake?.seq]).toEqual([1, 1]);
    expect(stillWanted(store(), older, device)).toBe(false);
    expect(stillWanted(store(), wake as Notification, device)).toBe(true);
    // The snooze's close is overtaken by the wake's notification.
    const close = closeOf(store(), snoozeClose as ClearedNotified);
    expect(close && closeStillWanted(store(), close, device)).toBe(false);
    clearNotified(store(), older);
    expect(stored(1)).toMatchObject({ notified_seq: 1, wakes: 1 });
    expect(closes()).toEqual([]);
  });
});

describe("an agent", () => {
  beforeEach(() => {
    fixture.createThread(builder, blockingAsk);
  });

  it("sees when the operator's snooze ends while it is in effect, and not after", () => {
    expect(operatorAsAgentSees(1)?.snoozed_until).toBeUndefined();
    snooze(1);
    expect(operatorAsAgentSees(1)?.snoozed_until).toBe(at(fixture.now + hour));
    const agentSide = fixture
      .thread(builder.identity, target(1))
      .participants.find((each) => each.role === "requester");
    expect(agentSide?.snoozed_until).toBeUndefined();
    expect(fixture.thread(builder.identity, target(1)).thread.snoozed_until).toBeUndefined();
    fixture.write(builder.identity, target(1), { text: "Later, then." });
    expect(operatorAsAgentSees(1)?.snoozed_until).toBeUndefined();
  });
});

describe("a request stating a version from before snooze", () => {
  const older: () => Identity = () => ({
    ...operator(),
    origin: {
      ...operator().origin,
      service: "api",
      generalApiVersion: generalApiAddedIn.snooze - 1,
    },
  });
  const olderAgent: () => Identity = () => ({
    ...builder.identity,
    origin: {
      ...builder.identity.origin,
      service: "api",
      generalApiVersion: generalApiAddedIn.snooze - 1,
    },
  });

  beforeEach(() => {
    fixture.createThread(builder, blockingAsk);
    fixture.advance(1);
    fixture.createThread(builder, blockingAsk);
    snooze(1);
  });

  it("lists, counts, and finds neighbors as before snooze, with no wake time", () => {
    expect(listed({}, older())).toEqual([1, 2]);
    const threads = listThreads(store(), older(), threadsQuery.parse({})).threads;
    expect(threads.map((thread) => thread.snoozed_until)).toEqual([undefined, undefined]);
    expect(countThreads(store(), older(), threadFilters.parse({})).reset).toBe(2);
    expect(countAttention(store(), older()).unread_threads).toBe(2);
    const neighbors = findThreadNeighbors(store(), older(), target(2), threadsView.parse({}));
    expect(neighbors.above?.id).toBe(target(1).id);
    expect(fixture.thread(older(), target(1)).thread.snoozed_until).toBeUndefined();
    const waited = pollEverySession(store(), older(), 0, 10).result.threads;
    expect(waited.map((thread) => thread.snoozed_until)).toEqual([undefined, undefined]);
  });

  it("acts on every matching thread, snoozed ones included", () => {
    const acted = actOnMatchingThreads(store(), older(), {
      action: "read",
      filters: threadFilters.parse({}),
      as_of: asOf(fixture.db),
      expected: 2,
    });
    expect(acted.acted.map((each) => each.thread_id)).toContain(target(1).id);
  });

  it("counts the sessions view's threads and asks with snoozed ones", () => {
    const session = getSession(store(), older(), builder.target);
    expect([session.threads.total, session.open_asks]).toEqual([
      2,
      { count: 2, blocking_count: 2 },
    ]);
  });

  it("answers participants with no wake time, to the operator and an agent alike", () => {
    for (const identity of [older(), olderAgent()]) {
      expect(
        fixture.thread(identity, target(1)).participants.map((each) => each.snoozed_until),
      ).toEqual([undefined, undefined]);
    }
  });

  it("refuses the snoozed filter, and a view carrying it, but lists such a view as stored", () => {
    const refusals = [
      () => listThreads(store(), older(), threadsQuery.parse({ snoozed: "only" })),
      () => countThreads(store(), older(), threadFilters.parse({ snoozed: "only" })),
      () =>
        findThreadNeighbors(store(), older(), target(1), threadsView.parse({ snoozed: "only" })),
      () =>
        actOnMatchingThreads(store(), older(), {
          action: "read",
          filters: threadFilters.parse({ snoozed: "only" }),
          as_of: asOf(fixture.db),
          expected: 1,
        }),
      () =>
        createSavedView(
          store(),
          older(),
          savedViewCreateInput.parse({ name: "Later", view: { snoozed: "only" } }),
        ),
    ];
    expect(refusals.map((refused) => [failure(refused).code, failure(refused).field])).toEqual([
      ["invalid_input", "snoozed"],
      ["invalid_input", "snoozed"],
      ["invalid_input", "snoozed"],
      ["invalid_input", "filters.snoozed"],
      ["invalid_input", "view.snoozed"],
    ]);
    const { id } = createSavedView(
      store(),
      operator(),
      savedViewCreateInput.parse({ name: "Later", view: { snoozed: "only" } }),
    );
    const replaced = failure(() =>
      replaceSavedView(
        store(),
        older(),
        id,
        savedViewViewInput.parse({ view: { snoozed: "only" } }),
      ),
    );
    expect([replaced.code, replaced.field]).toEqual(["invalid_input", "view.snoozed"]);
    expect(
      listSavedViews(store(), older()).views.find((view) => view.id === id)?.view.snoozed,
    ).toBe("only");
    removeSavedView(store(), operator(), id);
  });
});
