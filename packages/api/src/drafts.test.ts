import { describe, expect, it } from "vitest";
import { maxLinks } from "./code-links.ts";
import {
  draftBytes,
  maxDraftBytes,
  isEmptyNewThreadDraft,
  isEmptyThreadDraft,
  newThreadDraft,
  sameNewThreadDraft,
  sameThreadDraft,
  threadDraft,
} from "./drafts.ts";
import { maxAttachments } from "./files.ts";
import { maxUrlLength, referenceList } from "./references.ts";
import { answerText, askList, maxAnswers, maxMessageDetail, maxMessageText } from "./threads.ts";

const reply = (fields: Record<string, unknown> = {}) =>
  threadDraft.parse({
    text: "",
    detail: "",
    details_open: false,
    settles: false,
    basis: 3,
    files: [],
    ...fields,
  });

describe("a reply's draft", () => {
  it("is empty while it holds nothing, however it shows", () => {
    expect(isEmptyThreadDraft(reply({ text: " \n", details_open: true, basis: 9 }))).toBe(true);
    for (const held of [
      { text: "a" },
      { detail: "a" },
      { settles: true },
      { files: [{ kind: "kept", name: "a.txt", size: 1 }] },
      { staged: { kind: "edit", replaces: 1, kept: {} } },
      { pull_requests: [{ repo: "o/r", number: 1 }] },
      { branches: [{ repo: "o/r", branch: "main" }] },
      { waiting: [{ seq: 2, ask: 1, words: "notes" }] },
    ]) {
      expect([held, isEmptyThreadDraft(reply(held))]).toEqual([held, false]);
    }
  });

  it("is the same as another holding the same, whatever its point and Details", () => {
    expect(
      sameThreadDraft(
        reply({ text: "a", basis: 1, details_open: true }),
        reply({ text: "a", basis: 7, basis_as_of: 9 }),
      ),
    ).toBe(true);
    expect(sameThreadDraft(reply({ text: "a" }), reply({ text: "b" }))).toBe(false);
    expect(
      sameThreadDraft(
        reply({ text: "a" }),
        reply({ text: "a", waiting: [{ seq: 2, words: "w" }] }),
      ),
    ).toBe(false);
  });

  it("is written as of a message after its basis, when as of any", () => {
    expect(reply({ basis_as_of: 4 }).basis_as_of).toBe(4);
    expect(threadDraft.safeParse({ ...reply(), basis_as_of: 3 }).success).toBe(false);
  });

  it("reads a draft kept before words could wait as holding none", () => {
    expect(reply().waiting).toEqual([]);
  });

  it("reads a draft kept before it named pull requests and branches as naming none", () => {
    expect(reply().pull_requests).toEqual([]);
    expect(reply().branches).toEqual([]);
  });

  it("compares its pull requests and branches, and holds at most a message's", () => {
    const pulls = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ repo: "o/r", number: index + 1 }));
    expect(sameThreadDraft(reply({ pull_requests: pulls(1) }), reply())).toBe(false);
    expect(threadDraft.safeParse({ ...reply(), pull_requests: pulls(maxLinks) }).success).toBe(
      true,
    );
    expect(threadDraft.safeParse({ ...reply(), pull_requests: pulls(maxLinks + 1) }).success).toBe(
      false,
    );
  });

  it("refuses text that is not valid Unicode", () => {
    expect(threadDraft.safeParse({ ...reply(), text: "\uD800" }).success).toBe(false);
  });
});

describe("the parts a staged replacement keeps", () => {
  const many = (count: number, entry: (index: number) => unknown) =>
    Array.from({ length: count }, (_, index) => entry(index));
  // As a draft kept before it had lists of its own.
  const staged = (kept: Record<string, unknown>) => ({
    text: "",
    detail: "",
    details_open: false,
    settles: false,
    basis: 3,
    files: [],
    staged: { kind: "edit", replaces: 1, kept },
  });

  it("hold at most as many references as a message does", () => {
    const entry = (index: number) => ({ label: `Reference ${index}`, identifier: `${index}` });
    expect(threadDraft.safeParse(staged({ references: many(20, entry) })).success).toBe(true);
    expect(threadDraft.safeParse(staged({ references: many(21, entry) })).success).toBe(false);
  });

  it("move an earlier draft's pull requests and branches into its lists, bounded as a message's", () => {
    const lists = {
      pull_requests: (index: number) => ({ repo: "owner/name", number: index + 1 }),
      branches: (index: number) => ({ repo: "owner/name", branch: `branch-${index}` }),
    };
    for (const [list, entry] of Object.entries(lists)) {
      const read = threadDraft.parse(staged({ [list]: many(20, entry) }));
      expect([
        list,
        read[list as keyof typeof lists].length,
        read.staged?.kept,
        read.staged?.loaded?.[list as keyof typeof lists].length,
      ]).toEqual([list, 20, {}, 20]);
      expect([list, threadDraft.safeParse(staged({ [list]: many(21, entry) })).success]).toEqual([
        list,
        false,
      ]);
    }
  });
});

describe("the links a staged replacement loaded", () => {
  const loading = (loaded: Record<string, unknown>) => ({
    text: "",
    detail: "",
    details_open: false,
    settles: false,
    basis: 3,
    files: [],
    staged: { kind: "edit", replaces: 1, kept: {}, loaded },
  });
  const pulls = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ repo: "o/r", number: index + 1 }));
  const branches = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ repo: "o/r", branch: `b-${index}` }));

  it("are by identity alone, at most as many as a message names", () => {
    const read = threadDraft.parse(
      loading({
        pull_requests: [{ repo: "o/r", number: 1, url: "https://github.com/o/r/pull/1" }],
        branches: [],
      }),
    );
    expect(read.staged?.loaded).toEqual({
      pull_requests: [{ repo: "o/r", number: 1 }],
      branches: [],
    });
    expect(
      threadDraft.safeParse(
        loading({ pull_requests: pulls(maxLinks), branches: branches(maxLinks) }),
      ).success,
    ).toBe(true);
    for (const loaded of [
      { pull_requests: pulls(maxLinks + 1), branches: [] },
      { pull_requests: [], branches: branches(maxLinks + 1) },
    ]) {
      expect(threadDraft.safeParse(loading(loaded)).success).toBe(false);
    }
  });
});

describe("a new thread's draft", () => {
  const start = (fields: Record<string, unknown> = {}) =>
    newThreadDraft.parse({ title: "", text: "", detail: "", files: [], ...fields });

  it("is empty while it holds nothing, and the same as one holding the same", () => {
    expect(isEmptyNewThreadDraft(start({ title: "  " }))).toBe(true);
    expect(isEmptyNewThreadDraft(start({ title: "t" }))).toBe(false);
    expect(isEmptyNewThreadDraft(start({ branches: [{ repo: "o/r", branch: "main" }] }))).toBe(
      false,
    );
    expect(start().pull_requests).toEqual([]);
    expect(sameNewThreadDraft(start({ text: "x" }), start({ text: "x" }))).toBe(true);
    expect(sameNewThreadDraft(start({ text: "x" }), start({ text: "y" }))).toBe(false);
  });
});

describe("draftBytes", () => {
  it("counts the stored JSON's UTF-8 bytes", () => {
    const empty = draftBytes(reply());
    expect(draftBytes(reply({ text: "é" }))).toBe(empty + 2);
  });
});

describe("the bound on a draft", () => {
  // The characters that take the most bytes in the stored JSON: a control
  // character, which JSON writes as a six-byte escape and text that may span
  // lines accepts, and a four-byte character, the most one line or a URL,
  // which refuse control characters, holds.
  const escaped = "\u0001";
  const wide = "\u{1F600}";
  const many = (character: string, count: number) => character.repeat(count);
  const url = `https://e.co/${many(wide, maxUrlLength - "https://e.co/".length)}`;
  const repo = `${many("a", 39)}/${many("b", 100)}`;
  const suggestions = Array.from({ length: 10 }, (_, index) => ({
    label: `${index}${many(wide, 99)}`,
  }));

  it("holds the largest reply the composer can send, every field at its bound in its widest characters", () => {
    // The parts at their bounds are ones a message may carry.
    expect(answerText.safeParse(many(escaped, 4_000)).success).toBe(true);
    expect(askList.safeParse([{ question: "Pick", suggestions, multiple: true }]).success).toBe(
      true,
    );
    const references = Array.from({ length: 20 }, () => ({
      label: many(wide, 100),
      identifier: many(wide, 200),
      url,
    }));
    expect(referenceList.safeParse(references).success).toBe(true);
    const largest = reply({
      text: many(escaped, maxMessageText),
      detail: many(escaped, maxMessageDetail),
      settles: true,
      basis: Number.MAX_SAFE_INTEGER,
      staged: {
        kind: "answers",
        replaces: Number.MAX_SAFE_INTEGER,
        answers: Array.from({ length: maxAnswers }, (_, index) => ({
          ask: Number.MAX_SAFE_INTEGER - index,
          seq: Number.MAX_SAFE_INTEGER,
          labels: suggestions.map(({ label }) => label),
          answer: {
            picks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
            other: false,
            words: many(escaped, 4_000),
            declined: false,
          },
        })),
        kept: { references },
        loaded: {
          pull_requests: Array.from({ length: maxLinks }, (_, index) => ({
            repo,
            number: Number.MAX_SAFE_INTEGER - index,
          })),
          branches: Array.from({ length: maxLinks }, (_, index) => ({
            repo,
            branch: `${String.fromCodePoint(0x1f600 + index)}${many(wide, 254)}`,
          })),
        },
        dropped: Array.from({ length: maxAnswers }, () => Number.MAX_SAFE_INTEGER),
      },
      pull_requests: Array.from({ length: maxLinks }, (_, index) => ({
        repo,
        number: Number.MAX_SAFE_INTEGER - index,
        url,
      })),
      branches: Array.from({ length: maxLinks }, (_, index) => ({
        repo,
        branch: `${String.fromCodePoint(0x1f600 + index)}${many(wide, 254)}`,
        url,
      })),
      files: Array.from({ length: maxAttachments }, () => ({
        kind: "uploaded",
        upload: many("a", 22),
        name: many(wide, 200),
        size: Number.MAX_SAFE_INTEGER,
        type: many("a", 127),
        expires_at: "9999-12-31T23:59:59.999+00:00",
      })),
    });
    expect(draftBytes(largest)).toBeLessThanOrEqual(maxDraftBytes);
  });
});
