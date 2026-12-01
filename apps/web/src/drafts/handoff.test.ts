import type { ThreadDraft } from "@wayfarerlabs/agention-api";
import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PageFailure } from "../api.ts";
import { FakeApi, failure, keepAs, type Reply, settle } from "../test-support.tsx";
import { CopyPlace } from "./copy-place.ts";
import { keepCopy, newThreadKey, pageCopies, readCopy, signOutMark, threadKey } from "./device.ts";
import { fakeLocks } from "./fake-locks.ts";
import { DraftHolder } from "./holder.ts";
import { PageWent } from "./saves-in-doubt.ts";
import { retryCopies } from "./sync.ts";

// What a page owes the server outlives the page: a send of its words that
// may yet land stays to be spent, an end of a draft that may be live stays
// to be made, and a save that may have landed stays in doubt, through a
// reload and a copy taken over by the next page or saved by the retry. An
// answered write settles them, as does a draft ended by that send, and a
// read past the base the saves in doubt stated, which none of them can land
// after, settles those saves.

let api: FakeApi;
let pages: DraftHolder<ThreadDraft>[] = [];
const key = "t.41";
const thread = threadKey(41);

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

// connected answers saves and discards as the server does while on is true,
// and leaves them unanswered otherwise.
function connected(on: () => boolean) {
  const answer = (draft: ThreadDraft | undefined) => (call: { body: unknown }) => {
    if (!on()) {
      return Promise.reject(new TypeError("Failed to fetch"));
    }
    const sent = call.body as { revision: number; draft?: ThreadDraft; pending_sends?: string[] };
    if (sent.revision !== api.standing(key).revision) {
      return failure("conflict", "The draft changed.", { field: "revision" });
    }
    for (const id of sent.pending_sends ?? []) {
      api.spentSends.add(id);
    }
    const kept = draft ?? sent.draft;
    return { body: api.keepDraft(key, kept?.text === "" ? undefined : kept) } as Reply;
  };
  api.on("POST", "/t/41/draft", answer(undefined));
  api.on("POST", "/t/41/draft/discard", answer(reply()));
}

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

describe("a send that may yet land", () => {
  it("is spent though another tab saved the very words meanwhile", async () => {
    const page = open();
    await settle();
    await page.forSend("send-1");
    page.resumed();
    // Another tab saves the same words, which the page then reads.
    api.keepDraft(key, reply({ text: "Saved" }));
    page.readAgain();
    await waitFor(() => expect(api.spentSends.has("send-1")).toBe(true), { timeout: 3000 });
  });

  it("keeps a copy naming it, though the server holds the copy's words", () => {
    const place = new CopyPlace(thread);
    keepCopy(
      thread,
      place.page,
      { base: 1, draft: reply({ text: "Saved" }), at: Date.now(), sends: ["send-1"] },
      signOutMark(),
    );
    place.forget(reply({ text: "Saved" }));
    expect(readCopy(thread, place.page)?.sends).toEqual(["send-1"]);
  });
});

describe("a send a taken copy names", () => {
  it("is spent once the page takes the server's same words at a newer revision", async () => {
    api.keepDraft(key, reply({ text: "Saved" }));
    keepAs(thread, {
      base: 1,
      draft: reply({ text: "Saved" }),
      at: Date.now(),
      sends: ["send-1"],
      sent: reply({ text: "Saved" }),
    });
    open();
    await waitFor(() => expect(api.spentSends.has("send-1")).toBe(true));
  });
});

describe("a send that may yet land, the draft since emptied", () => {
  it("is spent though no draft is live", async () => {
    const page = open();
    await settle();
    await page.forSend("send-1");
    page.resumed();
    expect(await page.discard()).toBe("discarded");
    await waitFor(() => expect(api.spentSends.has("send-1")).toBe(true), { timeout: 3000 });
  });
});

describe("what a page no longer owes", () => {
  it("leaves no copy for a send refused as spent, the page holding only what the server does", async () => {
    const page = open();
    await settle();
    await page.forSend("send-1");
    expect(pageCopies(thread).map(({ copy }) => copy.sends)).toEqual([["send-1"]]);
    page.resumed({ spent: true });
    expect(pageCopies(thread)).toEqual([]);
  });

  it("leaves no copy for an empty end taken over that finds nothing live at its base", async () => {
    api.keepDraft(key, undefined);
    keepAs(thread, { base: 2, draft: reply(), at: Date.now() });
    const page = open();
    await waitFor(() => expect(page.snapshot().status.kind).toBe("saved"));
    expect(pageCopies(thread)).toEqual([]);
    expect(api.callsTo("POST", "/t/41/draft")).toEqual([]);
  });

  it("holds no saves in doubt once Keep mine moves its base, though its save goes unanswered", async () => {
    let on = true;
    connected(() => on);
    api.keepDraft(key, reply({ text: "Mine" }));
    keepAs(thread, {
      base: 1,
      draft: reply(),
      at: Date.now(),
      maybeSaved: ["B", "C", "D", "Later"].map((text) => reply({ text })),
    });
    const page = open();
    await waitFor(() => expect(page.snapshot().status.kind).toBe("conflict"));
    on = false;
    page.keepMine();
    await settle();
    // Another device saves what one of the page's saves in doubt held.
    on = true;
    api.keepDraft(key, reply({ text: "Later" }));
    page.readAgain();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(api.drafts.get(key)?.draft?.text).toBe("Later");
  });
});

describe("saves that may land unanswered", () => {
  it("are named in the copy, a keepalive save as the page goes included", async () => {
    connected(() => false);
    const page = open();
    await settle();
    page.change((current) => ({ ...current, text: "Going" }));
    window.dispatchEvent(new Event("pagehide"));
    expect(pageCopies(thread)[0]?.copy.maybeSaved?.map((draft) => draft.text)).toContain("Going");
  });

  it("are named in a gone copy whose save the retry sent unanswered", async () => {
    connected(() => false);
    keepAs(thread, { base: 1, draft: reply({ text: "Gone" }), at: Date.now() });
    await retryCopies("csrf");
    expect(pageCopies(thread)[0]?.copy.maybeSaved?.map((draft) => draft.text)).toEqual(["Gone"]);
  });
});

describe("a discard that may not have landed", () => {
  it("still ends the draft once the page opens again before the retry", async () => {
    let on = false;
    connected(() => on);
    const page = open();
    await settle();
    expect(await page.discard()).toBe("failed");
    page.stop();
    await settle();
    on = true;
    const next = open();
    await waitFor(() => expect(api.standing(key)).toEqual({ revision: 2, live: false }));
    expect(next.snapshot().draft.text).toBe("");
  });

  it("offers the choice when a newer draft may be a save the page let go of", async () => {
    // The page remembers as many saves in doubt as it keeps, so one of its
    // saves, as "Mine", may have fallen out; it emptied the draft and left.
    api.keepDraft(key, reply({ text: "Mine" }));
    keepAs(thread, {
      base: 1,
      draft: reply(),
      at: Date.now(),
      maybeSaved: ["B", "C", "D", "E"].map((text) => reply({ text })),
    });
    const page = open();
    await waitFor(() => expect(page.snapshot().status.kind).toBe("conflict"));
    expect(page.snapshot().draft.text).toBe("");
    // A read while the choice waits settles nothing: the page goes and opens
    // again, and the choice is offered again.
    page.readAgain();
    await settle();
    page.stop();
    await settle();
    const again = open();
    await waitFor(() => expect(again.snapshot().status.kind).toBe("conflict"));
    expect(again.snapshot().draft.text).toBe("");
  });

  it("offers the choice again on reopening, the page having gone with it open", async () => {
    api.keepDraft(key, reply({ text: "Mine" }));
    keepAs(thread, {
      base: 1,
      draft: reply(),
      at: Date.now(),
      maybeSaved: ["B", "C", "D", "E"].map((text) => reply({ text })),
    });
    const page = open();
    await waitFor(() => expect(page.snapshot().status.kind).toBe("conflict"));
    page.stop();
    await settle();
    const again = open();
    await waitFor(() => expect(again.snapshot().status.kind).toBe("conflict"));
  });

  it("settles its saves in doubt by Load it, so a newer draft is never taken for its own", async () => {
    api.keepDraft(key, reply({ text: "Mine" }));
    keepAs(thread, {
      base: 1,
      draft: reply(),
      at: Date.now(),
      maybeSaved: ["B", "C", "D", "Later"].map((text) => reply({ text })),
    });
    const page = open();
    await waitFor(() => expect(page.snapshot().status.kind).toBe("conflict"));
    page.load();
    // Another device saves what one of the page's saves in doubt held.
    api.keepDraft(key, reply({ text: "Later" }));
    page.readAgain();
    await settle();
    page.change((current) => ({ ...current, text: "Mine, edited" }));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(api.drafts.get(key)?.draft?.text).toBe("Later");
  });

  it("loads a newer draft none of the saves it remembers holds, while it lost none", async () => {
    api.keepDraft(key, reply({ text: "Elsewhere" }));
    keepAs(thread, {
      base: 1,
      draft: reply(),
      at: Date.now(),
      maybeSaved: [reply({ text: "Later" })],
    });
    const page = open();
    await waitFor(() => expect(page.snapshot().draft.text).toBe("Elsewhere"));
    expect(page.snapshot().status.kind).toBe("saved");
  });
});

describe("an end not yet made, after its save fell out of those remembered", () => {
  // M220-7's schedule: save A lands at revision 1 with its answer lost; four
  // saves B to E at the base before it are refused with their answers lost,
  // which leaves A out of the four the page remembers; the operator empties
  // the draft and leaves before that save goes; the save the page leaves
  // behind cannot tell A for its own; and the page opens again.
  it("offers the choice on reopening rather than bringing A back", async () => {
    api.keepDraft(key, undefined);
    api.on("POST", "/t/41/draft", (call) => {
      const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
      if (revision !== api.standing(key).revision) {
        return failure("conflict", "The draft changed.", { field: "revision" });
      }
      api.keepDraft(key, draft);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    const page = open();
    await settle();
    for (const text of ["A", "B", "C", "D", "E"]) {
      page.change((current) => ({ ...current, text }));
      window.dispatchEvent(new Event("pagehide"));
      await settle();
    }
    expect(api.drafts.get(key)?.draft?.text).toBe("A");
    page.change(() => reply());
    page.stop();
    await settle();
    await retryCopies("csrf");
    expect(pageCopies(thread).map(({ copy }) => copy.draft.text)).toEqual([""]);
    const next = open();
    await waitFor(() => expect(next.snapshot().status.kind).toBe("conflict"));
    expect(next.snapshot().draft.text).toBe("");
    expect(api.drafts.get(key)?.draft?.text).toBe("A");
    expect(pageCopies(thread)).toHaveLength(1);
  });
});

describe("a start on its way as its page goes", () => {
  // M220-9's schedule: a new thread's draft A, saved, is started as O; the
  // sheet goes before O lands, as browser Back takes the page elsewhere; the
  // sheet opens again while O is still on its way, shows A from the copy
  // before its first read answers, and starts A again as N at once.
  it("is spent before the reopened page's send states a revision, its first read held", async () => {
    const session = newThreadKey("builder", "main");
    const keyName = "s.builder/main";
    api.keepDraft(keyName, {
      title: "Plan",
      text: "A",
      detail: "",
      files: [],
      pull_requests: [],
      branches: [],
    });
    const sheetPage = () => {
      const page = new DraftHolder(
        session,
        () => "csrf",
        () => ({ title: "", text: "", detail: "", files: [], pull_requests: [], branches: [] }),
      );
      pages.push(page as unknown as DraftHolder<ThreadDraft>);
      page.start();
      return page;
    };
    const first = sheetPage();
    await settle();
    const stated = await first.forSend("start-O");
    first.stop();
    await settle();
    api.on("GET", "/s/builder/main/draft", () => new Promise<Reply>(() => {}));
    const second = sheetPage();
    await waitFor(() => expect(second.snapshot().draft.text).toBe("A"));
    expect(api.spentSends.has("start-O")).toBe(false);
    expect(await second.forSend("start-N")).toBeGreaterThan(stated);
    expect(api.spentSends.has("start-O")).toBe(true);
    second.resumed();
  });
});

describe("a send while another of the page's may yet land", () => {
  // A page took a copy naming send-1 of "Saved" at revision 1.
  const tookOwed = () => {
    keepAs(thread, {
      base: 1,
      draft: reply({ text: "Saved" }),
      at: Date.now(),
      sends: ["send-1"],
      sent: reply({ text: "Saved" }),
    });
    api.on("GET", "/t/41/draft", () => new Promise<Reply>(() => {}));
    const page = open();
    return page;
  };

  it("stops, keeping the copy naming it, when it cannot be spent for want of an answer", async () => {
    connected(() => false);
    const page = tookOwed();
    await waitFor(() => expect(page.snapshot().draft.text).toBe("Saved"));
    await expect(page.forSend("send-2")).rejects.toMatchObject({ code: "network" });
    expect(pageCopies(thread).map(({ copy }) => copy.sends)).toEqual([["send-1"]]);
    expect(api.spentSends.has("send-1")).toBe(false);
  });

  it("spends it at a newer revision holding the page's own words, then goes", async () => {
    api.keepDraft(key, reply({ text: "Saved" }));
    const page = tookOwed();
    await waitFor(() => expect(page.snapshot().draft.text).toBe("Saved"));
    api.on("GET", "/t/41/draft", () => ({
      body: { ...api.standing(key), draft: api.drafts.get(key)?.draft },
    }));
    expect(await page.forSend("send-2")).toBe(3);
    expect(api.spentSends.has("send-1")).toBe(true);
    // The copy names only the send on its way: the one owed was spent.
    expect(pageCopies(thread).map(({ copy }) => copy.sends)).toEqual([["send-2"]]);
    page.resumed();
  });

  it("stops, having met the latest, when its own words keep moving on as it spends", async () => {
    const page = tookOwed();
    await waitFor(() => expect(page.snapshot().draft.text).toBe("Saved"));
    // Another tab saves the very words again before each of the page's saves.
    api.on("POST", "/t/41/draft", () => {
      api.keepDraft(key, reply({ text: "Saved" }));
      return failure("conflict", "The draft changed.", { field: "revision" });
    });
    api.on("GET", "/t/41/draft", () => ({
      body: { ...api.standing(key), draft: api.drafts.get(key)?.draft },
    }));
    await expect(page.forSend("send-2")).rejects.toBeInstanceOf(PageFailure);
    expect(page.snapshot().status.kind).not.toBe("conflict");
    // The page met the latest read: its copy builds on it, still naming send-1.
    expect(pageCopies(thread).map(({ copy }) => [copy.base > 1, copy.sends])).toEqual([
      [true, ["send-1"]],
    ]);
  });

  it.each([
    ["", false],
    [", the page restored from the back-forward cache meanwhile", true],
  ])("issues nothing once another page took its copy while it settled%s", async (_, restored) => {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const page = tookOwed();
    await waitFor(() => expect(page.snapshot().draft.text).toBe("Saved"));
    api.on("POST", "/t/41/draft", async (call) => {
      const { draft, pending_sends } = call.body as {
        draft: ThreadDraft;
        pending_sends?: string[];
      };
      for (const id of pending_sends ?? []) {
        api.spentSends.add(id);
      }
      const standing = api.keepDraft(key, draft);
      await answered;
      return { body: standing };
    });
    const sending = page.forSend("send-2");
    await waitFor(() => expect(api.callsTo("POST", "/t/41/draft")).toHaveLength(1));
    // The browser lets go of the page's lock, as for a page kept in the
    // back-forward cache, and another page takes its copy over.
    const lock = fakeLocks().names.find((name) => name.startsWith("agention.draft-page."));
    fakeLocks().drop(lock ?? "");
    const other = open();
    await waitFor(() => expect(other.snapshot().draft.text).toBe("Saved"));
    if (restored) {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
      await settle();
    }
    answer();
    await expect(sending).rejects.toBeInstanceOf(PageWent);
  });

  it("goes as the same write when it is that send again, found to have landed", async () => {
    keepAs(thread, {
      base: 1,
      draft: reply({ text: "Saved" }),
      at: Date.now(),
      sends: ["send-0", "send-1"],
      sent: reply({ text: "Saved" }),
    });
    api.keepDraft(key, undefined, "send-1");
    let reads = 0;
    api.on("GET", "/t/41/draft", () =>
      ++reads === 1
        ? new Promise<Reply>(() => {})
        : { body: { ...api.standing(key), ended_by: "send-1" } },
    );
    const page = open();
    await waitFor(() => expect(page.snapshot().draft.text).toBe("Saved"));
    await expect(page.forSend("send-1")).resolves.toBeTypeOf("number");
    page.resumed();
  });

  it("stops and offers the choice when the draft changed elsewhere meanwhile", async () => {
    api.keepDraft(key, reply({ text: "From the phone" }));
    const page = tookOwed();
    await waitFor(() => expect(page.snapshot().draft.text).toBe("Saved"));
    api.on("GET", "/t/41/draft", () => ({
      body: { ...api.standing(key), draft: api.drafts.get(key)?.draft },
    }));
    await expect(page.forSend("send-2")).rejects.toBeInstanceOf(PageFailure);
    expect(page.snapshot().status.kind).toBe("conflict");
    expect(api.drafts.get(key)?.draft?.text).toBe("From the phone");
  });
});

describe("a save that may have landed, restored from a copy", () => {
  it("stays in doubt at the copy's own revision, so a send states a revision past it", async () => {
    keepAs(thread, {
      base: 1,
      draft: reply({ text: "Saved", details_open: true }),
      at: Date.now(),
      maybeSaved: [reply({ text: "Saved", details_open: true })],
    });
    const page = open();
    await settle();
    const revision = await page.forSend("send-1");
    page.resumed();
    expect(revision).toBeGreaterThan(1);
  });
});

describe("a gone page's copy the retry saves", () => {
  it("is not taken by a page opening meanwhile, which reads what the save left", async () => {
    keepAs(thread, { base: 1, draft: reply({ text: "Gone words" }), at: Date.now() });
    let release = () => {};
    const answered = new Promise<void>((resolve) => (release = resolve));
    api.on("POST", "/t/41/draft", async (call) => {
      await answered;
      return { body: api.keepDraft(key, (call.body as { draft: ThreadDraft }).draft) };
    });
    const retry = retryCopies("csrf");
    await waitFor(() => expect(api.callsTo("POST", "/t/41/draft")).toHaveLength(1));
    const page = open();
    await settle();
    expect(page.snapshot().draft.text).toBe("");
    release();
    await retry;
    await waitFor(() => expect(page.snapshot().draft.text).toBe("Gone words"));
    expect(pageCopies(thread)).toEqual([]);
    expect(await page.forSend("send-1")).toBe(2);
    page.resumed();
  });
});
