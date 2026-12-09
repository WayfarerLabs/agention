import { act, fireEvent } from "@testing-library/react";
import { vi } from "vitest";
import { seenAfter } from "./views/thread/seen.ts";

// The screen for component tests: jsdom lays nothing out, so here an
// IntersectionObserver sees nothing on screen until a test puts an element
// there (show), as a page opened and left alone would show nothing it reads,
// or puts everything there (showAll), as a screen tall enough for all of it,
// and takes an element off it again (hide), as scrolling it away does.

const watchers = new Set<FakeIntersectionObserver>();
const shown = new Set<Element>();
let everything = false;
const hidden = new Set<Element>();
// The root margin of the latest observer made, which a test reads.
let margin = "";

class FakeIntersectionObserver implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin: string;
  readonly thresholds = [0];
  readonly scrollMargin = "0px";
  readonly #callback: IntersectionObserverCallback;
  readonly #targets = new Set<Element>();

  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
    this.#callback = callback;
    this.rootMargin = options.rootMargin ?? "0px";
    margin = this.rootMargin;
    watchers.add(this);
  }

  observe(target: Element): void {
    this.#targets.add(target);
    this.report([target]);
  }

  unobserve(target: Element): void {
    this.#targets.delete(target);
  }

  disconnect(): void {
    this.#targets.clear();
    watchers.delete(this);
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  // report tells the callback where the targets given that it watches are.
  report(targets: readonly Element[]): void {
    const entries = targets
      .filter((target) => this.#targets.has(target))
      .map(
        (target) =>
          ({
            target,
            isIntersecting: (everything || shown.has(target)) && !hidden.has(target),
          }) as unknown as IntersectionObserverEntry,
      );
    if (entries.length > 0) {
      this.#callback(entries, this);
    }
  }
}

globalThis.IntersectionObserver = FakeIntersectionObserver;

// show puts elements on screen.
export function show(...elements: Element[]): void {
  for (const element of elements) {
    shown.add(element);
    hidden.delete(element);
  }
  report(elements);
}

// hide takes elements off screen, though everything else is on it.
export function hide(...elements: Element[]): void {
  for (const element of elements) {
    shown.delete(element);
    hidden.add(element);
  }
  report(elements);
}

// report tells every observer where the elements given are.
function report(elements: Element[]): void {
  act(() => {
    for (const watcher of watchers) {
      watcher.report(elements);
    }
  });
}

// showAll puts everything on screen, whatever shows from now on too.
export function showAll(): void {
  everything = true;
}

// rootMargin is the root margin of the latest observer made.
export const rootMargin = () => margin;

// clearScreen takes everything off screen, between tests.
export function clearScreen(): void {
  shown.clear();
  hidden.clear();
  everything = false;
}

// endOf finds the end marker of a message on the page.
export function endOf(seq: number): Element {
  const marker = document.querySelector(`[data-seen-end="${seq}"]`);
  if (marker === null) {
    throw new Error(`message ${seq} has no end on the page`);
  }
  return marker;
}

// showMessages puts the ends of messages on screen.
export const showMessages = (...seqs: number[]) => show(...seqs.map(endOf));

// see has the operator see messages: their ends come on screen, and a second
// later the operator acts on the page, which reads them (useSeen). The clock
// moves on for that input alone.
export function see(...seqs: number[]): void {
  showMessages(...seqs);
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + seenAfter);
  try {
    fireEvent(window, new Event("pointerdown"));
  } finally {
    clock.mockRestore();
  }
}
