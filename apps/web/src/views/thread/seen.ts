import { type RefCallback, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useKeptDraftShown } from "../sessions/KeptDraftNotice.tsx";

// Reading means seen: a message counts as read once the operator has had a
// real chance to see it. Its end has been on screen for about a second while
// the page was visible and focused, with no modal dialog over it, and the
// operator's own input on the page reached it there: scrolling, tapping,
// clicking, or typing. A message taller than the screen counts once its end
// has been on screen. Merely sitting on screen is not enough, so opening the
// thread, the page's own jumps, and messages that arrive or are shown read
// nothing until the operator acts while they are there. The read mark
// advances through the unbroken run of seen messages after it, so a message
// never on screen stops it, but for the operator's own, which are never
// unread to them, so the run steps over them.

// How long a message's end stays on screen before it counts as seen, in
// milliseconds.
export const seenAfter = 1_000;
// How long after an input a message already on the page still counts as
// reached when its end comes on screen, in milliseconds: a wheel turn or a
// key fires before the page moves, so the scroll it starts brings messages on
// screen after it.
export const inputReach = 500;

// The input that counts as the operator's own. A scroll does not, since the
// page scrolls itself on a jump, a focus move, or new content.
const inputEvents = ["wheel", "touchstart", "touchmove", "keydown", "pointerdown"] as const;

interface Marker {
  onScreen: boolean;
  // When its current stretch on screen while the page had attention began.
  since: number | undefined;
  // Whether input reached it in that stretch.
  reached: boolean;
  // Until when the last input reaches it as it comes on screen.
  reachUntil: number | undefined;
  seen: boolean;
}

// SeenTracker keeps, for each message's end marker on the page, whether it
// has been seen, given the times of what happens to it.
export class SeenTracker {
  readonly #markers = new Map<number, Marker>();
  #attending = false;

  // present notes a marker joining the page.
  present(seq: number): void {
    if (!this.#markers.has(seq)) {
      this.#markers.set(seq, {
        onScreen: false,
        since: undefined,
        reached: false,
        reachUntil: undefined,
        seen: false,
      });
    }
  }

  // gone notes a marker leaving the page; a seen message stays seen.
  gone(seq: number): void {
    const marker = this.#markers.get(seq);
    if (marker !== undefined && !marker.seen) {
      this.#markers.delete(seq);
    }
  }

  onScreen(seq: number, on: boolean, at: number): void {
    const marker = this.#markers.get(seq);
    if (marker === undefined || marker.onScreen === on) {
      return;
    }
    marker.onScreen = on;
    if (on && this.#attending) {
      this.#begin(marker, at);
    } else {
      marker.since = undefined;
      marker.reached = false;
    }
  }

  // attention notes the page becoming visible and focused, or ceasing to be.
  attention(attending: boolean, at: number): void {
    if (attending === this.#attending) {
      return;
    }
    this.#attending = attending;
    for (const marker of this.#markers.values()) {
      if (attending && marker.onScreen) {
        this.#begin(marker, at);
      } else {
        marker.since = undefined;
        marker.reached = false;
      }
    }
  }

  input(at: number): void {
    for (const marker of this.#markers.values()) {
      marker.reachUntil = at + inputReach;
      if (marker.since !== undefined) {
        marker.reached = true;
        this.#judge(marker, at);
      }
    }
  }

  // due says when a message next becomes seen without more input, if one
  // will.
  due(): number | undefined {
    let due: number | undefined;
    for (const marker of this.#markers.values()) {
      if (!marker.seen && marker.reached && marker.since !== undefined) {
        const at = marker.since + seenAfter;
        due = due === undefined ? at : Math.min(due, at);
      }
    }
    return due;
  }

  tick(at: number): void {
    for (const marker of this.#markers.values()) {
      this.#judge(marker, at);
    }
  }

  // seenThrough gives the end of the unbroken run of seen messages after
  // after, among those listed, stepping over the operator's own (own), or
  // undefined when the next is not seen.
  seenThrough(
    after: number,
    listed: readonly number[],
    own: ReadonlySet<number> = new Set(),
  ): number | undefined {
    const shown = new Set(listed);
    let through: number | undefined;
    for (
      let seq = after + 1;
      shown.has(seq) && (own.has(seq) || this.#markers.get(seq)?.seen === true);
      seq += 1
    ) {
      through = seq;
    }
    return through;
  }

  // seenBy gives the furthest seen message at or before after, among those
  // listed, or undefined when none is.
  seenBy(after: number, listed: readonly number[]): number | undefined {
    let by: number | undefined;
    for (const seq of listed) {
      if (seq <= after && this.#markers.get(seq)?.seen === true && (by === undefined || seq > by)) {
        by = seq;
      }
    }
    return by;
  }

  // reach gives how far the run of seen messages after after reaches, or,
  // with none seen past it, the furthest seen at or before it: a mark that
  // already covers it, which a reader records as read so that, should the
  // mark go back, it never reads those messages again.
  reach(
    after: number,
    listed: readonly number[],
    own: ReadonlySet<number> = new Set(),
  ): number | undefined {
    return this.seenThrough(after, listed, own) ?? this.seenBy(after, listed);
  }

  #begin(marker: Marker, at: number): void {
    marker.since = at;
    marker.reached = marker.reachUntil !== undefined && at <= marker.reachUntil;
  }

  #judge(marker: Marker, at: number): void {
    if (marker.reached && marker.since !== undefined && at - marker.since >= seenAfter) {
      marker.seen = true;
    }
  }
}

// The data attribute naming the message a marker ends.
const markerKey = "seenEnd";

// The edge of the screen a bar stuck there hides, in pixels: its height
// while it sticks, as the thread's bar floating at the foot of the page does,
// and the banner at the top, and nothing while it rests in its place.
function hiddenBy(bar: HTMLElement | null): number {
  return bar !== null && getComputedStyle(bar).position === "sticky" ? bar.offsetHeight : 0;
}

// The bottom of the screen what floats above the bars there hides, as the
// kept draft's notice and the Send strip do, in pixels: from its top to the
// foot of the layout viewport the observer watches.
function coveredBy(floating: HTMLElement | null): number {
  return floating === null
    ? 0
    : Math.max(0, document.documentElement.clientHeight - floating.getBoundingClientRect().top);
}

// modal says whether a modal dialog, such as a sheet or the diagram viewer,
// lies over the page; every dialog here opens modal (showModal).
const modal = () => document.querySelector("dialog[open]") !== null;

// attending says whether the page is visible and focused, with no modal
// dialog over it, since what the operator does in one is not attention to
// the messages beneath.
const attending = () => document.visibilityState === "visible" && document.hasFocus() && !modal();

// How much of the screen what stays over the thread's page hides, in pixels:
// at its top, the banner; at its foot, everything floating there (bottom),
// and the thread's bar alone (bar).
export interface ScreenEdges {
  top: number;
  bottom: number;
  bar: number;
}

// useScreenEdges measures what the thread's page leaves out of the screen:
// the banner stuck at its top (App.tsx, Frame), and at its foot the bar
// floating there, the Send strip above it while it shows (SendStrip.tsx), and
// the kept draft's notice (KeptDraftNotice.tsx). It measures again as any
// changes height, or rests or sticks again: the bar while a text field has
// focus, and both on a short screen; and as the notice comes and goes, or
// moves with the heights of the bars beneath it, which the root's style
// holds. The strip is hidden while it does not show, which changes its
// height too; it is a new element each time the composer opens afresh, so
// it is measured by the element, not a ref that would keep the first.
export function useScreenEdges(
  bar: RefObject<HTMLElement | null>,
  strip: HTMLElement | null,
): ScreenEdges {
  const noticeShown = useKeptDraftShown();
  const [hidden, setHidden] = useState({ top: 0, bottom: 0, bar: 0 });
  useEffect(() => {
    const banner = document.querySelector<HTMLElement>("header.banner");
    const notice = noticeShown ? document.querySelector<HTMLElement>(".notice.kept-draft") : null;
    const measure = () => {
      const top = hiddenBy(banner);
      const byBar = hiddenBy(bar.current);
      const shownStrip = strip?.hidden === false ? strip : null;
      const bottom = Math.max(byBar, coveredBy(notice), coveredBy(shownStrip));
      setHidden((was) =>
        was.top === top && was.bottom === bottom && was.bar === byBar
          ? was
          : { top, bottom, bar: byBar },
      );
    };
    // Focus moves before the bar changes, so it measures once it has.
    let waiting: number | undefined;
    const later = () => {
      window.clearTimeout(waiting);
      waiting = window.setTimeout(measure, 0);
    };
    measure();
    const resizing =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    for (const each of [banner, bar.current, strip, notice]) {
      if (each !== null) {
        resizing?.observe(each);
      }
    }
    const short = window.matchMedia("(max-height: 30rem)");
    document.addEventListener("focusin", later);
    document.addEventListener("focusout", later);
    short.addEventListener?.("change", measure);
    // The bars' heights, on the root's style, place the notice above them.
    const restyled = notice === null ? undefined : new MutationObserver(measure);
    restyled?.observe(document.documentElement, { attributeFilter: ["style"] });
    return () => {
      window.clearTimeout(waiting);
      resizing?.disconnect();
      document.removeEventListener("focusin", later);
      document.removeEventListener("focusout", later);
      short.removeEventListener?.("change", measure);
      restyled?.disconnect();
    };
  }, [bar, strip, noticeShown]);
  return hidden;
}

// useSeen watches the end of each message the page lists, by the markers it
// gives each (endOf), and answers how far the run of messages seen after
// after reaches, stepping over the operator's own (own), or with none past it
// the furthest seen at or before it (SeenTracker.reach): as the page last
// rendered (through), and as it stands at once (now), for a page that goes
// before it renders again. hidden is how much of the screen's top and foot
// what stays there hides (useScreenEdges), which the screen leaves out.
export function useSeen(
  listed: readonly number[],
  own: readonly number[],
  after: number,
  hidden: { top: number; bottom: number },
): {
  through: number | undefined;
  now: () => number | undefined;
  endOf: (seq: number) => RefCallback<HTMLElement>;
} {
  const [tracker] = useState(() => new SeenTracker());
  const elements = useRef(new Map<number, HTMLElement>());
  const observer = useRef<IntersectionObserver>(undefined);
  const [through, setThrough] = useState<number | undefined>(undefined);
  const latest = useRef({ listed, own: new Set(own), after });
  latest.current = { listed, own: new Set(own), after };
  const timer = useRef<number>(undefined);
  const mounted = useRef(true);

  // update looks again at how far the run reaches, and arms the timer for
  // the next message to become seen, while the page is open.
  const update = useCallback(() => {
    window.clearTimeout(timer.current);
    if (!mounted.current) {
      return;
    }
    const due = tracker.due();
    if (due !== undefined) {
      timer.current = window.setTimeout(
        () => {
          tracker.tick(Date.now());
          update();
        },
        Math.max(0, due - Date.now()),
      );
    }
    setThrough(tracker.reach(latest.current.after, latest.current.listed, latest.current.own));
  }, [tracker]);
  // The page lists its messages anew each render; it looks again only when
  // they change.
  const listedKey = listed.join(" ");
  const ownKey = own.join(" ");
  useEffect(() => update(), [listedKey, ownKey, after, update]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);
  const now = useCallback(() => {
    tracker.tick(Date.now());
    return tracker.reach(latest.current.after, latest.current.listed, latest.current.own);
  }, [tracker]);

  const { top, bottom } = hidden;
  // One observer watches every marker, made again when the screen changes;
  // a marker that stays on screen keeps its stretch.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      return;
    }
    const watching = new IntersectionObserver(
      (entries) => {
        const at = Date.now();
        for (const entry of entries) {
          const seq = Number((entry.target as HTMLElement).dataset[markerKey]);
          tracker.onScreen(seq, entry.isIntersecting, at);
        }
        update();
      },
      { rootMargin: `-${top}px 0px -${bottom}px 0px` },
    );
    observer.current = watching;
    for (const element of elements.current.values()) {
      watching.observe(element);
    }
    return () => {
      watching.disconnect();
      observer.current = undefined;
    };
  }, [top, bottom, tracker, update]);

  // Attention and the operator's own input.
  useEffect(() => {
    const look = () => {
      tracker.attention(attending(), Date.now());
      update();
    };
    // Input in a modal dialog, the one that closes it included, is not on
    // the page.
    const input = () => {
      if (modal()) {
        return;
      }
      tracker.input(Date.now());
      update();
    };
    look();
    // A dialog opening or closing, or going with what holds it, changes the
    // attention without a focus or visibility event.
    let covered = modal();
    const dialogs = new MutationObserver(() => {
      if (modal() !== covered) {
        covered = !covered;
        look();
      }
    });
    dialogs.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ["open"],
    });
    const options = { capture: true, passive: true };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    window.addEventListener("blur", look);
    for (const name of inputEvents) {
      window.addEventListener(name, input, options);
    }
    return () => {
      dialogs.disconnect();
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
      window.removeEventListener("blur", look);
      for (const name of inputEvents) {
        window.removeEventListener(name, input, options);
      }
    };
  }, [tracker, update]);

  // Each message's marker, by a callback that stays the same for it.
  const callbacks = useRef(new Map<number, RefCallback<HTMLElement>>());
  const endOf = useCallback(
    (seq: number): RefCallback<HTMLElement> => {
      let callback = callbacks.current.get(seq);
      if (callback === undefined) {
        callback = (element) => {
          const before = elements.current.get(seq);
          if (before !== undefined) {
            observer.current?.unobserve(before);
            elements.current.delete(seq);
            tracker.gone(seq);
          }
          if (element !== null) {
            element.dataset[markerKey] = String(seq);
            elements.current.set(seq, element);
            tracker.present(seq);
            observer.current?.observe(element);
          }
        };
        callbacks.current.set(seq, callback);
      }
      return callback;
    },
    [tracker],
  );
  return { through, now, endOf };
}
