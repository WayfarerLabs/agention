import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { archiveAfterSendingChoice, useAfterSending } from "./AfterSending.tsx";
import {
  afterSendingChoice,
  autoAdvanceChoice,
  finishedChoice,
  goBackChoice,
  moveOnChoice,
  useFinishing,
} from "./finishing.ts";

// Where finishing a thread goes, and whether a send moves on there, as this
// browser keeps them, carried over once from what an earlier release kept.

// stored keeps each value given under its key.
function stored(values: Record<string, string>): void {
  for (const [key, value] of Object.entries(values)) {
    window.localStorage.setItem(key, value);
  }
}

// read renders the hooks as a page does, and gives what they read.
function read() {
  const { result } = renderHook(() => ({ to: useFinishing()[0], after: useAfterSending()[0] }));
  return { to: result.current.to, ...result.current.after };
}

// A key an earlier release kept that has nothing to do with these choices.
const folds = { "agention.collapsed-groups.session": "[]" };

describe("finishing a thread, carried over from an earlier release", () => {
  it.each([
    // A browser new to the web UI: back to the list, moving on.
    [{}, { to: "list", moveOn: true }],
    // One an earlier release used, keeping no choice of these: Auto-advance's
    // own default, the thread above.
    [folds, { to: "above", moveOn: true }],
    [{ [afterSendingChoice]: "list" }, { to: "above", moveOn: true }],
    // Auto-advance kept wins over After sending, which still sets moving on.
    [{ [autoAdvanceChoice]: "list" }, { to: "list", moveOn: true }],
    [
      { [autoAdvanceChoice]: "below", [afterSendingChoice]: "above" },
      { to: "below", moveOn: true },
    ],
    [
      { [autoAdvanceChoice]: "list", [afterSendingChoice]: "stay" },
      { to: "list", moveOn: false },
    ],
    [{ [afterSendingChoice]: "stay" }, { to: "above", moveOn: false }],
    // With no After sending, the choice before it to go back or stay.
    [{ [goBackChoice]: "false" }, { to: "above", moveOn: false }],
    [{ [goBackChoice]: "true" }, { to: "above", moveOn: true }],
    [
      { [afterSendingChoice]: "bogus", [goBackChoice]: "false" },
      { to: "above", moveOn: false },
    ],
    // A value no release wrote counts as none.
    [{ [autoAdvanceChoice]: "sideways" }, { to: "above", moveOn: true }],
  ] as const)("reads %j as %j", (earlier, expected) => {
    stored(earlier);
    expect(read()).toMatchObject(expected);
    // Kept in their own places, the earlier choices kept as they were.
    expect(window.localStorage.getItem(finishedChoice)).toBe(expected.to);
    expect(window.localStorage.getItem(moveOnChoice)).toBe(String(expected.moveOn));
    for (const [key, value] of Object.entries(earlier)) {
      expect(window.localStorage.getItem(key)).toBe(value);
    }
  });

  it("keeps Archive after sending as it was, whatever it carries over", () => {
    stored({ [afterSendingChoice]: "stay", [archiveAfterSendingChoice]: "true" });
    expect(read()).toEqual({ to: "above", moveOn: false, archive: true });
    expect(window.localStorage.getItem(archiveAfterSendingChoice)).toBe("true");
  });

  it("carries nothing over once this browser keeps either choice of its own", () => {
    stored({ [moveOnChoice]: "false", [autoAdvanceChoice]: "below" });
    expect(read()).toMatchObject({ to: "list", moveOn: false });
    expect(window.localStorage.getItem(finishedChoice)).toBeNull();
  });
});
