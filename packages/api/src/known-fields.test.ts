import { describe, expect, it } from "vitest";
import { z } from "zod";
import { apiKeyCreateInput } from "./api-keys.ts";
import { threadDraft } from "./drafts.ts";
import { unknownField } from "./known-fields.ts";
import { savedViewCreateInput } from "./saved-views.ts";
import { sessionUpdateInput } from "./sessions.ts";
import { matchingThreadActionInput } from "./thread-lists.ts";
import { messageSendFields, threadCreateInput } from "./threads.ts";

describe("unknownField", () => {
  it("finds unknown keys across optional, default, pipe, array, and object wrappers", () => {
    expect(
      unknownField(threadCreateInput, {
        request_id: "r1",
        title: "Hello",
        asks: [{ question: "Q?", suggestions: [{ label: "Yes", extra: 1 }] }],
      }),
    ).toBe("asks.0.suggestions.0.extra");
    expect(
      unknownField(messageSendFields, {
        request_id: "r1",
        seen_through: 1,
        attachments: [{ upload: "abc", extra: 1 }],
      }),
    ).toBe("attachments.0.extra");
    expect(unknownField(sessionUpdateInput, { state: "idle", extra: "nope" })).toBe("extra");
    expect(unknownField(sessionUpdateInput, { state: "idle" })).toBeUndefined();

    expect(
      unknownField(matchingThreadActionInput, {
        action: "read",
        filters: { q: "deploy" },
        as_of: "cursor",
        expected: 1,
      }),
    ).toBe("filters.q");
    expect(unknownField(savedViewCreateInput, { name: "Deploy", view: { q: "deploy" } })).toBe(
      "view.q",
    );

    const preprocessed = z.preprocess((value) => value, z.object({ a: z.string() }));
    const transformed = z.object({ a: z.string() }).transform(({ a }) => ({ renamed: a }));
    const nullable = z.object({ nested: z.object({ a: z.string() }).nullable() });
    expect(unknownField(preprocessed, { a: "ok", extra: 1 })).toBe("extra");
    expect(unknownField(preprocessed, { a: "ok" })).toBeUndefined();
    expect(unknownField(transformed, { a: "ok", extra: 1 })).toBe("extra");
    expect(unknownField(transformed, { a: "ok" })).toBeUndefined();
    expect(unknownField(nullable, { nested: { a: "ok", extra: 1 } })).toBe("nested.extra");
    expect(unknownField(nullable, { nested: null })).toBeUndefined();
  });

  it("applies z.preprocess before checking the target object, including legacy threadDraft links", () => {
    const pull = { repo: "acme/app", number: 7, url: "https://github.com/acme/app/pull/7" };
    const branch = {
      repo: "acme/app",
      branch: "main",
      url: "https://github.com/acme/app/tree/main",
    };
    const legacy = {
      text: "Edited",
      detail: "",
      details_open: false,
      settles: false,
      basis: 1,
      files: [],
      staged: {
        kind: "edit",
        replaces: 1,
        kept: { pull_requests: [pull], branches: [branch] },
      },
    };
    expect(unknownField(threadDraft, legacy)).toBeUndefined();
    expect(
      unknownField(threadDraft, {
        ...legacy,
        staged: {
          ...legacy.staged,
          kept: { pull_requests: [pull], extra: 1 },
        },
      }),
    ).toBe("staged.kept.extra");
    expect(
      unknownField(threadDraft, {
        ...legacy,
        staged: {
          ...legacy.staged,
          kept: { pull_requests: [{ ...pull, extra: 1 }] },
        },
      }),
    ).toBe("staged.loaded.pull_requests.0.extra");
    // Hybrid drafts mixing legacy kept links with current loaded/top-level lists
    // are not migrated and refuse the unknown fields.
    expect(
      unknownField(threadDraft, {
        ...legacy,
        staged: {
          ...legacy.staged,
          loaded: { pull_requests: [], branches: [], bogus: 1 },
        },
      }),
    ).toBe("staged.kept.pull_requests");
    expect(
      unknownField(threadDraft, {
        ...legacy,
        pull_requests: [],
      }),
    ).toBe("staged.kept.pull_requests");
  });

  it("checks the matching branch of a discriminated union and ignores unmatched discriminants", () => {
    expect(
      unknownField(apiKeyCreateInput, {
        name: "ci",
        scopes: ["threads:read"],
        expiry: { kind: "days", days: 7, extra: 1 },
      }),
    ).toBe("expiry.extra");
    expect(
      unknownField(apiKeyCreateInput, {
        name: "ci",
        scopes: ["threads:read"],
        expiry: { kind: "none", days: 7 },
      }),
    ).toBe("expiry.days");
    expect(
      unknownField(apiKeyCreateInput, {
        name: "ci",
        scopes: ["threads:read"],
        expiry: { kind: "days", days: 7 },
      }),
    ).toBeUndefined();
    expect(
      unknownField(apiKeyCreateInput, {
        name: "ci",
        scopes: ["threads:read"],
        expiry: { kind: "bogus", extra: 1 },
      }),
    ).toBeUndefined();
    expect(
      unknownField(apiKeyCreateInput, {
        name: "ci",
        scopes: ["threads:read"],
        expiry: { extra: 1 },
      }),
    ).toBeUndefined();
  });

  it("rejects prototype-named keys and empty-string keys", () => {
    const schema = z.object({ a: z.string().optional() });
    expect(unknownField(schema, { toString: "1" })).toBe("toString");
    expect(unknownField(schema, { constructor: "1" })).toBe("constructor");
    expect(unknownField(schema, JSON.parse('{"__proto__": {}}'))).toBe("__proto__");
    expect(unknownField(schema, { "": "1" })).toBe("");
  });
});
