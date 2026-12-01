import type { ThreadDraft } from "@wayfarerlabs/agention-api";
import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeApi, failure, keepAs, settle } from "../test-support.tsx";
import { pageCopies, readCopy, threadKey } from "./device.ts";
import { fakeLocks } from "./fake-locks.ts";
import { DraftHolder } from "./holder.ts";
import { moveLegacy, retryCopies } from "./sync.ts";

// Two tabs of one draft on one device keep their words apart, each page in
// its own copy, and meet as two devices do (ruling 7): a page gone leaves its
// copy for the next page of the key, or the retry, to take up; a page open
// keeps its own.

let api: FakeApi;
const key = "t.41";
const thread = threadKey(41);
let pages: DraftHolder<ThreadDraft>[] = [];

const reply = (fields: Partial<ThreadDraft> = {}): ThreadDraft => ({
  text: "",
  detail: "",
  details_open: false,
  settles: false,
  basis: 1,
  files: [],
  pull_requests: [],
  branches: [],
  waiting: [],
  ...fields,
});

// open opens a page of the thread's draft, whose lock is the next one held.
const open = () => {
  const page = new DraftHolder(
    thread,
    () => "csrf",
    () => reply(),
  );
  pages.push(page);
  page.start();
  return page;
};

const type = (page: DraftHolder<ThreadDraft>, text: string) =>
  page.change((current) => ({ ...current, text }));
const words = (page: DraftHolder<ThreadDraft>) => page.snapshot().draft.text;
const copiesHeld = () => pageCopies(thread).map(({ copy }) => copy.draft.text);
const saves = () => api.callsTo("POST", "/t/41/draft");

// offline leaves every save unanswered; online saves as the server does.
const offline = () => api.on("POST", "/t/41/draft", failure("internal", "internal error"));
const online = () =>
  api.on("POST", "/t/41/draft", (call) => {
    const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
    return revision === api.standing(key).revision
      ? { body: api.keepDraft(key, draft) }
      : failure("conflict", "The draft changed.", { field: "revision" });
  });

// crash lets go of a page's lock as the browser does for a tab that crashed
// or reloaded, its stop never running; the page, which holds the lock asked
// for in that order, does nothing more.
const crash = (order: number) => fakeLocks().drop(fakeLocks().names[order] ?? "");

beforeEach(() => {
  api = new FakeApi();
  api.keepDraft(key, reply({ text: "Saved" }));
  pages = [];
});

afterEach(() => {
  for (const page of pages) {
    page.stop();
  }
  window.localStorage.clear();
});

describe("two tabs of one draft", () => {
  it("offer both tabs' words on reopening, after both typed offline and one crashed", async () => {
    offline();
    const a = open();
    const b = open();
    await settle();
    type(a, "Tab A's");
    await settle();
    type(b, "Tab B's");
    await waitFor(() => expect(copiesHeld()).toEqual(["Tab B's", "Tab A's"]));
    crash(0);
    b.stop();
    await settle();
    expect(copiesHeld()).toEqual(expect.arrayContaining(["Tab A's", "Tab B's"]));
    online();
    const reopened = open();
    // The page takes the latest words up, which save on the revision they
    // build on; the retry then hands it the other tab's, which meet them.
    await waitFor(() => expect(api.drafts.get(key)?.draft?.text).toBe("Tab B's"));
    await waitFor(() => expect(reopened.snapshot().status.kind).toBe("saved"));
    await retryCopies("csrf");
    await waitFor(() => expect(reopened.snapshot().status.kind).toBe("conflict"));
    expect(words(reopened)).toBe("Tab A's");
    expect(reopened.snapshot().status).toMatchObject({ theirs: { text: "Tab B's" } });
  });

  it("never take each other's words while both are open, meeting on the server instead", async () => {
    offline();
    const a = open();
    const b = open();
    await settle();
    type(a, "Tab A's");
    type(b, "Tab B's");
    await waitFor(() => expect(copiesHeld()).toHaveLength(2));
    await retryCopies("csrf");
    await retryCopies("csrf");
    await settle();
    expect([words(a), words(b)]).toEqual(["Tab A's", "Tab B's"]);
    expect(copiesHeld()).toEqual(expect.arrayContaining(["Tab A's", "Tab B's"]));
    // Back online, one save lands and the other tab is offered the choice,
    // once: the retry changes nothing after.
    online();
    window.dispatchEvent(new Event("online"));
    await waitFor(() =>
      expect([a, b].map((page) => page.snapshot().status.kind).sort()).toEqual([
        "conflict",
        "saved",
      ]),
    );
    const settled = saves().length;
    await retryCopies("csrf");
    await settle();
    expect([words(a), words(b)]).toEqual(["Tab A's", "Tab B's"]);
    expect([a, b].map((page) => page.snapshot().status.kind).sort()).toEqual(["conflict", "saved"]);
    expect(saves()).toHaveLength(settled);
  });

  it("leave a page's own words alone when another tab's are handed to it", async () => {
    offline();
    const page = open();
    await settle();
    type(page, "Mine");
    keepAs(thread, { base: 1, draft: reply({ text: "A tab gone's" }), at: 1 });
    await retryCopies("csrf");
    await settle();
    expect(words(page)).toBe("Mine");
    await waitFor(() =>
      expect(copiesHeld()).toEqual(expect.arrayContaining(["Mine", "A tab gone's"])),
    );
  });
});

describe("two pages opening at once", () => {
  it("take a gone page's copy only once between them", async () => {
    keepAs(thread, { base: 1, draft: reply({ text: "A tab gone's" }), at: 1 });
    const opened = [open(), open()];
    await waitFor(() => expect(saves()).toHaveLength(1));
    await settle();
    expect(opened.map(words).sort()).toEqual(["A tab gone's", "Saved"]);
    expect(saves()).toHaveLength(1);
  });
});

describe("another tab taking a copy of the draft", () => {
  // holdTaking holds the thread's take lock as a page in another tab does
  // while it takes a copy, until the release it returns runs.
  const holdTaking = () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    void navigator.locks.request("agention.draft-take.t.41", () => held);
    return release;
  };

  it("makes a page opening wait before it takes a gone page's copy", async () => {
    keepAs(thread, { base: 1, draft: reply({ text: "A tab gone's" }), at: 1 });
    const release = holdTaking();
    const page = open();
    await settle();
    expect([words(page), page.snapshot().status.kind]).toEqual(["", "loading"]);
    expect(copiesHeld()).toEqual(["A tab gone's"]);
    release();
    await waitFor(() => expect(words(page)).toBe("A tab gone's"));
  });

  // Browser drafts (remove 30 days after P1 ships): this test.
  it("makes the move of a browser's old draft wait", async () => {
    window.localStorage.setItem(
      "agention.draft.41",
      JSON.stringify({ text: "Old", detail: "", basis: 1, leftBehind: false, kept: Date.now() }),
    );
    const release = holdTaking();
    const moving = moveLegacy(41);
    await settle();
    expect(copiesHeld()).toEqual([]);
    release();
    expect(await moving).toBe(true);
    expect([copiesHeld(), await moveLegacy(41)]).toEqual([["Old"], false]);
  });
});

describe("a page in conflict with no change of its own", () => {
  it("keeps no copy, so nothing is offered back once it goes", async () => {
    const a = open();
    const b = open();
    await settle();
    type(a, "Saved, and more");
    await waitFor(() => expect(api.drafts.get(key)?.draft?.text).toBe("Saved, and more"));
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(b.snapshot().status.kind).toBe("conflict"));
    expect(copiesHeld()).toEqual([]);
    b.stop();
    await settle();
    await retryCopies("csrf");
    const c = open();
    await settle();
    expect([words(a), a.snapshot().status.kind]).toEqual(["Saved, and more", "saved"]);
    expect([words(c), c.snapshot().status.kind]).toEqual(["Saved, and more", "saved"]);
  });
});

describe("a page open", () => {
  it("takes no other tab's words while a send of its own may yet land", async () => {
    const page = open();
    await settle();
    await page.forSend(`web-${crypto.randomUUID()}`);
    // The send's answer is lost.
    page.resumed();
    keepAs(thread, { base: 1, draft: reply({ text: "A tab gone's" }), at: 1 });
    await retryCopies("csrf");
    await settle();
    expect(words(page)).toBe("Saved");
    // The page keeps its own copy, naming the send a save is yet to spend.
    expect(copiesHeld()).toEqual(["Saved", "A tab gone's"]);
  });
});

describe("a page restored from the back-forward cache", () => {
  it("holds its copy again, should the browser have let its lock go meanwhile", async () => {
    offline();
    const restored = open();
    await settle();
    type(restored, "Mine still");
    await waitFor(() => expect(copiesHeld()).toEqual(["Mine still"]));
    crash(0);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    const other = open();
    await settle();
    await retryCopies("csrf");
    await settle();
    expect([words(restored), words(other)]).toEqual(["Mine still", "Saved"]);
    expect(copiesHeld()).toEqual(["Mine still"]);
  });
});

describe("a page restored after another page took its copy", () => {
  it("drops its words, which the other page holds now, and loads the server's draft", async () => {
    offline();
    const restored = open();
    await settle();
    type(restored, "Mine, taken");
    await waitFor(() => expect(copiesHeld()).toEqual(["Mine, taken"]));
    crash(0);
    const taker = open();
    await waitFor(() => expect(words(taker)).toBe("Mine, taken"));
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await waitFor(() => expect(words(restored)).toBe("Saved"));
    expect(restored.snapshot().status.kind).toBe("saved");
    expect(copiesHeld()).toEqual(["Mine, taken"]);
  });
});

describe("a reload", () => {
  it("finds the words the page held, which it left in its copy", async () => {
    offline();
    const before = open();
    await settle();
    type(before, "Typed before the reload");
    window.dispatchEvent(new Event("pagehide"));
    crash(0);
    const after = open();
    await waitFor(() => expect(words(after)).toBe("Typed before the reload"));
    expect(copiesHeld()).toEqual(["Typed before the reload"]);
  });
});

describe("the retry", () => {
  it("removes the copies of pages gone that the server confirmed or a send took, leaving an open page's", async () => {
    api.keepDraft(key, reply({ text: "Confirmed" }));
    keepAs(thread, { base: 1, draft: reply({ text: "Confirmed" }), at: 1 });
    const kept = { base: 1, draft: reply({ text: "Confirmed" }), at: 2 };
    const openPage = keepAs(thread, kept, { open: true });
    await retryCopies("csrf");
    expect(pageCopies(thread).map(({ page }) => page)).toEqual([openPage]);
    api.keepDraft(key, undefined, "send-a");
    keepAs(thread, {
      base: 2,
      draft: reply({ text: "Sent" }),
      at: 3,
      sent: reply({ text: "Sent" }),
      sends: ["send-a"],
    });
    await retryCopies("csrf");
    expect(pageCopies(thread).map(({ page }) => page)).toEqual([openPage]);
    expect(readCopy(thread, openPage)?.draft.text).toBe("Confirmed");
    expect(saves()).toEqual([]);
  });
});
