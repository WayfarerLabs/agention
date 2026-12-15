import { sessionHeader, topicHeader } from "@wayfarerlabs/agention-api";
import { describe, expect, it } from "vitest";
import { query } from "../../api.ts";
import { foldsOf, groupFoldKey } from "./group-headers.ts";

// The folds this browser keeps for a grouping, as the threads above and
// below one take them.

const keepFolds = (grouping: "session" | "topic", folds: unknown) =>
  window.localStorage.setItem(groupFoldKey(grouping), JSON.stringify(folds));

describe("the folds sent with the threads above and below", () => {
  it("name each header as this browser keeps it", () => {
    const names = [
      sessionHeader("builder/main"),
      topicHeader("builder/main", "auth"),
      topicHeader("builder/main", undefined),
    ];
    keepFolds("topic", names);
    expect(foldsOf("topic")).toEqual({ folds_except: names });
  });

  it("leave out a name kept that a query cannot carry", () => {
    const name = sessionHeader("builder/main");
    keepFolds("session", ["\ud800", name]);
    expect(foldsOf("session")).toEqual({ folds_except: [name] });
  });

  it("say when every header is folded", () => {
    keepFolds("session", { all: "folded", except: [] });
    expect(foldsOf("session")).toEqual({ folds: "folded" });
  });

  it("keep within the budget those flipped last, in the order kept", () => {
    const names = Array.from({ length: 200 }, (_, index) =>
      sessionHeader(`agent-${String(index).padStart(3, "0")}/session-with-a-long-name`),
    );
    keepFolds("session", names);
    const sent = foldsOf("session");
    const kept = sent.folds_except as string[];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(names.length);
    expect(kept).toEqual(names.slice(-kept.length));
    expect(query(sent).length).toBeLessThanOrEqual(4100);
  });
});
