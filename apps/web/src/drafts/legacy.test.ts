import { afterEach, describe, expect, it } from "vitest";
import { legacyCopy, legacyIds } from "./legacy.ts";

// Browser drafts (remove 30 days after P1 ships): this file goes with
// legacy.ts.

afterEach(() => {
  window.localStorage.clear();
});

describe("drafts kept before the server kept them", () => {
  it("reads a draft kept before the server kept drafts as a copy on revision 0", () => {
    window.localStorage.setItem(
      "agention.draft.42",
      JSON.stringify({
        text: "Old",
        detail: "More",
        basis: 4,
        leftBehind: true,
        kept: Date.now(),
      }),
    );
    expect(legacyCopy(42)).toMatchObject({
      base: 0,
      draft: { text: "Old", detail: "More", details_open: true, basis: 4, files: [] },
    });
  });

  it("lists the threads they are kept for by number alone", () => {
    const record = JSON.stringify({
      text: "Old",
      detail: "",
      basis: 1,
      leftBehind: false,
      kept: Date.now(),
    });
    window.localStorage.setItem("agention.draft.42", record);
    window.localStorage.setItem('agention.draft.["builder","main",3]', record);
    window.localStorage.setItem("agention.draft.0", record);
    expect(legacyIds()).toEqual([42]);
  });
});
