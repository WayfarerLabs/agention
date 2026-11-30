import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { holdFocusThroughPresses } from "./held-presses.ts";

let stop: () => void;

beforeEach(() => {
  document.body.innerHTML = `
    <div class="list-pane">
      <input aria-label="Search" />
      <p>Some words</p>
      <button type="button">Mark all read</button>
      <label><input type="checkbox" /> Select all</label>
      <select aria-label="Sort"><option>Priority</option></select>
    </div>
    <article><section class="action-bar"></section><button type="button">Send</button></article>`;
  stop = holdFocusThroughPresses();
});

afterEach(() => {
  stop();
  document.body.innerHTML = "";
});

const field = () => document.querySelector<HTMLInputElement>("input[aria-label='Search']")!;
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((each) => each.textContent === name)!;

// press presses the primary button on an element, reporting whether the page
// held its default, focus moving to it, back.
function press(element: Element, buttonPressed = 0): boolean {
  const down = new MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
    button: buttonPressed,
  });
  element.dispatchEvent(down);
  return down.defaultPrevented;
}

describe("holdFocusThroughPresses", () => {
  it("holds focus in a text field through a press on a control in its pane, then gives the control focus as it is clicked", () => {
    field().focus();
    const mark = button("Mark all read");
    expect(press(mark)).toBe(true);
    expect(document.activeElement).toBe(field());
    let focusedAtClick: Element | null = null;
    mark.addEventListener("click", () => (focusedAtClick = document.activeElement));
    mark.click();
    expect(focusedAtClick).toBe(mark);
  });

  it("gives a label's control focus as the label is clicked", () => {
    field().focus();
    const label = document.querySelector("label")!;
    expect(press(label)).toBe(true);
    label.click();
    expect(document.activeElement).toBe(document.querySelector("input[type='checkbox']"));
  });

  it("leaves alone a press on text, on a pick list, with another button, and in another pane", () => {
    field().focus();
    expect(press(document.querySelector("p")!)).toBe(false);
    expect(press(document.querySelector("select")!)).toBe(false);
    expect(press(button("Mark all read"), 2)).toBe(false);
    expect(press(button("Send"))).toBe(false);
  });

  it("leaves alone a press while no text field has focus, and a click no held press began", () => {
    expect(press(button("Mark all read"))).toBe(false);
    field().focus();
    button("Mark all read").click();
    expect(document.activeElement).toBe(field());
  });
});
