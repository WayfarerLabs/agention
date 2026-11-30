import { describe, expect, it } from "vitest";
import { notifiedSessionThread, sessionThreadOf } from "./session-thread.ts";

// A thread named by its session and its number within it, as pushes from a
// server, notifications from a service worker, and drafts from a page older
// than numbering threads across the system name it, which agention#218
// removes with this directory.

const longest = "a".repeat(63);
const thread = { agent: "api", session: "main", thread: 1 };

describe("sessionThreadOf", () => {
  it.each([
    ["the shortest names", { agent: "a", session: "0", thread: 1 }],
    ["the longest names and number", { agent: longest, session: longest, thread: 2 ** 53 - 1 }],
    ["names with hyphens and underscores", { agent: "a-b_c", session: "x_y-z", thread: 7 }],
  ])("reads %s", (_, value) => {
    expect(sessionThreadOf(value)).toEqual(value);
  });

  it("keeps only the thread of a value with other fields", () => {
    expect(
      sessionThreadOf({ ...thread, title: "Ship it?", why: "blocking", url: "https://x" }),
    ).toEqual(thread);
  });

  it.each([
    ["an empty name", { ...thread, agent: "" }],
    ["a 64-character name", { ...thread, session: "a".repeat(64) }],
    ["a capital letter", { ...thread, agent: "Api" }],
    ["a leading hyphen", { ...thread, session: "-main" }],
    ["a slash", { ...thread, agent: "api/threads" }],
    ["a path's dots", { ...thread, session: ".." }],
    ["a space", { ...thread, agent: "a pi" }],
    ["an encoded character", { ...thread, agent: "a%2Fb" }],
    ["a non-ASCII letter", { ...thread, agent: "café" }],
    // A Cyrillic a in place of the Latin one.
    ["a look-alike letter", { ...thread, session: `m${String.fromCodePoint(0x430)}in` }],
    ["a name that is not a string", { ...thread, agent: 1 }],
    ["thread 0", { ...thread, thread: 0 }],
    ["thread -1", { ...thread, thread: -1 }],
    ["thread 1.5", { ...thread, thread: 1.5 }],
    ["thread 2^53", { ...thread, thread: 2 ** 53 }],
    ["thread 1e21", { ...thread, thread: 1e21 }],
    ["thread NaN", { ...thread, thread: Number.NaN }],
    ["thread Infinity", { ...thread, thread: Number.POSITIVE_INFINITY }],
    ["a thread number as a string", { ...thread, thread: "1" }],
    ["no agent", { session: "main", thread: 1 }],
    ["no session", { agent: "api", thread: 1 }],
    ["no thread", { agent: "api", session: "main" }],
  ])("reads no thread from %s", (_, value) => {
    expect(sessionThreadOf(value)).toBeUndefined();
  });

  it.each([null, undefined, "api/main/1", 1, true, [], ["api", "main", 1]])(
    "reads no thread from %j",
    (value) => {
      expect(sessionThreadOf(value)).toBeUndefined();
    },
  );
});

describe("notifiedSessionThread", () => {
  it("shows a thread with its title alone, tagged and kept by its session and number, and opens it at its old address", () => {
    const notified = notifiedSessionThread({ ...thread, title: "Ship it?" });
    expect(notified?.data).toEqual(thread);
    expect(notified?.tag).toBe("api/main/1");
    expect(notified?.heading("Ship it?")).toBe("Ship it?");
    expect(notified?.href).toBe("/s/api/main/threads/1");
    expect(notified?.message).toEqual({ type: "open-thread", ...thread });
  });

  it("reads nothing from a value naming no thread", () => {
    expect(notifiedSessionThread({ ...thread, agent: "a/b" })).toBeUndefined();
  });
});
