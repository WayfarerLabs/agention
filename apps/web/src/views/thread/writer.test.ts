import type { Staged, StagedAnswer, ThreadDraft } from "@wayfarerlabs/agention-api";
import { describe, expect, it } from "vitest";
import { moveToAsk, putInMessage } from "./WaitingWords.tsx";
import { draftAfter, type Landed, staleChange } from "./writer.ts";

const answer = (ask: number, seq: number, words = "", picks = [0]): StagedAnswer => ({
  ask,
  seq,
  labels: ["SQLite", "Postgres"],
  answer: { picks, other: false, words, declined: false },
});

const draft = (fields: Partial<ThreadDraft> = {}): ThreadDraft => ({
  text: "",
  detail: "",
  details_open: false,
  settles: false,
  basis: 3,
  files: [],
  pull_requests: [],
  branches: [],
  waiting: [],
  ...fields,
});

describe("staleChange", () => {
  it("changes nothing when what landed touches nothing staged", () => {
    expect(staleChange({ kind: "answers", answers: [answer(1, 1)] }, [{}])).toBe(undefined);
    expect(staleChange(undefined, [{ replaces: 1 }])).toBe(undefined);
  });

  it.each([
    ["answered", { answers: [{ ask: 1, declined: true }] }],
    ["withdrawn", { withdrawals: [{ ask: 1, reason: "Done." }] }],
    ["revised", { replaces: 1 }],
  ] satisfies [string, Landed][])(
    "keeps the words of a new answer to an ask %s waiting, and the rest staged",
    (how, landed) => {
      const staged: Staged = { kind: "answers", answers: [answer(1, 1, "notes"), answer(2, 2)] };
      expect(staleChange(staged, [landed])).toEqual({
        changes: [{ kind: "ask", ask: 1, how, of: "answers", words: true }],
        left: { kind: "answers", answers: [answer(2, 2)] },
        waiting: [{ seq: 1, ask: 1, words: "notes" }],
      });
    },
  );

  it("keeps no blank words waiting", () => {
    const judged = staleChange({ kind: "answers", answers: [answer(1, 1, "  ")] }, [
      { replaces: 1 },
    ]);
    expect(judged).toMatchObject({ left: undefined, waiting: [] });
    expect(judged?.changes).toEqual([
      { kind: "ask", ask: 1, how: "revised", of: "answers", words: false },
    ]);
  });

  it("lets a change of answers keep the answers to asks still live, the rest going with its message", () => {
    const staged: Staged = {
      kind: "answers",
      answers: [answer(1, 1, "kept"), answer(2, 2, "revised")],
      replaces: 5,
      kept: {},
    };
    expect(staleChange(staged, [{ replaces: 2 }])).toEqual({
      changes: [{ kind: "ask", ask: 2, how: "revised", of: "change", words: true }],
      left: { ...staged, answers: [answer(1, 1, "kept")], dropped: [2] },
      waiting: [{ seq: 2, ask: 2, words: "revised" }],
    });
  });

  it("ends a change whose message was replaced, its answers' words waiting", () => {
    const staged: Staged = { kind: "answers", answers: [answer(1, 1, "w")], replaces: 5 };
    expect(staleChange(staged, [{ replaces: 5 }])).toEqual({
      changes: [{ kind: "change", replaces: 5, words: true, links: false }],
      left: undefined,
      waiting: [{ seq: 1, ask: 1, words: "w" }],
    });
  });
});

describe("draftAfter", () => {
  it("moves the boxes of an edit whose message was replaced to wait, ending the edit as removing it does", () => {
    const editing = draft({
      text: "Edited here.",
      detail: "More.",
      details_open: true,
      settles: true,
      staged: { kind: "edit", replaces: 2, kept: {} },
    });
    expect(draftAfter(editing, [{ replaces: 2 }])).toEqual({
      draft: draft({ waiting: [{ seq: 2, words: "Edited here.", detail: "More." }] }),
      changes: [{ kind: "edit", replaces: 2, words: true, links: false }],
    });
  });

  it("takes out of the lists the links an ending replacement loaded, keeping those added", () => {
    const loaded = { repo: "acme/app", number: 1 };
    const added = { repo: "acme/app", number: 7 };
    const branch = { repo: "Acme/App", branch: "main" };
    const editing = draft({
      pull_requests: [{ ...loaded, url: "https://github.com/acme/app/pull/1" }, added],
      branches: [branch],
      staged: {
        kind: "edit",
        replaces: 2,
        kept: {},
        loaded: { pull_requests: [loaded], branches: [{ repo: "acme/app", branch: "main" }] },
      },
    });
    expect(draftAfter(editing, [{ replaces: 2 }])).toEqual({
      draft: draft({ pull_requests: [added] }),
      changes: [{ kind: "edit", replaces: 2, words: false, links: true }],
    });
  });

  it("changes nothing more when applied again", () => {
    const staged = draft({ text: "Hi", staged: { kind: "answers", answers: [answer(1, 1, "n")] } });
    const once = draftAfter(staged, [{ replaces: 1 }]);
    expect(once?.draft.waiting).toHaveLength(1);
    expect(once === undefined ? undefined : draftAfter(once.draft, [{ replaces: 1 }])).toBe(
      undefined,
    );
  });
});

describe("words that wait", () => {
  const waiting = draft({
    text: "Reply",
    waiting: [
      { seq: 1, ask: 1, words: "notes" },
      { seq: 4, words: "edit", detail: "its detail" },
    ],
  });

  it("move onto an open ask's card after its words", () => {
    const staged = draft({
      ...waiting,
      staged: { kind: "answers", answers: [answer(2, 6, "mine")] },
    });
    expect(moveToAsk(staged, 0, { seq: 6, ask: 2, labels: ["SQLite", "Postgres"] })).toEqual({
      ...staged,
      staged: { kind: "answers", answers: [answer(2, 6, "mine\n\nnotes")] },
      waiting: [{ seq: 4, words: "edit", detail: "its detail" }],
    });
  });

  it("stay waiting when the card they move to takes no words", () => {
    const declined: StagedAnswer = {
      ...answer(2, 6),
      answer: { picks: [], other: false, words: "", declined: true },
    };
    const ask = { seq: 6, ask: 2, labels: ["SQLite", "Postgres"] };
    const onDecline = draft({ ...waiting, staged: { kind: "answers", answers: [declined] } });
    expect(moveToAsk(onDecline, 0, ask)).toBe(onDecline);
    const editing = draft({ ...waiting, staged: { kind: "edit", replaces: 4, kept: {} } });
    expect(moveToAsk(editing, 0, ask)).toBe(editing);
  });

  it("put in the message after its words, opening Details for a detail", () => {
    expect(putInMessage(waiting, 1)).toEqual({
      ...waiting,
      text: "Reply\n\nedit",
      detail: "its detail",
      details_open: true,
      waiting: [{ seq: 1, ask: 1, words: "notes" }],
    });
  });
});
