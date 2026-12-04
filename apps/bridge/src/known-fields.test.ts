import {
  messageSendFields,
  sessionUpdateInput,
  threadCreateInput,
} from "@wayfarerlabs/agention-api";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { unknownField } from "./known-fields.ts";

describe("unknownField", () => {
  it("finds unknown keys across optional, default, pipe, array, and object wrappers in tool schemas", () => {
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

    const preprocessed = z.preprocess((value) => value, z.object({ a: z.string() }));
    const transformed = z.object({ a: z.string() }).transform((value) => value);
    expect(unknownField(preprocessed, { a: "ok", extra: 1 })).toBe("extra");
    expect(unknownField(preprocessed, { a: "ok" })).toBeUndefined();
    expect(unknownField(transformed, { a: "ok", extra: 1 })).toBe("extra");
    expect(unknownField(transformed, { a: "ok" })).toBeUndefined();
  });
});
