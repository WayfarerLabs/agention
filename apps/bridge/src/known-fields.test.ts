import { messageFields, sessionUpdateInput, threadCreateInput } from "@wayfarerlabs/agention-api";
import { describe, expect, it } from "vitest";
import { unknownField } from "./known-fields.ts";

describe("unknownField", () => {
  it("finds unknown keys across optional, default, array, and object wrappers in tool schemas", () => {
    expect(
      unknownField(threadCreateInput, {
        request_id: "r1",
        title: "Hello",
        asks: [{ question: "Q?", suggestions: [{ label: "Yes", extra: 1 }] }],
      }),
    ).toBe("asks.0.suggestions.0.extra");
    expect(
      unknownField(messageFields, {
        request_id: "r1",
        seen_through: 1,
        attachments: [{ upload: "abc", extra: 1 }],
      }),
    ).toBe("attachments.0.extra");
    expect(unknownField(sessionUpdateInput, { state: "idle", extra: "nope" })).toBe("extra");
    expect(unknownField(sessionUpdateInput, { state: "idle" })).toBeUndefined();
  });
});
