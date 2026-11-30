import { describe, expect, it } from "vitest";
import { generalApiVersion } from "./general-api.ts";

describe("generalApiVersion", () => {
  it("reads a positive integer as itself, however long", () => {
    expect(generalApiVersion.parse("10")).toBe(10n);
    expect(generalApiVersion.parse("99999999999999999999")).toBe(99999999999999999999n);
  });

  it.each([undefined, "", "0", "-1", "1.5", "010", " 10", "ten", "1e3"])("refuses %j", (value) => {
    expect(generalApiVersion.safeParse(value).success).toBe(false);
  });
});
