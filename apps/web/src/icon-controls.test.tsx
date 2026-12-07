import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PickList } from "./icon-controls.tsx";

afterEach(() => {
  cleanup();
});

describe("PickList", () => {
  const options = [
    { value: "priority", label: "Priority" },
    { value: "due", label: "Due" },
    { value: "latest", label: "Latest" },
  ] as const;

  it("marks a synchronous arrow-key change as browsed, but treats a later native popup pick as chosen", () => {
    vi.useFakeTimers();
    try {
      const choices: [string, boolean][] = [];
      render(
        <PickList
          icon="sort"
          label="Sort"
          value="priority"
          options={options}
          choose={(value, browsed) => choices.push([value, browsed])}
        />,
      );
      const select = screen.getByRole("combobox", { name: "Sort" });

      // Closed-select arrow key on Windows/Linux changes synchronously during keydown.
      fireEvent.keyDown(select, { key: "ArrowDown" });
      fireEvent.change(select, { target: { value: "due" } });
      fireEvent.keyUp(select, { key: "ArrowDown" });

      // Native popup menu on macOS intercepts keyup without blurring; picking happens later.
      fireEvent.keyDown(select, { key: "ArrowDown" });
      vi.advanceTimersByTime(0);
      fireEvent.change(select, { target: { value: "latest" } });

      // A pointer click after an intercepted browsing key also clears browsed state.
      fireEvent.keyDown(select, { key: "ArrowDown" });
      fireEvent.pointerDown(select);
      fireEvent.change(select, { target: { value: "priority" } });

      expect(choices).toEqual([
        ["due", true],
        ["latest", false],
        ["priority", false],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
