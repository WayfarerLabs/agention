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

// A file uploaded to the draft, saved, then removed by the operator: it
// waits to go from the server until a draft without it is held there. The
// page's listener is returned to let go of, as a page going does.
const upload = "upload0123456789012345";
async function savedThenRemoved(): Promise<{ dropped: string[][]; letGo: () => void }> {
  const dropped: string[][] = [];
  const letGo = holder.listen({ dropped: (uploads) => dropped.push([...uploads]) });
  const file = {
    kind: "uploaded" as const,
    upload,
    name: "shot.png",
    size: 12,
    type: "image/png",
    expires_at: "2026-12-03T00:00:00.000Z",
  };
  holder.change((current) => ({ ...current, files: [file] }));
  await waitFor(() => expect(api.drafts.get(key)?.draft?.files).toHaveLength(1), {
    timeout: 4000,
  });
  holder.removeWhenSaved(upload);
  holder.change((current) => ({ ...current, files: [] }));
  return { dropped, letGo };
}

describe("a holder gone", () => {
  it("drops a removed upload once a save on its way when the page went lands", async () => {
    const { dropped, letGo } = await savedThenRemoved();
    const answer = held();
    const saves = api.callsTo("POST", "/t/41/draft").length;
    api.on("POST", "/t/41/draft", async (call) => {
      await answer.promise;
      return { body: api.keepDraft(key, (call.body as { draft: ThreadDraft }).draft) };
    });
    await waitFor(() => expect(api.callsTo("POST", "/t/41/draft")).toHaveLength(saves + 1), {
      timeout: 4000,
    });
    letGo();
    holder.stop();
    await answer.release();
    await waitFor(() => expect(dropped.flat()).toEqual([upload]));
  });

  it("drops a removed upload once a send on its way when the page went ends the draft", async () => {
    const { dropped, letGo } = await savedThenRemoved();
    const revision = await holder.forSend("send-1");
    letGo();
    holder.stop();
    holder.sent({ revision: revision + 1, live: false });
    expect(dropped.flat()).toEqual([upload]);
  });

  it("drops a removed upload once the save it makes as the page goes lands", async () => {
    const { dropped, letGo } = await savedThenRemoved();
    letGo();
    holder.stop();
    await waitFor(() => expect(api.drafts.get(key)?.draft?.files).toEqual([]));
    await waitFor(() => expect(dropped.flat()).toEqual([upload]));
  });

  it("drops a removed upload the server holds no longer, found as the page goes", async () => {
    const { dropped, letGo } = await savedThenRemoved();
    // The save without it lands, but its answer is lost.
    const saves = api.callsTo("POST", "/t/41/draft").length;
    api.on("POST", "/t/41/draft", (call) => {
      api.keepDraft(key, (call.body as { draft: ThreadDraft }).draft);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await waitFor(() => expect(api.callsTo("POST", "/t/41/draft")).toHaveLength(saves + 1), {
      timeout: 4000,
    });
    letGo();
    holder.stop();
    await waitFor(() => expect(dropped.flat()).toEqual([upload]));
  });

  it("keeps a removed upload while the server may hold a newer draft naming it", async () => {
    const { dropped, letGo } = await savedThenRemoved();
    // The going save reads a draft without it, a save naming it lands since,
    // so the going save conflicts, and the read after that fails.
    let reads = 0;
    api.on("GET", "/t/41/draft", () => {
      reads += 1;
      return reads === 1
        ? { body: { ...api.standing(key), draft: reply() } }
        : Promise.reject(new TypeError("Failed to fetch"));
    });
    api.on("POST", "/t/41/draft", () =>
      failure("conflict", "stale revision", { field: "revision" }),
    );
    letGo();
    holder.stop();
    await waitFor(() => expect(reads).toBe(2));
    await settle();
    expect(dropped.flat()).toEqual([]);
  });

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

describe("discard and send conflict edge cases", () => {
  it("refuses discard while an unresolved conflict stands, keeping the conflict and local draft", async () => {
    api.keepDraft(key, reply({ text: "Remote" }));
    type("Local edit");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(holder.snapshot().status.kind).toBe("conflict"));
    const outcome = await holder.discard();
    expect(outcome).toBe("refused");
    expect(holder.snapshot().status.kind).toBe("conflict");
    expect(holder.snapshot().draft.text).toBe("Local edit");
    expect(api.callsTo("POST", "/t/41/draft/discard")).toEqual([]);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });

  it("drops discarded uploads when discard recovers from an own save-in-doubt", async () => {
    const uploaded = {
      kind: "uploaded" as const,
      upload: "upload0123456789012345",
      name: "shot.png",
      size: 12,
      type: "image/png",
      expires_at: "2026-12-03T00:00:00.000Z",
    };
    const dropped: string[][] = [];
    holder.listen({ dropped: (uploads) => dropped.push([...uploads]) });
    // Simulate a save that lands on the server while its answer is lost.
    let dropAnswer = true;
    api.on("POST", "/t/41/draft", (call) => {
      const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
      if (revision !== api.standing(key).revision) {
        return failure("conflict", "stale revision", { field: "revision" });
      }
      const standing = api.keepDraft(key, draft);
      if (dropAnswer) {
        dropAnswer = false;
        throw new TypeError("network lost");
      }
      return { body: standing };
    });
    holder.change((current) => ({ ...current, text: "With file", files: [uploaded] }));
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(holder.snapshot().status.kind).toBe("pending"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    // Discarding hits conflict on the old base, recognizes the own save, saves empty, and drops the upload.
    const outcome = await holder.discard();
    expect(outcome).toBe("conflict");
    await waitFor(() => expect(dropped.flat()).toContain(uploaded.upload));
  });

  it("leaves saving status when sent() follow-up fetch fails offline and retries on online", async () => {
    let failRead = true;
    api.on("GET", "/t/41/draft", () => {
      if (failRead) {
        throw new TypeError("offline");
      }
      const kept = api.drafts.get(key);
      return {
        body: {
          ...api.standing(key),
          ...(kept?.draft === undefined ? {} : { draft: kept.draft }),
        },
      };
    });
    const newer = api.keepDraft(key, reply({ text: "Newer remote" }));
    await holder.forSend("send-2");
    holder.keepUnsent(holder.snapshot().draft);
    holder.sent(newer);
    await waitFor(() => expect(holder.snapshot().status.kind).toBe("pending"));
    failRead = false;
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(holder.snapshot().draft.text).toBe("Newer remote"));
  });

  it("retries fetch on online when not dirty after sent() follow-up fetch fails offline", async () => {
    // Open a holder on a thread with no existing server draft (#live === false).
    const freshKey = "t.42";
    const fresh = new DraftHolder(
      threadKey(42),
      () => "csrf",
      () => reply(),
    );
    fresh.start();
    await settle();
    try {
      let failRead = true;
      api.on("GET", "/t/42/draft", () => {
        if (failRead) {
          throw new TypeError("offline");
        }
        const kept = api.drafts.get(freshKey);
        return {
          body: {
            ...api.standing(freshKey),
            ...(kept?.draft === undefined ? {} : { draft: kept.draft }),
          },
        };
      });
      fresh.change((current) => ({ ...current, text: "Unsaved local" }));
      const newer = api.keepDraft(freshKey, reply({ text: "Other device" }));
      await fresh.forSend("send-fresh");
      fresh.keepUnsent(fresh.snapshot().draft);
      fresh.sent(newer);
      await waitFor(() => expect(fresh.snapshot().status.kind).toBe("pending"));
      failRead = false;
      act(() => void window.dispatchEvent(new Event("online")));
      await waitFor(() => expect(fresh.snapshot().draft.text).toBe("Other device"));
      expect(api.callsTo("POST", "/t/42/draft")).toEqual([]);
    } finally {
      fresh.stop();
    }
  });

  it("writes no empty copy when a stopped holder's discard fails offline on a never-saved draft", async () => {
    const fresh = new DraftHolder(
      threadKey(43),
      () => "csrf",
      () => reply(),
    );
    fresh.start();
    await settle();
    try {
      const answer = held();
      api.on("POST", "/t/43/draft/discard", async () => {
        await answer.promise;
        throw new TypeError("offline");
      });
      fresh.change((current) => ({ ...current, text: "Unsaved" }));
      const discarding = fresh.discard();
      fresh.stop();
      await answer.release();
      expect(await discarding).toBe("failed");
      expect(copyNow(threadKey(43))).toBeUndefined();
    } finally {
      fresh.stop();
    }
  });

  it("hands off unspent sends to saveGone when a stopped holder finishes discarding", async () => {
    const answer = held();
    api.on("POST", "/t/41/draft/discard", async () => {
      await answer.promise;
      return { body: api.keepDraft(key, undefined) };
    });
    await holder.forSend("send-owed");
    holder.resumed();
    const discarding = holder.discard();
    holder.stop();
    await answer.release();
    expect(await discarding).toBe("discarded");
    await waitFor(() => expect(api.spentSends.has("send-owed")).toBe(true), { timeout: 3000 });
  });
});
