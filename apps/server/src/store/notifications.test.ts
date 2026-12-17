import {
  bulkMarkInput,
  markInput,
  type PushSubscriptionInput,
  savedViewCreateInput,
  savedViewViewInput,
  threadsView,
  unreadInput,
} from "@wayfarerlabs/agention-api";
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { authenticateApiKey, createApiKey } from "../auth/api-keys.ts";
import { removePasskey } from "../auth/operator-passkeys.ts";
import { closeBrowserSession, openBrowserSession, signOut } from "../auth/browser-sessions.ts";
import { eventsAfter, lastSeq } from "../audit/test-events.ts";
import { ApiError } from "../errors.ts";
import { type Identity, identityForBrowserSession } from "../identity.ts";
import { createGroup, removeGroup, setSessionGroup } from "./groups-and-tags.ts";
import { archiveThread, bulkArchive, bulkRead, markRead, markUnread } from "./marks.ts";
import {
  checkNotification,
  clearNotified,
  closeOf,
  closeStillWanted,
  notifyView,
  readNotifications,
  refreshDevice,
  removeDevice,
  stopNotifying,
  turnOffDevice,
  turnOnDevice,
} from "./notifications.ts";
import { createSavedView, readView, removeSavedView, replaceSavedView } from "./saved-views.ts";
import type { AgentMessage, ClearedNotified } from "./store.ts";
import { type Agent, Fixture, hour, insertTestPasskey, testOrigin } from "./test-fixture.ts";
import { actOnThreads } from "./thread-actions.ts";

// Notifications in the store: which saved views notify, the devices that
// receive them, and the check after an agent's message, with the mark that
// keeps a thread to one notification while it needs the operator, and the
// closes its leaving hands on.

let fixture: Fixture;
let builder: Agent;
// The agents' messages the store handed its hook, as agention serve's check
// would hear them, and the notified marks committed writes cleared, as its
// sender would hear them; a test may hear the latter its own way.
let heard: AgentMessage[];
let cleared: ClearedNotified[];
let onCleared: (mark: ClearedNotified) => void;

beforeEach(() => {
  heard = [];
  cleared = [];
  onCleared = (mark) => cleared.push(mark);
  fixture = new Fixture({
    afterAgentMessage: (message) => heard.push(message),
    afterNotifiedCleared: (mark) => onCleared(mark),
  });
  builder = fixture.registerAgent("builder", "main");
  // The other session's threads every fixture starts with notify nothing here.
  heard.splice(0);
});

afterEach(() => {
  fixture.close();
});

function failure(fn: () => unknown): { code: string; field: string | undefined } {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) {
      return { code: error.code, field: error.field };
    }
    throw error;
  }
  throw new Error("expected the operation to fail");
}

const store = () => fixture.store;
const operator = () => fixture.operator;

// The starting view, which every new database holds.
const startingView = () =>
  (
    fixture.db.prepare("SELECT id FROM saved_views WHERE name = 'Blocking asks'").get() as {
      id: number;
    }
  ).id;

const save = (name: string, view: Record<string, unknown> = {}) =>
  createSavedView(store(), operator(), savedViewCreateInput.parse({ name, view })).id;

const notifying = () => readNotifications(store(), operator(), "key").notifying;

function subscription(
  endpoint = "https://fcm.googleapis.com/fcm/send/device-1",
): PushSubscriptionInput {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint,
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
    label: "Chrome on Android",
    can_close: false,
  };
}

// A browser signed in now, beside the fixture's, with its own session and,
// unless given one, the fixture's passkey, and the cookie it holds.
function newBrowser(passkeyId = fixture.passkeyId): { identity: Identity; cookie: string } {
  const opened = fixture.db.transaction(() =>
    openBrowserSession(fixture.db, 1, passkeyId, fixture.now),
  );
  const identity = identityForBrowserSession(fixture.db, opened.hash, testOrigin);
  if (identity === undefined) {
    throw new Error("no identity for the new browser");
  }
  return { identity, cookie: opened.token };
}

const devices = () =>
  fixture.db.prepare("SELECT id FROM push_subscriptions ORDER BY id").all() as { id: number }[];

// recorded answers the actions of the audit events a change records.
function recorded(change: () => unknown): string[] {
  const before = lastSeq(fixture.db);
  change();
  return eventsAfter(fixture.db, before).map((event) => event.action);
}

// The mark of the builder's thread, by its number within the session, null
// when it has not notified since the operator last read or archived it.
const mark = (number: number) =>
  (
    fixture.db
      .prepare("SELECT notified_seq FROM thread_marks WHERE actor_id = 1 AND thread_id = ?")
      .get(fixture.threadTarget(builder, number).id) as { notified_seq: number | null } | undefined
  )?.notified_seq ?? null;

// checked runs the check on each message heard since the last call, as
// agention serve does, answering the threads that notified by their numbers
// within their sessions.
function checked(): number[] {
  const numbers: number[] = [];
  for (const message of heard.splice(0)) {
    const notification = checkNotification(store(), message.threadId);
    if (notification !== undefined) {
      numbers.push(fixture.numberOf(notification.payload.thread_id));
    }
  }
  return numbers;
}

const blockingAsk = { asks: [{ question: "Ship it?", impact: "blocking" }] };

describe("a view's notifying", () => {
  it("starts with Blocking asks, which notifies, its list the impact filter alone", () => {
    const row = fixture.db
      .prepare("SELECT view, notifies FROM saved_views WHERE id = ?")
      .get(startingView()) as { view: string; notifies: number };
    expect(readView(row.view)).toEqual(threadsView.parse({ impact: "blocking" }));
    expect(notifying()).toEqual([startingView()]);
  });

  it("turns on and off, each again changing nothing", () => {
    const view = save("Releases", { tag: ["release"] });
    notifyView(store(), operator(), view);
    notifyView(store(), operator(), view);
    expect(notifying()).toEqual([startingView(), view]);
    stopNotifying(store(), operator(), view);
    stopNotifying(store(), operator(), view);
    expect(notifying()).toEqual([startingView()]);
  });

  it("refuses a view with a refused filter on, naming the view, and one not there", () => {
    for (const view of [
      { search: "deploy" },
      { overdue: true },
      { agent_read: "stranded" },
      { snoozed: "only" },
    ]) {
      const id = save(`View ${Object.keys(view)[0]}`, view);
      expect(failure(() => notifyView(store(), operator(), id))).toEqual({
        code: "invalid_input",
        field: "view",
      });
    }
    expect(failure(() => notifyView(store(), operator(), 999))).toEqual({
      code: "not_found",
      field: "view",
    });
    expect(failure(() => stopNotifying(store(), operator(), 999))).toEqual({
      code: "not_found",
      field: "id",
    });
    expect(notifying()).toEqual([startingView()]);
  });

  it("ends when its list is replaced with one a notifying view refuses, or it is removed", () => {
    const kept = save("Kept", { impact: "blocking" });
    notifyView(store(), operator(), kept);
    replaceSavedView(
      store(),
      operator(),
      kept,
      savedViewViewInput.parse({ view: { priority: "urgent", unread: true } }),
    );
    expect(notifying()).toContain(kept);
    replaceSavedView(
      store(),
      operator(),
      kept,
      savedViewViewInput.parse({ view: { search: "deploy" } }),
    );
    expect(notifying()).not.toContain(kept);
    removeSavedView(store(), operator(), startingView());
    expect(notifying()).toEqual([]);
  });
});

describe("the check", () => {
  beforeEach(() => {
    turnOnDevice(store(), operator(), subscription());
  });

  it("notifies a thread the starting view keeps, and not a sibling in the session", () => {
    fixture.createThread(builder, blockingAsk);
    fixture.createThread(builder, { asks: [{ question: "Later?" }] });
    expect(checked()).toEqual([1]);
    expect([mark(1), mark(2)]).toEqual([1, null]);
  });

  it("answers the thread's title and why it needs the operator, never a message's text", () => {
    const { thread_id: id } = fixture.createThread(builder, {
      title: "Release",
      text: "secret words",
      ...blockingAsk,
    });
    const [message] = heard.splice(0);
    expect(checkNotification(store(), (message as AgentMessage).threadId)?.payload).toEqual({
      thread_id: id,
      seq: 1,
      wake: 0,
      title: "Release",
      why: "blocking",
      // Old format (agention#218): the fields older service workers read.
      agent: "builder",
      session: "main",
      thread: 1,
    });
  });

  it("matches a view by a name filter, its order and grouping changing nothing", () => {
    removeSavedView(store(), operator(), startingView());
    const other = fixture.registerAgent("reviewer", "main");
    const view = save("Builder's", {
      agent: ["builder"],
      sort: "created",
      reverse: true,
      group: "agent",
    });
    notifyView(store(), operator(), view);
    fixture.createThread(builder);
    fixture.createThread(other);
    expect(checked()).toEqual([1]);
  });

  it("keeps a view's unread and including archived threads on, as the list runs them", () => {
    removeSavedView(store(), operator(), startingView());
    notifyView(store(), operator(), save("Unread", { unread: true, include_archived: true }));
    fixture.createThread(builder);
    expect(checked()).toEqual([1]);
  });

  it("matches a view naming a removed session once one by that name exists, and a removed group never", () => {
    removeSavedView(store(), operator(), startingView());
    notifyView(store(), operator(), save("Nightly", { session: ["builder/nightly"] }));
    const group = createGroup(store(), operator(), { name: "Work", color: "gray" }).id;
    setSessionGroup(store(), operator(), builder.target, { group });
    notifyView(store(), operator(), save("Work", { session_group: [group] }));
    removeGroup(store(), operator(), group);
    fixture.createThread(builder);
    expect(checked()).toEqual([]);
    const nightly = fixture.registerAgent("builder", "nightly");
    fixture.createThread(nightly);
    expect(checked()).toEqual([1]);
  });

  it("matches a replaced list from the next message", () => {
    const thread = fixture.createThread(builder);
    expect(checked()).toEqual([]);
    replaceSavedView(
      store(),
      operator(),
      startingView(),
      savedViewViewInput.parse({ view: { agent: ["builder"] } }),
    );
    fixture.write(builder.identity, { id: thread.thread_id }, { text: "Again" });
    expect(checked()).toEqual([1]);
  });

  it("stays quiet on an agent's settling message, whatever the views' filters", () => {
    removeSavedView(store(), operator(), startingView());
    notifyView(store(), operator(), save("Unsettled", { settled: "hide" }));
    notifyView(store(), operator(), save("Builder's", { agent: ["builder"] }));
    const thread = { id: fixture.createThread(builder).thread_id };
    expect(checked()).toEqual([1]);
    markRead(store(), operator(), thread, markInput.parse({ through: 1 }));
    fixture.write(builder.identity, thread, { text: "Merged, so done.", settles: true });
    expect(checked()).toEqual([]);
    fixture.write(builder.identity, thread, { text: "Reopened." });
    expect(checked()).toEqual([1]);
  });

  it("skips a notifying view that has a refused filter on", () => {
    fixture.db
      .prepare("UPDATE saved_views SET view = ? WHERE id = ?")
      .run(JSON.stringify(threadsView.parse({ search: "deploy" })), startingView());
    fixture.createThread(builder, { title: "deploy", ...blockingAsk });
    expect(checked()).toEqual([]);
  });

  it("sets no mark while no device is on", () => {
    removeDevice(store(), operator(), (devices()[0] as { id: number }).id);
    fixture.createThread(builder, blockingAsk);
    expect(checked()).toEqual([]);
    expect(mark(1)).toBeNull();
  });

  it("never hears the operator's own writes, nor a replay", () => {
    fixture.startThread(builder);
    expect(heard).toEqual([]);
    const input = { request_id: "r-again", title: "Twice", ...blockingAsk };
    fixture.createThread(builder, input);
    fixture.createThread(builder, input);
    expect(heard).toHaveLength(1);
  });
});

describe("the mark", () => {
  const target = (number: number) => fixture.threadTarget(builder, number);
  const write = () =>
    fixture.write(builder.identity, target(1), { text: "More", asks: [blockingAsk.asks[0]] });
  const read = (through: number) =>
    markRead(store(), operator(), target(1), markInput.parse({ through }));

  beforeEach(() => {
    turnOnDevice(store(), operator(), subscription());
    fixture.createThread(builder, blockingAsk);
  });

  it("lets a thread notify once until the operator reads through it, then again", () => {
    expect(checked()).toEqual([1]);
    write();
    expect(checked()).toEqual([]);
    read(1);
    expect(mark(1)).toBeNull();
    write();
    expect(checked()).toEqual([1]);
    expect(mark(1)).toBe(3);
    read(2);
    expect(mark(1)).toBe(3);
    read(3);
    expect(mark(1)).toBeNull();
  });

  it("clears on an archive through it, and stays clear when the thread is marked unread", () => {
    expect(checked()).toEqual([1]);
    fixture.write(builder.identity, target(1), { withdrawals: [{ ask: 1, reason: "Moot." }] });
    expect(checked()).toEqual([]);
    archiveThread(store(), operator(), target(1), markInput.parse({ through: 2 }));
    expect(mark(1)).toBeNull();
    markUnread(store(), operator(), target(1), unreadInput.parse({ from: 1 }));
    write();
    expect(checked()).toEqual([1]);
  });

  it("clears when the operator replies", () => {
    expect(checked()).toEqual([1]);
    fixture.write(operator(), target(1), { answers: [{ ask: 1, text: "Yes" }] });
    expect(mark(1)).toBeNull();
  });

  it("stays while the operator's reply reads short of the message that notified, and clears once one reads through it", () => {
    read(1);
    write();
    expect(checked()).toEqual([1]);
    expect(mark(1)).toBe(2);
    fixture.write(operator(), target(1), { answers: [{ ask: 1, text: "Yes" }], read_through: 1 });
    expect(mark(1)).toBe(2);
    fixture.write(operator(), target(1), { text: "And 2.", read_through: 2 });
    expect(mark(1)).toBeNull();
  });

  it("clears when the operator answers the ask that notified, however short of it their reply reads", () => {
    read(1);
    write();
    expect(checked()).toEqual([1]);
    expect(mark(1)).toBe(2);
    fixture.write(operator(), target(1), { answers: [{ ask: 2, text: "Yes" }], read_through: 1 });
    expect(mark(1)).toBeNull();
  });
});

// The notified marks heard since the last call, as each thread's number
// within its session and the message that notified.
const closed = () =>
  cleared.splice(0).map(({ threadId, seq }) => [fixture.numberOf(threadId), seq]);

describe("closing", () => {
  const target = (number: number) => fixture.threadTarget(builder, number);
  const through = (number: number) => ({ thread_id: target(number).id, through: 1 });

  describe("a read or archive", () => {
    beforeEach(() => {
      turnOnDevice(store(), operator(), subscription());
      removeSavedView(store(), operator(), startingView());
      notifyView(store(), operator(), save("Builder's", { agent: ["builder"] }));
      fixture.createThread(builder);
      expect(checked()).toEqual([1]);
    });

    const apiKey = () => {
      const { secret } = createApiKey(store(), operator(), {
        name: "script",
        scopes: ["threads:write"],
        expiry: { kind: "none" },
      });
      return authenticateApiKey(store(), `Bearer ${secret}`, testOrigin).identity;
    };

    it.each<[string, () => unknown]>([
      ["marking read", () => markRead(store(), operator(), target(1), markInput.parse(through(1)))],
      [
        "archiving",
        () => archiveThread(store(), operator(), target(1), markInput.parse(through(1))),
      ],
      [
        "marking many read",
        () => bulkRead(store(), operator(), bulkMarkInput.parse({ threads: [through(1)] })),
      ],
      [
        "archiving many",
        () => bulkArchive(store(), operator(), bulkMarkInput.parse({ threads: [through(1)] })),
      ],
      [
        "the read action",
        () => actOnThreads(store(), operator(), { action: "read", threads: [through(1)] }),
      ],
      [
        "the read and archive action",
        () =>
          actOnThreads(store(), operator(), { action: "read_and_archive", threads: [through(1)] }),
      ],
      [
        "the decline, read and archive action",
        () =>
          actOnThreads(store(), operator(), {
            action: "decline_read_and_archive",
            threads: [through(1)],
          }),
      ],
      ["the operator's message", () => fixture.write(operator(), target(1), { text: "Thanks." })],
      [
        "an API key's read",
        () => markRead(store(), apiKey(), target(1), markInput.parse(through(1))),
      ],
    ])("closes once on %s, after it commits", (_, change) => {
      // The hook runs once the write's transaction has committed, so it can
      // start one of its own, which reads the mark cleared.
      onCleared = (heard) => {
        expect(fixture.db.transaction(() => mark(1))).toBeNull();
        cleared.push(heard);
      };
      change();
      expect(closed()).toEqual([[1, 1]]);
      expect(mark(1)).toBeNull();
      markRead(store(), operator(), target(1), markInput.parse(through(1)));
      expect(closed()).toEqual([]);
    });

    it("hands nothing on from a write that rolls back", () => {
      fixture.createThread(builder);
      expect(checked()).toEqual([2]);
      expect(() =>
        bulkRead(
          store(),
          operator(),
          bulkMarkInput.parse({ threads: [through(1), { thread_id: target(2).id, through: 9 }] }),
        ),
      ).toThrow(ApiError);
      expect(closed()).toEqual([]);
      expect([mark(1), mark(2)]).toEqual([1, 1]);
    });

    it("closes a notification the sender clears because no device accepted it", () => {
      // Its close covers an older notification of the thread whose own close
      // this one cancelled.
      markRead(store(), operator(), target(1), markInput.parse(through(1)));
      expect(closed()).toEqual([[1, 1]]);
      fixture.write(builder.identity, target(1), { text: "Again." });
      const [message] = heard.splice(0);
      const notification = checkNotification(store(), (message as AgentMessage).threadId);
      clearNotified(store(), notification as NonNullable<typeof notification>);
      expect(mark(1)).toBeNull();
      expect(closed()).toEqual([[1, 2]]);
      clearNotified(store(), notification as NonNullable<typeof notification>);
      expect(closed()).toEqual([]);
    });
  });

  describe("an agent's message", () => {
    beforeEach(() => {
      turnOnDevice(store(), operator(), subscription());
      fixture.createThread(builder, blockingAsk);
      expect(checked()).toEqual([1]);
    });

    it("closes a notification it leaves kept by no notifying view, and the next match notifies again", () => {
      fixture.write(builder.identity, target(1), { withdrawals: [{ ask: 1, reason: "Moot." }] });
      expect(checked()).toEqual([]);
      expect(closed()).toEqual([[1, 1]]);
      expect(mark(1)).toBeNull();
      fixture.write(builder.identity, target(1), { text: "Still moot." });
      expect(checked()).toEqual([]);
      expect(closed()).toEqual([]);
      fixture.write(builder.identity, target(1), blockingAsk);
      expect(checked()).toEqual([1]);
      expect(mark(1)).toBe(4);
    });

    it("leaves a notification a notifying view still keeps", () => {
      fixture.write(builder.identity, target(1), { text: "Any news?" });
      expect(checked()).toEqual([]);
      expect(closed()).toEqual([]);
      expect(mark(1)).toBe(1);
    });

    it("closes a notification when it settles the thread, whatever the views' filters", () => {
      notifyView(store(), operator(), save("Builder's", { agent: ["builder"] }));
      fixture.write(builder.identity, target(1), {
        text: "Done elsewhere.",
        withdrawals: [{ ask: 1, reason: "Moot." }],
        settles: true,
      });
      expect(checked()).toEqual([]);
      expect(closed()).toEqual([[1, 1]]);
      expect(mark(1)).toBeNull();
    });

    it("closes nothing while no device is on, but clears a stale mark so a later device notifies again", () => {
      removeDevice(store(), operator(), (devices()[0] as { id: number }).id);
      fixture.write(builder.identity, target(1), { withdrawals: [{ ask: 1, reason: "Moot." }] });
      expect(checked()).toEqual([]);
      expect(closed()).toEqual([]);
      expect(mark(1)).toBeNull();

      turnOnDevice(store(), operator(), subscription());
      fixture.write(builder.identity, target(1), blockingAsk);
      expect(checked()).toEqual([1]);
      expect(mark(1)).toBe(3);
    });
  });
});

describe("devices", () => {
  it("turn on with a recent sign-in, an endpoint already held updated rather than added", () => {
    const first = subscription();
    let id = 0;
    expect(
      recorded(() => {
        const { device } = turnOnDevice(store(), operator(), first);
        expect(device).toMatchObject({ label: "Chrome on Android", current: true });
        expect(device.accepted_at).toBeUndefined();
        id = device.id;
      }),
    ).toEqual(["addPushDevice"]);
    expect(recorded(() => turnOnDevice(store(), operator(), first))).toEqual([]);
    expect(
      recorded(() => turnOnDevice(store(), operator(), { ...subscription(), label: "Chrome" })),
    ).toEqual(["refreshPushDevice"]);
    expect(devices()).toEqual([{ id }]);
    fixture.advance(11 * 60_000);
    expect(failure(() => turnOnDevice(store(), operator(), subscription()))).toEqual({
      code: "not_allowed",
      field: undefined,
    });
  });

  it("refuse an endpoint the server will not send to and keys that do not decode", () => {
    const good = subscription();
    const cases: [PushSubscriptionInput, string][] = [
      [{ ...good, endpoint: "https://evil.test/push" }, "endpoint"],
      [{ ...good, keys: { ...good.keys, p256dh: good.keys.p256dh.slice(4) } }, "keys.p256dh"],
      [
        { ...good, keys: { ...good.keys, p256dh: Buffer.alloc(65, 4).toString("base64url") } },
        "keys.p256dh",
      ],
      [{ ...good, keys: { ...good.keys, auth: good.keys.auth.slice(4) } }, "keys.auth"],
    ];
    for (const [input, field] of cases) {
      expect(failure(() => turnOnDevice(store(), operator(), input))).toEqual({
        code: "invalid_input",
        field,
      });
    }
    expect(devices()).toEqual([]);
  });

  it("number at most 10", () => {
    for (let index = 0; index < 10; index++) {
      turnOnDevice(
        store(),
        newBrowser().identity,
        subscription(`https://fcm.googleapis.com/fcm/send/${index}`),
      );
    }
    expect(failure(() => turnOnDevice(store(), operator(), subscription()))).toEqual({
      code: "invalid_input",
      field: undefined,
    });
  });

  it("are one per browser session, a new subscription taking the old one's place", () => {
    turnOnDevice(store(), operator(), subscription("https://fcm.googleapis.com/fcm/send/old"));
    const { device } = turnOnDevice(
      store(),
      operator(),
      subscription("https://fcm.googleapis.com/fcm/send/new"),
    );
    expect(devices()).toEqual([{ id: device.id }]);
  });

  it("refresh only an endpoint the server holds, moving it to a new sign-in's session", () => {
    const held = subscription();
    turnOnDevice(store(), operator(), held);
    fixture.advance(hour);
    const again = newBrowser();
    expect(
      failure(() =>
        refreshDevice(
          store(),
          again.identity,
          subscription("https://fcm.googleapis.com/fcm/send/other"),
        ),
      ),
    ).toEqual({ code: "not_found", field: "endpoint" });
    const { device } = refreshDevice(store(), again.identity, { ...held, label: "Chrome" });
    expect(device).toMatchObject({ label: "Chrome", current: true });
    expect(readNotifications(store(), operator(), "key").devices).toEqual([
      expect.objectContaining({ id: device.id, current: false }),
    ]);
  });

  it("refresh recording nothing when nothing changed", () => {
    const held = subscription();
    turnOnDevice(store(), operator(), held);
    expect(recorded(() => refreshDevice(store(), operator(), held))).toEqual([]);
    expect(
      recorded(() => refreshDevice(store(), operator(), { ...held, label: "Chrome" })),
    ).toEqual(["refreshPushDevice"]);
  });

  it("refresh whether their worker can close, recording a change once", () => {
    const held = subscription();
    const { id } = turnOnDevice(store(), operator(), held).device;
    const canClose = () =>
      fixture.db.prepare("SELECT can_close FROM push_subscriptions WHERE id = ?").get(id);
    const targets = () =>
      closeOf(store(), { operator: operator().actor, threadId: 1, seq: 1, wake: 0 })?.targets.map(
        (target) => target.id,
      );
    expect([canClose(), targets()]).toEqual([{ can_close: 0 }, undefined]);
    expect(
      recorded(() => refreshDevice(store(), operator(), { ...held, can_close: true })),
    ).toEqual(["refreshPushDevice"]);
    expect([canClose(), targets()]).toEqual([{ can_close: 1 }, [id]]);
    expect(
      recorded(() => refreshDevice(store(), operator(), { ...held, can_close: true })),
    ).toEqual([]);
  });

  it("are sent a close only while their worker can still close", () => {
    const held = { ...subscription(), can_close: true };
    turnOnDevice(store(), operator(), held);
    const close = closeOf(store(), { operator: operator().actor, threadId: 1, seq: 1, wake: 0 });
    const [target] = close?.targets ?? [];
    if (close === undefined || target === undefined) {
      throw new Error("no close");
    }
    expect(closeStillWanted(store(), close, target)).toBe(true);
    refreshDevice(store(), operator(), { ...held, can_close: false });
    expect(closeStillWanted(store(), close, target)).toBe(false);
  });

  it("are held by their endpoint's canonical form, whatever its spelling", () => {
    const held = subscription("https://FCM.googleapis.com:443/fcm/send/device-1");
    const { device } = turnOnDevice(store(), operator(), held);
    expect(fixture.db.prepare("SELECT endpoint FROM push_subscriptions").all()).toEqual([
      { endpoint: "https://fcm.googleapis.com/fcm/send/device-1" },
    ]);
    const respelled = { ...held, endpoint: "https://fcm.googleapis.com/fcm/send/device-1" };
    expect(refreshDevice(store(), operator(), respelled).device.id).toBe(device.id);
    turnOnDevice(store(), newBrowser().identity, respelled);
    expect(devices()).toEqual([{ id: device.id }]);
  });

  it("refresh into a session holding another, which goes", () => {
    turnOnDevice(store(), operator(), subscription("https://fcm.googleapis.com/fcm/send/old"));
    const other = newBrowser();
    const moved = subscription("https://fcm.googleapis.com/fcm/send/moved");
    const { device } = turnOnDevice(store(), other.identity, moved);
    refreshDevice(store(), operator(), moved);
    expect(devices()).toEqual([{ id: device.id }]);
  });

  it("are removed by id only with a recent sign-in, this one's included", () => {
    const own = turnOnDevice(store(), operator(), subscription()).device.id;
    const other = newBrowser();
    const theirs = turnOnDevice(
      store(),
      other.identity,
      subscription("https://fcm.googleapis.com/fcm/send/theirs"),
    ).device.id;
    fixture.advance(11 * 60_000);
    for (const id of [own, theirs]) {
      expect(failure(() => removeDevice(store(), operator(), id))).toEqual({
        code: "not_allowed",
        field: undefined,
      });
    }
    expect(devices()).toEqual([{ id: own }, { id: theirs }]);
    const recent = newBrowser().identity;
    removeDevice(store(), recent, own);
    expect(devices()).toEqual([{ id: theirs }]);
    expect(failure(() => removeDevice(store(), recent, own))).toEqual({
      code: "not_found",
      field: "id",
    });
  });

  it("are turned off by their own browser with no recent sign-in, and only by it", () => {
    turnOnDevice(store(), operator(), subscription());
    const other = newBrowser();
    const theirs = turnOnDevice(
      store(),
      other.identity,
      subscription("https://fcm.googleapis.com/fcm/send/theirs"),
    ).device.id;
    fixture.advance(11 * 60_000);
    expect(recorded(() => turnOffDevice(store(), operator()))).toEqual(["removePushDevice"]);
    expect(devices()).toEqual([{ id: theirs }]);
    expect(failure(() => turnOffDevice(store(), operator()))).toEqual({
      code: "not_found",
      field: undefined,
    });
    expect(failure(() => turnOffDevice(store(), builder.identity))).toEqual({
      code: "not_found",
      field: undefined,
    });
    expect(devices()).toEqual([{ id: theirs }]);
  });

  it("end when their browser signs out, not on a new sign-in or the sign-in's expiry", () => {
    const signingOut = newBrowser();
    turnOnDevice(
      store(),
      signingOut.identity,
      subscription("https://fcm.googleapis.com/fcm/send/out"),
    );
    const replaced = newBrowser();
    const kept = turnOnDevice(
      store(),
      replaced.identity,
      subscription("https://fcm.googleapis.com/fcm/send/kept"),
    ).device.id;
    signOut(store(), signingOut.identity, signingOut.cookie);
    expect(devices()).toEqual([{ id: kept }]);
    // A new sign-in on the same browser closes the old session, as does its
    // expiry, which the next session opened deletes.
    fixture.db.transaction(() => closeBrowserSession(fixture.db, replaced.cookie, fixture.now));
    fixture.advance(31 * 24 * hour);
    newBrowser();
    expect(devices()).toEqual([{ id: kept }]);
  });

  it("end with the passkey that signed their browser in", () => {
    const passkey = insertTestPasskey(fixture.db, 1, fixture.now);
    const phone = newBrowser(passkey);
    turnOnDevice(
      store(),
      phone.identity,
      subscription("https://fcm.googleapis.com/fcm/send/phone"),
    );
    const kept = turnOnDevice(store(), operator(), subscription()).device.id;
    removePasskey(store(), operator(), passkey);
    expect(devices()).toEqual([{ id: kept }]);
  });
});
