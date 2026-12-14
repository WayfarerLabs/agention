import { describe, expect, it } from "vitest";
import { defaultBackoff, retryDelay } from "./delivery.ts";

// How long a failing sink waits before it sends again.

describe("the backoff", () => {
  const longest = defaultBackoff.longest;

  it("doubles from 1 second to 5 minutes, jittered down by up to half", () => {
    expect(
      [1, 2, 3, 4, 9, 10, 100].map((failures) =>
        retryDelay(defaultBackoff, failures, undefined, 1),
      ),
    ).toEqual([1_000, 2_000, 4_000, 8_000, 256_000, longest, longest]);
    expect(
      [1, 2, 10].map((failures) => retryDelay(defaultBackoff, failures, undefined, 0)),
    ).toEqual([500, 1_000, longest / 2]);
    expect(retryDelay(defaultBackoff, 3, undefined, 0.5)).toBe(3_000);
  });

  it("waits as long as the destination asks when that is longer, up to the longest", () => {
    expect(retryDelay(defaultBackoff, 1, 30_000, 1)).toBe(30_000);
    expect(retryDelay(defaultBackoff, 10, 30_000, 1)).toBe(longest);
    expect(retryDelay(defaultBackoff, 1, 0, 1)).toBe(1_000);
    expect(retryDelay(defaultBackoff, 1, 60 * 60_000, 0)).toBe(longest);
  });
});
