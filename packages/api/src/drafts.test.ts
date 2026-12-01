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

  it("refuses text that is not valid Unicode", () => {
    expect(threadDraft.safeParse({ ...reply(), text: "\uD800" }).success).toBe(false);
  });
});

describe("the parts a staged replacement keeps", () => {
  it("hold at most as many references, pull requests, and branches as a message does", () => {
    const many = (count: number, entry: (index: number) => unknown) =>
      Array.from({ length: count }, (_, index) => entry(index));
    const lists = {
      references: (index: number) => ({ label: `Reference ${index}`, identifier: `${index}` }),
      pull_requests: (index: number) => ({ repo: "owner/name", number: index + 1 }),
      branches: (index: number) => ({ repo: "owner/name", branch: `branch-${index}` }),
    };
    const staged = (kept: Record<string, unknown>) => ({
      ...reply(),
      staged: { kind: "edit", replaces: 1, kept },
    });
    for (const [list, entry] of Object.entries(lists)) {
      expect([list, threadDraft.safeParse(staged({ [list]: many(20, entry) })).success]).toEqual([
        list,
        true,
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
        kept: {
          references,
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
        },
        dropped: Array.from({ length: maxAnswers }, () => Number.MAX_SAFE_INTEGER),
      },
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
