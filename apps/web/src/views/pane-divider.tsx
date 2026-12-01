import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { forget, keep, read } from "../storage.ts";

// The divider between a tab's two panes side by side (side-by-side.tsx),
// which the operator drags, or moves with the keys of a window splitter, to
// give the list more or less of the window's width: the arrow keys by a
// step, Home to the list's narrowest and End to its widest. A double-click
// or Enter returns it to the default. This browser keeps the width chosen,
// one width for every tab's list, since each is the same pane, a list of
// rows beside what is open from it. The stylesheet lays the width out, within
// both panes' minimums at every window width, and the default while none is
// kept (styles.css, .side-by-side); the divider measures where that put it,
// and reads the minimums from the layout.

// The key this browser keeps the list's width under, in CSS pixels.
export const listWidthKey = "agention.list-width";

// readListWidth reads the width kept, if any. What is not a positive number
// of pixels, a value another release or the operator left, counts as none.
export function readListWidth(): number | undefined {
  const value = Number(read(listWidthKey));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

// The list's width chosen, if any, as the style that lays it out.
export const listWidthStyle = (width: number | undefined): CSSProperties | undefined =>
  width === undefined ? undefined : ({ "--list-width": `${width}px` } as CSSProperties);

// The list's width kept in this browser, if any, and ways to show another
// while it is chosen and to keep one, or the default, forgetting the width.
export interface ListWidth {
  width: number | undefined;
  show: (width: number) => void;
  keep: (width: number | undefined) => void;
}

export function useListWidth(): ListWidth {
  const [width, setWidth] = useState(readListWidth);
  return {
    width,
    show: (next) => setWidth(Math.round(next)),
    keep: (next) => {
      if (next === undefined) {
        forget(listWidthKey);
        setWidth(undefined);
      } else {
        const rounded = Math.round(next);
        keep(listWidthKey, String(rounded));
        setWidth(rounded);
      }
    },
  };
}

// Where the divider stands, as the list's width, and the bounds of that
// width at the layout's width: from the list's minimum to what leaves what
// is open its own; the layout's width; and how far an arrow key moves it, a
// rem; all in pixels.
interface Span {
  now: number;
  min: number;
  max: number;
  whole: number;
  step: number;
}

const sameSpan = (one: Span, other: Span): boolean =>
  one.now === other.now &&
  one.min === other.min &&
  one.max === other.max &&
  one.whole === other.whole &&
  one.step === other.step;

// lengthOf lays out a length the stylesheet sets on the layout as a custom
// property, giving it in pixels whatever length units it was written in
// (not a percentage, which the probe would take of another box): a probe
// as wide as the property, out of the layout's flow and unseen, measured
// and taken away at once.
function lengthOf(layout: HTMLElement, property: string): number {
  const probe = document.createElement("div");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.width = `var(${property})`;
  layout.append(probe);
  const { width } = probe.getBoundingClientRect();
  probe.remove();
  return width;
}

// measure measures a divider within its layout, the element holding it,
// whose minimums the stylesheet sets.
function measure(divider: HTMLElement): Span {
  const layout = divider.parentElement ?? divider;
  const box = layout.getBoundingClientRect();
  const at = divider.getBoundingClientRect();
  const min = lengthOf(layout, "--list-minimum");
  return {
    now: at.left - box.left,
    min,
    max: Math.max(min, box.width - at.width - lengthOf(layout, "--open-minimum")),
    whole: box.width,
    step: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  };
}

// clampWidth brings a width within a span's bounds.
const clampWidth = (width: number, { min, max }: Span): number =>
  Math.min(max, Math.max(min, width));

// Where each key that moves the divider moves it, within the bounds.
const keyMoves = new Map<string, (at: Span) => number>([
  ["ArrowLeft", (at) => at.now - at.step],
  ["ArrowRight", (at) => at.now + at.step],
  ["Home", (at) => at.min],
  ["End", (at) => at.max],
]);

// PaneDivider is the divider between the panes of the layout holding it,
// named label, which sets the list's width. It measures itself as it moves
// and as the layout's width changes, so it reports where it stands within
// the bounds of the moment, and says it as the list's share of the layout.
export function PaneDivider({
  list,
  label,
  width,
}: {
  // The id of the list's pane, which it sizes.
  list: string;
  label: string;
  // The list's width, which it shows and keeps.
  width: ListWidth;
}) {
  const divider = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState<Span>();
  // The drag under way: its pointer, where it started, the width there and
  // since, and the bounds as it started, which hold while it lasts.
  const drag = useRef<{ pointer: number; x: number; from: number; at: Span; to?: number }>(
    undefined,
  );
  const spanNow = () => (divider.current === null ? undefined : measure(divider.current));

  useLayoutEffect(() => {
    const self = divider.current;
    const shown = self?.parentElement;
    if (self === null || shown === null || shown === undefined) {
      return;
    }
    const update = () => {
      const next = measure(self);
      setSpan((was) => (was !== undefined && sameSpan(was, next) ? was : next));
    };
    update();
    const resized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update);
    resized?.observe(shown);
    return () => resized?.disconnect();
  }, [width.width]);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    const at = spanNow();
    // A drag has one pointer: a second finger leaves the first its drag.
    if (event.button !== 0 || at === undefined || drag.current !== undefined) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, x: event.clientX, from: at.now, at };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const under = drag.current;
    if (under?.pointer !== event.pointerId) {
      return;
    }
    under.to = clampWidth(under.from + event.clientX - under.x, under.at);
    width.show(under.to);
  };
  // A drag ends as its pointer lets go, or is taken away, keeping where it
  // left the divider; a press that moved nothing keeps nothing.
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer !== event.pointerId) {
      return;
    }
    const to = drag.current.to;
    drag.current = undefined;
    if (to !== undefined) {
      width.keep(to);
    }
  };
  const press = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = spanNow();
    // A key with a modifier is the browser's, such as Alt and the left
    // arrow going back.
    if (at === undefined || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const moved = keyMoves.get(event.key);
    if (moved !== undefined) {
      event.preventDefault();
      width.keep(clampWidth(moved(at), at));
    } else if (event.key === "Enter") {
      event.preventDefault();
      width.keep(undefined);
    }
  };

  return (
    <div
      ref={divider}
      className="pane-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={list}
      aria-valuenow={span === undefined ? undefined : Math.round(span.now)}
      aria-valuemin={span === undefined ? undefined : Math.round(span.min)}
      aria-valuemax={span === undefined ? undefined : Math.round(span.max)}
      aria-valuetext={
        span === undefined || span.whole <= 0
          ? undefined
          : `${Math.round((span.now / span.whole) * 100)} percent`
      }
      tabIndex={0}
      onPointerDown={start}
      onPointerMove={move}
      onLostPointerCapture={end}
      onKeyDown={press}
      onDoubleClick={() => width.keep(undefined)}
    />
  );
}
