import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listWidthKey, readListWidth } from "./pane-divider.tsx";
import { Panes } from "./side-by-side.tsx";

// The divider between a tab's panes side by side: reading the width this
// browser keeps, the keys keeping within the panes' minimums and leaving the
// browser its own, and a drag keeping its first pointer. What the browser
// lays out, dragging, the default and the width kept across a reload are
// the browser tests' (e2e/list-width.spec.ts). jsdom lays nothing out, so
// the layout's width, where the divider stands, and the minimums the
// stylesheet gives, as the divider lays them out in pixels, are stubbed.

// The layout's width and the divider's, in pixels: the list from 320 to what
// leaves what is open 576, 1200 - 24 - 576 = 600.
const layoutWidth = 1200;
const dividerWidth = 24;
const min = 320;
const max = 600;
let shownAt = 360;
// The width the divider's probe of each minimum lays out.
const minimums: Record<string, number> = {
  "var(--list-minimum)": min,
  "var(--open-minimum)": layoutWidth - dividerWidth - max,
};

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains("side-by-side")) {
      return new DOMRect(0, 0, layoutWidth, 800);
    }
    if (this.getAttribute("role") === "separator") {
      return new DOMRect(shownAt, 0, dividerWidth, 800);
    }
    return new DOMRect(0, 0, minimums[this.style.width] ?? 0, 0);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const divider = () => screen.getByRole("separator", { name: "Thread list width" });
const kept = () => window.localStorage.getItem(listWidthKey);

describe("readListWidth", () => {
  it("reads a positive number of pixels kept", () => {
    window.localStorage.setItem(listWidthKey, "412");
    expect(readListWidth()).toBe(412);
  });

  it.each(["", "wide", "-40", "0", "Infinity", "NaN"])("counts %j as none", (kept) => {
    window.localStorage.setItem(listWidthKey, kept);
    expect(readListWidth()).toBeUndefined();
  });

  it("reads none where the browser refuses storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("refused", "SecurityError");
    });
    expect(readListWidth()).toBeUndefined();
  });
});

describe("the divider's keys", () => {
  beforeEach(() => {
    render(
      <Panes
        sideBySide
        open={undefined}
        list={{ label: "Thread list", content: <p>Rows</p> }}
        detail={{ label: "Thread", content: <p>Nothing open</p> }}
      />,
    );
  });

  it("keep within the bounds at either end, and Home and End go to them", () => {
    shownAt = max - 4;
    fireEvent.keyDown(divider(), { key: "ArrowRight" });
    expect(kept()).toBe(String(max));
    shownAt = min + 4;
    fireEvent.keyDown(divider(), { key: "ArrowLeft" });
    expect(kept()).toBe(String(min));
    shownAt = 360;
    fireEvent.keyDown(divider(), { key: "End" });
    expect(kept()).toBe(String(max));
    fireEvent.keyDown(divider(), { key: "Home" });
    expect(kept()).toBe(String(min));
  });

  it("leave other keys, and the arrow keys with a modifier, to the page", () => {
    expect(fireEvent.keyDown(divider(), { key: "j" })).toBe(true);
    expect(fireEvent.keyDown(divider(), { key: "ArrowLeft", altKey: true })).toBe(true);
    expect(fireEvent.keyDown(divider(), { key: "Home", ctrlKey: true })).toBe(true);
    expect(kept()).toBeNull();
  });
});

describe("a drag", () => {
  beforeEach(() => {
    // jsdom has no pointer capture; the browser tests' drags have it.
    HTMLElement.prototype.setPointerCapture = () => {};
    render(
      <Panes
        sideBySide
        open={undefined}
        list={{ label: "Thread list", content: <p>Rows</p> }}
        detail={{ label: "Thread", content: <p>Nothing open</p> }}
      />,
    );
  });

  it("keeps its first pointer: a second finger that comes and goes leaves it the drag", () => {
    shownAt = 360;
    fireEvent.pointerDown(divider(), { pointerId: 1, button: 0, clientX: 370 });
    fireEvent.pointerMove(divider(), { pointerId: 1, clientX: 400 });
    fireEvent.pointerDown(divider(), { pointerId: 2, button: 0, clientX: 380 });
    fireEvent.lostPointerCapture(divider(), { pointerId: 2 });
    expect(kept()).toBeNull();
    fireEvent.pointerMove(divider(), { pointerId: 2, clientX: 500 });
    fireEvent.pointerMove(divider(), { pointerId: 1, clientX: 420 });
    fireEvent.lostPointerCapture(divider(), { pointerId: 1 });
    expect(kept()).toBe("410");
  });
});
