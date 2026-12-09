import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { PlaceKept } from "./PlaceKept.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// React's development build reports a snapshot that is undefined rather than
// null, which an update with nothing to note, or a list at its top, gives.
it("updates without an error from React, with or without a change to note", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const within = createRef<HTMLDivElement>();
  const list = (by: number) => (
    <div ref={within}>
      <PlaceKept by={by} within={within} />
    </div>
  );
  const { rerender } = render(list(1));
  rerender(list(1));
  rerender(list(2));
  expect(error).not.toHaveBeenCalled();
});
