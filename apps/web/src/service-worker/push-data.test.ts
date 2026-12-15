import { pushClose, pushPayload } from "@wayfarerlabs/agention-api";
import { describe, expect, it } from "vitest";
import {
  atOrBefore,
  closingOf,
  isCanClose,
  isReason,
  type Notified,
  notifiedPairOf,
  payloadOf,
  shownAtOf,
  threadOf,
} from "./push-data.ts";

// The service worker's hand checks of what it reads, at their boundaries.

// What a notification keeps of the thread a value names, if it names one.
const keptOf = (value: unknown) => threadOf(value)?.data;

describe("threadOf", () => {
  it.each([
    ["thread 1", 1],
    ["the largest number", 2 ** 53 - 1],
  ])("reads a thread by its number: %s", (_, id) => {
    expect(keptOf({ thread_id: id })).toEqual({ thread_id: id });
  });

  it("shows and opens a thread by its number", () => {
    const thread = threadOf({ thread_id: 41 });
    expect(thread?.tag).toBe("#41");
    expect(thread?.heading("Ship it?")).toBe("#41 Ship it?");
    expect(thread?.href).toBe("/t/41");
    expect(thread?.message).toEqual({ type: "open-thread", thread_id: 41 });
  });

  it("reads a thread by its number alone from a value naming it both ways, as the server's pushes do", () => {
    const both = { agent: "api", session: "main", thread: 1, thread_id: 41, title: "Ship it?" };
    expect(keptOf(both)).toEqual({ thread_id: 41 });
  });

  it("keeps only the thread of a value with other fields", () => {
    expect(keptOf({ thread_id: 41, title: "Ship it?", url: "https://x" })).toEqual({
      thread_id: 41,
    });
  });

  it.each([
    ["thread 0", 0],
    ["thread -1", -1],
    ["thread 1.5", 1.5],
    ["thread 2^53", 2 ** 53],
    ["thread 1e21", 1e21],
    ["thread NaN", Number.NaN],
    ["a thread number as a string", "41"],
    ["null", null],
  ])("reads no thread from a number that is %s", (_, id) => {
    expect(threadOf({ thread_id: id })).toBeUndefined();
  });

  it.each([null, undefined, "api/main/1", 1, true, [], {}, ["api", "main", 1]])(
    "reads no thread from %j",
    (value) => {
      expect(threadOf(value)).toBeUndefined();
    },
  );
});

describe("isReason", () => {
  it.each(["blocking", "urgent", "open", "message"])("takes %s", (value) => {
    expect(isReason(value)).toBe(true);
  });

  it.each([
    "toString",
    "__proto__",
    "constructor",
    "hasOwnProperty",
    "valueOf",
    "",
    "Blocking",
    "blocking ",
    1,
    null,
    undefined,
    {},
  ])("refuses %j", (value) => {
    expect(isReason(value)).toBe(false);
  });
});

describe("payloadOf", () => {
  const data = (text: string) => ({ text: () => text });
  const json = (value: unknown) => data(JSON.stringify(value));
  // A payload as the server sends it.
  const payload = {
    thread_id: 41,
    seq: 7,
    wake: 2,
    title: "Ship it?",
    why: "blocking",
    // Old format (agention#218): the fields older service workers read.
    agent: "api",
    session: "main",
    thread: 1,
  };
  // What the worker shows of a payload, with what its notification keeps of
  // the thread.
  const shownOf = (pushed: typeof payload) => ({
    thread: { thread_id: pushed.thread_id },
    pair: { wake: pushed.wake, seq: pushed.seq },
    title: pushed.title,
    why: pushed.why,
  });
  const plain = (shown: Notified | undefined) =>
    shown === undefined ? undefined : { ...shown, thread: shown.thread.data };

  // Whatever the worker shows of a payload the server sends, the API's
  // schema of a payload takes too, as the same notification.
  const read = (pushed: { text: () => string }) => {
    const shown = plain(payloadOf(pushed));
    if (shown !== undefined) {
      expect(shownOf(pushPayload.parse(JSON.parse(pushed.text())))).toEqual(shown);
    }
    return shown;
  };

  it.each(["blocking", "urgent", "open", "message"])("reads a payload of why %s", (why) => {
    expect(read(json({ ...payload, why }))).toEqual(shownOf({ ...payload, why }));
  });

  it("reads an empty title, and keeps only the payload's fields", () => {
    expect(
      read(json({ ...payload, title: "", body: "text", url: "https://x", extra: {} })),
    ).toEqual(shownOf({ ...payload, title: "" }));
  });

  it("reads nothing from a push without data", () => {
    expect(payloadOf(null)).toBeUndefined();
  });

  it("reads a payload naming no message, as a server before closing sent, as one without", () => {
    const { seq: _, wake: __, ...older } = payload;
    expect(plain(payloadOf(json(older)))).toEqual({
      thread: { thread_id: 41 },
      title: "Ship it?",
      why: "blocking",
    });
    expect(plain(payloadOf(json({ ...payload, seq: 0 })))?.pair).toBeUndefined();
  });

  it("reads a payload naming no wake count, as a server before snooze sent, at wake 0", () => {
    const { wake: _, ...older } = payload;
    expect(plain(payloadOf(json(older)))?.pair).toEqual({ wake: 0, seq: 7 });
  });

  it("reads nothing from a close", () => {
    expect(payloadOf(json({ type: "close", thread_id: 41, seq: 7 }))).toBeUndefined();
  });

  it.each(["", "{", "not json", '{"thread_id":41,}'])("reads nothing from text %j", (text) => {
    expect(read(data(text))).toBeUndefined();
  });

  it.each([null, 1, "text", true, [], [payload]])("reads nothing from JSON %j", (value) => {
    expect(read(json(value))).toBeUndefined();
  });

  it.each([
    ["no title", { thread_id: 41, why: "blocking" }],
    ["a title that is not a string", { ...payload, title: 1 }],
    ["a null title", { ...payload, title: null }],
    ["no why", { thread_id: 41, title: "Ship it?" }],
    ["why toString", { ...payload, why: "toString" }],
    ["why __proto__", { ...payload, why: "__proto__" }],
    ["why constructor", { ...payload, why: "constructor" }],
    ["an unknown why", { ...payload, why: "later" }],
    ["no thread", { title: "Ship it?", why: "blocking" }],
    ["a wake count below 0", { ...payload, wake: -1 }],
    ["a wake count that is not whole", { ...payload, wake: 0.5 }],
    ["a wake count that is not a number", { ...payload, wake: "1" }],
  ])("reads nothing from a payload with %s", (_, value) => {
    expect(read(json(value))).toBeUndefined();
  });

  it("reads nothing from fields only under __proto__, which JSON makes an own field", () => {
    const text = `{"__proto__":${JSON.stringify(payload)}}`;
    expect(read(data(text))).toBeUndefined();
  });
});

describe("shownAtOf", () => {
  it("reads when the worker showed a notification", () => {
    expect(shownAtOf({ thread_id: 1, shown_at: 1_764_000_000_000 })).toBe(1_764_000_000_000);
  });

  it.each([
    ["a notification that keeps no time", { thread_id: 1 }],
    ["a time that is not a number", { shown_at: "1764000000000" }],
    ["a time that is not finite", { shown_at: Number.POSITIVE_INFINITY }],
    ["no data", null],
  ])("reads no time from %s", (_, value) => {
    expect(shownAtOf(value)).toBeUndefined();
  });
});

// Old format (agention#218): a thread named by its session and its number within it alone.
describe("a thread named by its session and its number within it alone", () => {
  const old = { agent: "api", session: "main", thread: 1 };

  it("is read from a notification an older worker showed", () => {
    expect(threadOf(old)?.href).toBe("/s/api/main/threads/1");
  });

  it("is read from a push", () => {
    const shown = payloadOf({
      text: () => JSON.stringify({ ...old, title: "Ship it?", why: "open" }),
    });
    expect(shown?.thread.data).toEqual(old);
    expect([shown?.title, shown?.why]).toEqual(["Ship it?", "open"]);
  });

  it.each([
    ["a bad thread", { ...old, thread_id: 0, thread: 0 }],
    ["a bad name", { ...old, thread_id: 0, agent: "a/b" }],
  ])("is not read beside a bad thread number with %s", (_, value) => {
    expect(threadOf(value)).toBeUndefined();
  });
});

describe("closingOf", () => {
  const json = (value: unknown) => ({ text: () => JSON.stringify(value) });

  it("reads a close as the server sends it, which the API's schema takes too", () => {
    const close = { type: "close", thread_id: 41, seq: 7, wake: 1 };
    expect(closingOf(json(close))).toEqual({ threadId: 41, pair: { wake: 1, seq: 7 } });
    expect(pushClose.parse(close)).toEqual(close);
  });

  it("reads a close naming no wake count, as a server before snooze sent, at wake 0", () => {
    expect(closingOf(json({ type: "close", thread_id: 41, seq: 7 }))).toEqual({
      threadId: 41,
      pair: { wake: 0, seq: 7 },
    });
  });

  it.each([
    ["no type", { thread_id: 41, seq: 7 }],
    ["another type", { type: "open", thread_id: 41, seq: 7 }],
    ["no thread", { type: "close", seq: 7 }],
    ["thread 0", { type: "close", thread_id: 0, seq: 7 }],
    ["no message", { type: "close", thread_id: 41 }],
    ["message 0", { type: "close", thread_id: 41, seq: 0 }],
    ["message 1.5", { type: "close", thread_id: 41, seq: 1.5 }],
    ["wake -1", { type: "close", thread_id: 41, seq: 7, wake: -1 }],
    ["a notification", { thread_id: 41, seq: 7, title: "Ship it?", why: "open" }],
  ])("reads nothing from a push with %s", (_, value) => {
    expect(closingOf(json(value))).toBeUndefined();
  });

  it("reads nothing from a push without data, or not JSON", () => {
    expect(closingOf(null)).toBeUndefined();
    expect(closingOf({ text: () => "{" })).toBeUndefined();
  });
});

describe("notifiedPairOf", () => {
  it("reads the pair a notification keeps, a wake count it lacks as 0", () => {
    expect(notifiedPairOf({ thread_id: 41, seq: 7, wake: 1, shown_at: 1 })).toEqual({
      wake: 1,
      seq: 7,
    });
    expect(notifiedPairOf({ thread_id: 41, seq: 7, shown_at: 1 })).toEqual({ wake: 0, seq: 7 });
  });

  it.each([
    { thread_id: 41 },
    { seq: "7" },
    { seq: 2 ** 53 },
    { seq: 7, wake: -1 },
    null,
    undefined,
  ])("reads none from %j", (value) => {
    expect(notifiedPairOf(value)).toBeUndefined();
  });
});

describe("atOrBefore", () => {
  it("orders by wake count, then by message", () => {
    expect(atOrBefore({ wake: 0, seq: 9 }, { wake: 1, seq: 1 })).toBe(true);
    expect(atOrBefore({ wake: 1, seq: 1 }, { wake: 0, seq: 9 })).toBe(false);
    expect(atOrBefore({ wake: 1, seq: 4 }, { wake: 1, seq: 4 })).toBe(true);
    expect(atOrBefore({ wake: 1, seq: 5 }, { wake: 1, seq: 4 })).toBe(false);
  });
});

describe("the page's question whether the worker closes notifications", () => {
  it("is told from its answer, and from anything else", () => {
    expect(isCanClose({ type: "can-close" })).toBe(true);
    expect(isCanClose({ type: "open-thread", thread_id: 1 })).toBe(false);
    expect(isCanClose("can-close")).toBe(false);
    expect(isCanClose(null)).toBe(false);
  });
});
