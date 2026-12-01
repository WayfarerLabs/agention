import type { ThreadDraft } from "@wayfarerlabs/agention-api";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyNow, FakeApi, failure, settle } from "../test-support.tsx";
import { threadKey } from "./device.ts";
import { DraftHolder } from "./holder.ts";

// The rules a draft's holder keeps for whatever calls it, whatever order
// the answers come in: a holder gone writes only its own copy, and not once
// another page has taken it up; a send and
// a discard never overlap; and a send that landed takes only what it
// submitted from the draft.

let api: FakeApi;
let holder: DraftHolder<ThreadDraft>;
const key = "t.41";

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

// held gives a promise and the function that settles it.
const held = () => {
  let release: () => void = () => {};
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release: () => act(release) };
};

beforeEach(async () => {
  api = new FakeApi();
  api.keepDraft(key, reply({ text: "Saved" }));
  holder = new DraftHolder(
    threadKey(41),
    () => "csrf",
    () => reply(),
  );
  holder.start();
  await settle();
});

afterEach(() => {
  holder.stop();
  window.localStorage.clear();
});

const type = (text: string) => holder.change((current) => ({ ...current, text }));

describe("a holder gone", () => {
  it("keeps no copy, after an answer it awaited, once another page has taken its words up", async () => {
    const answer = held();
    api.on("POST", "/t/41/draft/discard", async () => {
      await answer.promise;
      return failure("internal", "internal error");
    });
    const discarding = holder.discard();
    type("Written meanwhile");
    holder.stop();
    expect(copyNow(threadKey(41))?.draft.text).toBe("Written meanwhile");
    // The page reopens, taking the words of the page gone up, and saves them.
    await settle();
    const next = new DraftHolder(
      threadKey(41),
      () => "csrf",
      () => reply(),
    );
    next.start();
    try {
      await waitFor(() =>
        expect(api.drafts.get(key)?.draft).toMatchObject({ text: "Written meanwhile" }),
      );
      await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
      await answer.release();
      await discarding;
      expect(copyNow(threadKey(41))).toBeUndefined();
    } finally {
      next.stop();
    }
  });
});

describe("a send whose fence finds the very words it sends", () => {
  it("states their revision, though the save that wrote them is no longer remembered", async () => {
    // Saves at the page's base: the first lands and its answer is lost; the
    // rest are refused, their answers lost too, as keepalive answers are.
    api.on("POST", "/t/41/draft", (call) => {
      const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
      if (revision !== api.standing(key).revision) {
        return failure("conflict", "the draft changed since this revision: read it again", {
          field: "revision",
        });
      }
      api.keepDraft(key, draft);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    for (const text of ["A", "B", "C", "D", "E"]) {
      type(text);
      window.dispatchEvent(new Event("pagehide"));
      await settle();
    }
    expect(api.drafts.get(key)?.draft?.text).toBe("A");
    type("A");
    const revision = await holder.forSend(`web-${crypto.randomUUID()}`);
    holder.resumed();
    expect([revision, api.standing(key)]).toEqual([2, { revision: 2, live: true }]);
  });
});

describe("a send and a discard", () => {
  it("refuses a discard while a send is on its way, changing nothing", async () => {
    await holder.forSend("send-1");
    expect(await holder.discard()).toBe("refused");
    expect(holder.snapshot().draft.text).toBe("Saved");
    expect(api.callsTo("POST", "/t/41/draft/discard")).toEqual([]);
    holder.resumed();
  });

  it("holds a send until a discard on its way lands, stating the revision it left", async () => {
    const answer = held();
    api.on("POST", "/t/41/draft/discard", async () => {
      await answer.promise;
      return { body: api.keepDraft(key, undefined) };
    });
    const discarding = holder.discard();
    type("Written meanwhile");
    let revision: number | undefined;
    const sending = holder.forSend("send-1").then((given) => (revision = given));
    await settle();
    expect(revision).toBeUndefined();
    await answer.release();
    await discarding;
    await sending;
    expect(revision).toBe(2);
    holder.resumed();
  });
});

describe("a send that did not land", () => {
  it("of words the server held, saves them again to spend it", async () => {
    await holder.forSend("send-1");
    holder.resumed();
    await waitFor(() => expect(api.spentSends.has("send-1")).toBe(true), { timeout: 4000 });
    expect(api.drafts.get(key)?.draft).toMatchObject({ text: "Saved" });
  });

  it("of words the server held, as the page goes, keeps a copy naming it, which saves", async () => {
    await holder.forSend("send-1");
    holder.resumed();
    holder.stop();
    expect(copyNow(threadKey(41))?.sends).toEqual(["send-1"]);
    await waitFor(() => expect(api.spentSends.has("send-1")).toBe(true));
    expect(api.drafts.get(key)?.draft).toMatchObject({ text: "Saved" });
  });

  it("of words the server held, saves them again to spend it once the page has gone", async () => {
    await holder.forSend("send-9");
    holder.stop();
    holder.resumed();
    await waitFor(() => expect(api.spentSends.has("send-9")).toBe(true), { timeout: 3000 });
    expect(api.drafts.get(key)?.draft).toMatchObject({ text: "Saved" });
  });

  it("refused as spent, needs no save to spend it", async () => {
    await holder.forSend("send-1");
    holder.resumed({ spent: true });
    holder.readAgain();
    await settle();
    holder.stop();
    await settle();
    expect(api.callsTo("POST", "/t/41/draft")).toEqual([]);
  });
});

describe("a send that landed", () => {
  it("takes only what it submitted, part by part, keeping what changed since", () => {
    holder.change((current) => ({ ...current, text: "Sent", detail: "Notes", settles: true }));
    const submitted = holder.snapshot().draft;
    holder.change((current) => ({ ...current, detail: "Notes, and more" }));
    holder.keepUnsent(submitted);
    expect(holder.snapshot().draft).toMatchObject({
      text: "",
      detail: "Notes, and more",
      settles: false,
    });
  });
});

describe("saves", () => {
  it("go one at a time, however many callers wait on the one on its way", async () => {
    const answer = held();
    let first = true;
    api.on("POST", "/t/41/draft", async (call) => {
      if (first) {
        first = false;
        await answer.promise;
      }
      const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
      return revision === api.standing(key).revision
        ? { body: api.keepDraft(key, draft) }
        : failure("conflict", "the draft changed since this revision: read it again", {
            field: "revision",
          });
    });
    const hide = () => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
    };
    type("First");
    hide();
    type("Second");
    hide();
    hide();
    await answer.release();
    await settle();
    const saves = api.callsTo("POST", "/t/41/draft");
    expect(saves.map((call) => call.status)).toEqual([200, 200]);
    expect(api.drafts.get(key)?.draft?.text).toBe("Second");
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });
});
