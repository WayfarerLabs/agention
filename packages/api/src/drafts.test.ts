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
    ]) {
      expect([held, isEmptyThreadDraft(reply(held))]).toEqual([held, false]);
    }
  });

  it("is the same as another holding the same, whatever its point and Details", () => {
    expect(
      sameThreadDraft(
        reply({ text: "a", basis: 1, details_open: true }),
        reply({ text: "a", basis: 7 }),
      ),
    ).toBe(true);
    expect(sameThreadDraft(reply({ text: "a" }), reply({ text: "b" }))).toBe(false);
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
      expect([list, read[list as keyof typeof lists].length, read.staged?.kept]).toEqual([
        list,
        20,
        {},
      ]);
      expect([list, threadDraft.safeParse(staged({ [list]: many(21, entry) })).success]).toEqual([
        list,
        false,
      ]);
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
