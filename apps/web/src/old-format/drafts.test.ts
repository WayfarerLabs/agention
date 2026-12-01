import type { SessionThread } from "@wayfarerlabs/agention-api";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiFailure } from "../api.ts";
import { forgetDrafts } from "../drafts/device.ts";
import { draftKey, legacyCopy } from "../drafts/legacy.ts"; // Browser drafts (remove 30 days after P1 ships).
import {
  FakeApi,
  message,
  participants,
  renderAt,
  threadAnswer,
  threadSummary,
} from "../test-support.tsx";
import { see } from "../test-screen.ts";
import { draftMoveWait, maxDrafts, moveDrafts } from "./drafts.ts";

// Drafts kept under their old keys, by their thread's session and its number
// within it, which agention#218 removes with this directory.

describe("moveDrafts", () => {
  // A draft kept by its thread's session and its number within it, as pages
  // from before threads were numbered across the system keep them.
  const oldKey = (thread: number, session = "main") =>
    `agention.draft.${JSON.stringify(["builder", session, thread])}`;
  const record = (text: string, kept = Date.now()) =>
    JSON.stringify({ text, detail: "", basis: 1, leftBehind: false, kept });
  const keepOld = (thread: number, text: string, kept?: number) =>
    window.localStorage.setItem(oldKey(thread), record(text, kept));
  // Thread n of builder/main is thread 40 + n, as though other sessions'
  // threads came first.
  const found: SessionThread[] = [];
  const find = (thread: SessionThread) => {
    found.push(thread);
    return Promise.resolve(40 + thread.thread);
  };
  afterEach(() => {
    found.length = 0;
  });

  it("moves each draft to its thread's number, leaving drafts kept by number alone", async () => {
    keepOld(1, "First");
    keepOld(2, "Second");
    window.localStorage.setItem(draftKey(7), record("Seventh"));
    await moveDrafts(find);
    expect([41, 42, 7].map((id) => legacyCopy(id)?.draft.text)).toEqual([
      "First",
      "Second",
      "Seventh",
    ]);
    expect([oldKey(1), oldKey(2)].map((key) => window.localStorage.getItem(key))).toEqual([
      null,
      null,
    ]);
    expect(found).toHaveLength(2);
  });

  it("forgets a draft whose thread the operator has none of, and keeps one any other failure meets", async () => {
    keepOld(1, "Gone");
    keepOld(2, "Offline");
    keepOld(3, "Signed out");
    const failures: Record<number, ApiFailure> = {
      1: new ApiFailure("not_found", "not found"),
      2: new ApiFailure("network", "offline"),
      3: new ApiFailure("unauthenticated", "signed out"),
    };
    await moveDrafts((thread) => Promise.reject(failures[thread.thread] ?? new Error()));
    expect(window.localStorage.getItem(oldKey(1))).toBeNull();
    expect(window.localStorage.getItem(oldKey(2))).not.toBeNull();
    expect(window.localStorage.getItem(oldKey(3))).not.toBeNull();
    // The next start moves those it kept.
    await moveDrafts(find);
    expect([42, 43].map((id) => legacyCopy(id)?.draft.text)).toEqual(["Offline", "Signed out"]);
  });

  it("keeps the draft kept later where the thread has one by its number already", async () => {
    // A page left open across the upgrade edits the draft after a pass moved
    // it, under its old key.
    const now = Date.now();
    keepOld(1, "Typed before", now - 2000);
    await moveDrafts(find);
    keepOld(1, "Typed after on the old page", now - 1000);
    await moveDrafts(find);
    expect(legacyCopy(41)?.draft.text).toBe("Typed after on the old page");
    // One kept earlier than the thread's own goes, leaving the thread's.
    keepOld(1, "Older still", now - 3000);
    await moveDrafts(find);
    expect(legacyCopy(41)?.draft.text).toBe("Typed after on the old page");
    expect(window.localStorage.getItem(oldKey(1))).toBeNull();
  });

  it("moves at most as many drafts as the browser keeps in a pass", async () => {
    for (let thread = 1; thread <= maxDrafts + 1; thread++) {
      keepOld(thread, `Draft ${thread}`);
    }
    await moveDrafts(find);
    expect(found).toHaveLength(maxDrafts);
  });

  it("ignores keys that name no thread", async () => {
    window.localStorage.setItem('agention.draft.["builder","main"]', record("Short"));
    window.localStorage.setItem('agention.draft.["builder","main","3"]', record("A string"));
    window.localStorage.setItem("agention.draft.[", record("Broken"));
    window.localStorage.setItem('agention.draft.["Builder","main",3]', record("A capital"));
    window.localStorage.setItem('agention.draft.["builder","a/b",3]', record("A slash"));
    window.localStorage.setItem('agention.draft.["builder","main",0]', record("Thread 0"));
    await moveDrafts(find);
    expect(found).toEqual([]);
  });

  it("forgets a draft that counts as none without looking its thread up", async () => {
    keepOld(1, "Too old", Date.now() - 31 * 24 * 60 * 60 * 1000);
    window.localStorage.setItem(oldKey(2), "{");
    await moveDrafts(find);
    expect(found).toEqual([]);
    expect([oldKey(1), oldKey(2)].map((key) => window.localStorage.getItem(key))).toEqual([
      null,
      null,
    ]);
  });

  it("stops once the browser signs out, keeping nothing", async () => {
    keepOld(1, "First");
    keepOld(2, "Second");
    await moveDrafts((thread) => {
      forgetDrafts();
      return find(thread);
    });
    expect([41, 42].map((id) => legacyCopy(id))).toEqual([undefined, undefined]);
  });
});

describe("the web UI with drafts kept under their old keys", () => {
  let api: FakeApi;

  beforeEach(() => {
    api = new FakeApi();
  });

  afterEach(() => {
    cleanup();
    expect(api.unhandled).toEqual([]);
  });

  it("moves a draft kept by the thread's session and number to the thread's number as the page starts", async () => {
    const record = JSON.stringify({
      text: "Half a reply",
      detail: "",
      basis: 1,
      leftBehind: false,
      kept: Date.now(),
    });
    window.localStorage.setItem('agention.draft.["builder","main",3]', record);
    api.on("GET", "/s/builder/main/threads/3/id", { body: { id: 43 } });
    renderAt("/");
    await screen.findByRole("heading", { name: "Threads" });
    // From the thread's number, it goes to the server.
    await waitFor(() =>
      expect(api.drafts.get("t.43")?.draft).toMatchObject({ text: "Half a reply" }),
    );
    expect(window.localStorage.getItem('agention.draft.["builder","main",3]')).toBeNull();
    expect(window.localStorage.getItem(draftKey(43))).toBeNull();
  });

  it("opens a thread once it has waited long enough for drafts to move, reading nothing before it shows", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      window.localStorage.setItem(
        'agention.draft.["builder","main",3]',
        JSON.stringify({
          text: "Half a reply",
          detail: "",
          basis: 1,
          leftBehind: false,
          kept: Date.now(),
        }),
      );
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      const thread = threadSummary({ id: 44, unread: 1, last_seq: 1 });
      api
        .on("GET", "/s/builder/main/threads/3/id", async () => {
          await held;
          return { body: { id: 43 } };
        })
        .on("GET", "/t/44", { body: threadAnswer(thread, [message(1)]) })
        .on("POST", "/t/44/read", { body: { participants: participants(1, 1) } });
      renderAt("/t/44");
      await waitFor(() => expect(api.callsTo("GET", "/t/44").length).toBeGreaterThan(0));
      await waitFor(() =>
        expect(api.callsTo("GET", "/s/builder/main/threads/3/id")).toHaveLength(1),
      );
      expect(screen.queryByRole("region", { name: "Reply" })).toBeNull();
      // The unread message is not read while the page still shows it loading.
      expect(api.callsTo("POST", "/t/44/read")).toHaveLength(0);
      // A lookup that hangs holds the page no longer than the wait.
      act(() => vi.advanceTimersByTime(draftMoveWait));
      await screen.findByRole("region", { name: "Reply" });
      // Shown, it reads what the operator sees.
      see(1);
      await waitFor(() => expect(api.callsTo("POST", "/t/44/read")).toHaveLength(1));
      release();
      await waitFor(() =>
        expect(api.drafts.get("t.43")?.draft).toMatchObject({ text: "Half a reply" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens a thread with its draft once a draft kept by its session and number has moved", async () => {
    window.localStorage.setItem(
      'agention.draft.["builder","main",3]',
      JSON.stringify({
        text: "Half a reply",
        detail: "",
        basis: 1,
        leftBehind: false,
        kept: Date.now(),
      }),
    );
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const thread = threadSummary({ id: 43, unread: 0, last_seq: 1 });
    api
      .on("GET", "/s/builder/main/threads/3/id", async () => {
        await held;
        return { body: { id: 43 } };
      })
      .on("GET", "/t/43", { body: threadAnswer(thread, [message(1)]) })
      .on("POST", "/t/43/read", { body: { participants: participants(1, 1) } });
    renderAt("/t/43");
    await waitFor(() => expect(api.callsTo("GET", "/t/43").length).toBeGreaterThan(0));
    await waitFor(() => expect(api.callsTo("GET", "/s/builder/main/threads/3/id")).toHaveLength(1));
    // While the draft moves, the thread waits to show, so its composer cannot
    // open without the draft and then forget it as a newer one.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("region", { name: "Reply" })).toBeNull();
    release();
    const reply = await screen.findByRole("region", { name: "Reply" });
    expect(within(reply).getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }).value).toBe(
      "Half a reply",
    );
    expect(window.localStorage.getItem('agention.draft.["builder","main",3]')).toBeNull();
  });
});
