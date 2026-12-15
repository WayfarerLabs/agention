import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test-support.tsx";
import { SnoozeSheet } from "./SnoozeSheet.tsx";

// The snooze sheet's choices: each snoozes until the time it shows, even once
// the clock has crossed the boundary that would make the choice mean another
// time, before the sheet's clock moves the shown time on.

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a snooze choice", () => {
  it.each([
    // Shown before 5:00, Tomorrow morning is this morning's 9:00.
    ["Tomorrow morning", new Date(2026, 11, 14, 4, 59, 50), new Date(2026, 11, 14, 5, 0, 10)],
    // Shown on a Sunday, Next week is the Monday after it.
    ["Next week", new Date(2026, 11, 13, 23, 59, 50), new Date(2026, 11, 14, 0, 0, 10)],
  ])(
    "%s snoozes until the time it showed, the clock having crossed its boundary",
    (name, shown, pressed) => {
      // Only the clock is controlled, so the sheet's own tick never comes.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(shown);
      const snooze = vi.fn<(until: Date) => void>();
      render(<SnoozeSheet snooze={snooze} pending={false} onClose={() => undefined} />);
      const choice = screen.getByRole("button", { name: new RegExp(`^${name}`) });
      const showing = choice.querySelector("time")?.getAttribute("datetime");
      vi.setSystemTime(pressed);
      fireEvent.click(choice);
      expect(snooze).toHaveBeenCalledOnce();
      expect(snooze.mock.calls[0]?.[0].toISOString()).toBe(showing);
    },
  );
});
