import { maxDraftBytes, type ThreadDraft } from "@wayfarerlabs/agention-api";
import { afterEach, describe, expect, it } from "vitest";
import {
  copyKeys,
  forgetCopy,
  forgetDrafts,
  keepCopy,
  leftAfterSend,
  newThreadKey,
  pageCopies,
  readCopy,
  signOutMark,
  threadKey,
} from "./device.ts";

afterEach(() => {
  window.localStorage.clear();
});

const reply = (text: string): ThreadDraft => ({
  text,
  detail: "",
  details_open: false,
  settles: false,
  basis: 1,
  files: [],
  pull_requests: [],
  branches: [],
  waiting: [],
});

describe("copies on the device", () => {
  it("keeps a copy of each key's draft, read back as kept", () => {
    const since = signOutMark();
    expect(keepCopy(threadKey(41), "a", { base: 3, draft: reply("Half"), at: 1 }, since)).toBe(
      true,
    );
    keepCopy(
      newThreadKey("builder", "main"),
      "a",
      {
        base: 0,
        draft: { title: "T", text: "", detail: "", files: [], pull_requests: [], branches: [] },
        at: 2,
      },
      since,
    );
    expect(readCopy(threadKey(41), "a")).toEqual({ base: 3, draft: reply("Half"), at: 1 });
    expect(copyKeys()).toEqual(
      expect.arrayContaining([threadKey(41), newThreadKey("builder", "main")]),
    );
  });

  it("keeps each page's copy of one key apart, listing them the latest first", () => {
    const since = signOutMark();
    const first = { base: 3, draft: reply("First tab"), at: 1 };
    const second = { base: 3, draft: reply("Second tab"), at: 2 };
    keepCopy(threadKey(41), "a", first, since);
    keepCopy(threadKey(41), "b", second, since);
    keepCopy(threadKey(410), "a", second, since);
    expect(pageCopies(threadKey(41))).toEqual([
      { page: "b", copy: second },
      { page: "a", copy: first },
    ]);
    expect(copyKeys()).toHaveLength(2);
    forgetCopy(threadKey(41), "b", first);
    expect(readCopy(threadKey(41), "b")).toEqual(second);
    forgetCopy(threadKey(41), "b", second);
    expect(pageCopies(threadKey(41))).toEqual([{ page: "a", copy: first }]);
  });

  it("reads back a copy whose text is over the server's bound, which the server refuses to save", () => {
    const long = "x".repeat(maxDraftBytes + 1);
    keepCopy(threadKey(41), "a", { base: 1, draft: reply(long), at: 1 }, signOutMark());
    expect(readCopy(threadKey(41), "a")?.draft.text).toHaveLength(maxDraftBytes + 1);
  });

  it("reads a copy whose sends are malformed as a plain copy, keeping its words", () => {
    const copy = { base: 1, draft: reply("Kept"), at: 1, sent: reply("Kept") };
    window.localStorage.setItem("agention.draft-pending.t.41@a", JSON.stringify(copy));
    window.localStorage.setItem(
      "agention.draft-pending.t.42@a",
      JSON.stringify({ ...copy, sends: "web-1" }),
    );
    window.localStorage.setItem(
      "agention.draft-pending.t.43@a",
      JSON.stringify({ base: 1, draft: reply("Kept"), at: 1, maybeSaved: [{ text: 1 }] }),
    );
    const plain = { base: 1, draft: reply("Kept"), at: 1 };
    expect([41, 42, 43].map((id) => readCopy(threadKey(id), "a"))).toEqual([plain, plain, plain]);
  });

  it("reads what is not a copy as none", () => {
    window.localStorage.setItem("agention.draft-pending.t.41@a", JSON.stringify({ base: -1 }));
    window.localStorage.setItem("agention.draft-pending.t.42@a", "{");
    window.localStorage.setItem("agention.draft-pending.t.43@", "{}");
    window.localStorage.setItem("agention.draft-pending.t.x@a", "{}");
    expect([readCopy(threadKey(41), "a"), readCopy(threadKey(42), "a")]).toEqual([
      undefined,
      undefined,
    ]);
    expect([pageCopies(threadKey(41)), copyKeys()]).toEqual([[], [threadKey(41), threadKey(42)]]);
  });

  it("forgets every copy on signing out, and a page opened before keeps none", () => {
    const since = signOutMark();
    keepCopy(threadKey(41), "a", { base: 0, draft: reply("Half"), at: 1 }, since);
    forgetDrafts();
    expect(readCopy(threadKey(41), "a")).toBeUndefined();
    expect(keepCopy(threadKey(41), "a", { base: 0, draft: reply("Again"), at: 2 }, since)).toBe(
      false,
    );
    expect(readCopy(threadKey(41), "a")).toBeUndefined();
  });
});

describe("signing out", () => {
  it("clears drafts an older release kept, and nothing else kept", () => {
    const left = ["agention.draft.42", 'agention.draft.["builder","main",3]'];
    for (const key of [...left, "agention.move-on-after-sending"]) {
      window.localStorage.setItem(key, "kept");
    }
    forgetDrafts();
    expect(left.map((key) => window.localStorage.getItem(key))).toEqual([null, null]);
    expect(window.localStorage.getItem("agention.move-on-after-sending")).toBe("kept");
  });
});

describe("what a send leaves of a draft", () => {
  it("drops what was staged and sent, whatever order either was built in", () => {
    const answer = { picks: [0], other: false, words: "", declined: false };
    const sent: ThreadDraft = {
      ...reply("Sent"),
      staged: { kind: "answers", answers: [{ ask: 1, seq: 1, labels: ["Yes"], answer }] },
    };
    const draft: ThreadDraft = {
      pull_requests: [],
      branches: [],
      waiting: [{ seq: 1, ask: 2, words: "Kept since" }],
      files: [],
      basis: 1,
      settles: false,
      details_open: false,
      detail: "Written after",
      text: "Sent",
      staged: {
        answers: [
          {
            answer: { declined: false, words: "", other: false, picks: [0] },
            labels: ["Yes"],
            seq: 1,
            ask: 1,
          },
        ],
        kind: "answers",
      },
    };
    const left = leftAfterSend(draft, sent);
    expect(left.staged).toBeUndefined();
    expect(left.detail).toBe("Written after");
    expect(left.waiting).toEqual([{ seq: 1, ask: 2, words: "Kept since" }]);
  });

  it("drops words waiting that the send carried, keeping others", () => {
    const answer = { declined: false, words: "Small data.", other: false, picks: [0] };
    const sent: ThreadDraft = {
      ...reply("Edited."),
      staged: {
        kind: "answers",
        replaces: 4,
        answers: [{ ask: 1, seq: 1, labels: ["Yes"], answer }],
      },
    };
    // Showing what arrived moved the send's own words to wait before it landed.
    const draft: ThreadDraft = {
      ...reply(""),
      waiting: [
        { seq: 1, ask: 1, words: "Small data. " },
        { seq: 4, words: "Edited." },
        { seq: 1, ask: 1, words: "Written since." },
        { seq: 1, ask: 2, words: "Small data." },
      ],
    };
    expect(leftAfterSend(draft, sent).waiting).toEqual([
      { seq: 1, ask: 1, words: "Written since." },
      { seq: 1, ask: 2, words: "Small data." },
    ]);
  });

  it("keeps words waiting that a decline on their ask kept aside, since it sent none", () => {
    const answer = { declined: true, words: "Small data.", other: false, picks: [0] };
    const sent: ThreadDraft = {
      ...reply(""),
      staged: { kind: "answers", answers: [{ ask: 1, seq: 1, labels: ["Yes"], answer }] },
    };
    const draft: ThreadDraft = {
      ...reply(""),
      waiting: [{ seq: 1, ask: 1, words: "Small data." }],
    };
    expect(leftAfterSend(draft, sent).waiting).toEqual([{ seq: 1, ask: 1, words: "Small data." }]);
  });

  it("drops each pull request and branch the send took, keeping one added or changed since", () => {
    const sentPull = { repo: "acme/app", number: 1 };
    const sentBranch = { repo: "acme/app", branch: "main" };
    const sent = { ...reply("Sent"), pull_requests: [sentPull], branches: [sentBranch] };
    const added = { repo: "acme/app", number: 2 };
    const changed = { ...sentBranch, url: "https://github.com/acme/app/tree/main" };
    const left = leftAfterSend(
      { ...reply("Sent"), pull_requests: [added, sentPull], branches: [changed] },
      sent,
    );
    expect([left.pull_requests, left.branches]).toEqual([[added], [changed]]);
    const start = {
      title: "T",
      text: "",
      detail: "",
      files: [],
      pull_requests: [sentPull, added],
      branches: [],
    };
    expect(leftAfterSend(start, { ...start, pull_requests: [sentPull] }).pull_requests).toEqual([
      added,
    ]);
  });
});
