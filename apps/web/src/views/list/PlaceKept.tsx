import { Component, type ReactNode, type RefObject } from "react";

// scrollerOf finds what scrolls an element into view: the nearest element
// holding it that scrolls, as the list's pane does beside a thread, or the
// page itself (null) as when the list stands alone.
export function scrollerOf(element: Element): Element | null {
  for (let holder = element.parentElement; holder !== null; holder = holder.parentElement) {
    const { overflowY } = getComputedStyle(holder);
    if (overflowY === "auto" || overflowY === "scroll") {
      return holder;
    }
  }
  return null;
}

// What can hold the list's place: each thread's row and what a session
// shows besides its rows and topics, as Loading and Show more
// (SessionThreads.tsx), with the flat list's Show more, on screen even in
// part, as the browser's own anchoring takes them; and each fold of a
// grouped list by its top, where its header stands unless stuck to the top
// (Fold.tsx), only once that top is on screen, below the header of any fold
// holding it, which sticks over it otherwise. What holds others, a fold or
// a session's rows, holds nothing while it starts above what shows, since
// what it holds can grow there without moving its top.
const leaves = "a.thread-link[data-thread], .session-threads > :not(ul, section), button.more";
const folds = "section.group, section.subgroup";

// Where each holder on screen stood, and the list's top, on screen; and
// what scrolls them.
interface Kept {
  tops: Map<Element, number>;
  listTop: number;
  scroller: Element | null;
}

// stuckAbove gives the foot of the header of the outer fold holding a fold
// or a leaf, the one header that sticks, or else nothing.
const stuckAbove = (held: Element) =>
  held.parentElement
    ?.closest("section.group")
    ?.querySelector(":scope > .fold-head")
    ?.getBoundingClientRect().bottom ?? Number.NEGATIVE_INFINITY;

// continues says whether a leaf's session reaches below the foot of the
// stuck header covering it. A leaf wholly behind that header holds only
// then, as the row above a Show more shown there does.
const continues = (leaf: Element, foot: number) => {
  const all = leaf.closest(".session-threads")?.querySelectorAll(leaves);
  return (all?.[all.length - 1]?.getBoundingClientRect().bottom ?? foot) > foot;
};

// noted notes where the holders on screen stand, unless the list is scrolled
// to its top, where what arrives shows, as the browser has it. One pane at a
// time the page scrolls, under the banner stuck above it, whose height the
// page's scroll padding carries (styles.css), so what shows starts below
// it. A list hidden behind a thread one at a time has no boxes, so nothing
// in it is noted.
function noted(list: HTMLElement | null): Kept | undefined {
  if (list === null) {
    return undefined;
  }
  const scroller = scrollerOf(list);
  if ((scroller?.scrollTop ?? window.scrollY) < 0.5) {
    return undefined;
  }
  const screen = scroller?.getBoundingClientRect() ?? {
    top: Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0,
    bottom: window.innerHeight,
  };
  const tops = new Map<Element, number>();
  // In the page's order, which runs down the screen, so those past its
  // bottom end the search.
  for (const holder of list.querySelectorAll(`${leaves}, ${folds}`)) {
    const { top, bottom, width, height } = holder.getBoundingClientRect();
    if (top >= screen.bottom) {
      break;
    }
    const foot = stuckAbove(holder);
    const shown = holder.matches(folds)
      ? top >= Math.max(screen.top, foot)
      : bottom > screen.top && (bottom > foot || continues(holder, foot));
    if (shown && width > 0 && height > 0) {
      tops.set(holder, top);
    }
  }
  return { tops, listTop: list.getBoundingClientRect().top, scroller };
}

// PlaceKept keeps what is on screen of the list within where it stands as
// the list's threads change (by), as a refresh brings them, rendered beside
// them so it updates in the commit that changes them. The browser's scroll
// anchoring keeps the place as content is added or removed above what is on
// screen, but not as a thread or a session rises past it: React moves a
// keyed item up a list by moving every item it passes, what is on screen
// among them, and the browser's anchor does not survive its element being
// moved. getSnapshotBeforeUpdate, the one hook that reads the page before
// React changes it, notes where each holder on screen stands, and the
// update scrolls the one that moved least within the list back to where it
// stood. Within the list, not on screen: where the browser's anchor
// survives on a session rising from the top of the screen, it follows that
// session, which on screen then moves least. The rows a rising session
// leaves behind, or a header as its rows load beneath it, move not at all
// within the list, so they hold; what moved as one, as when rows arrive
// above the screen, moved the least alike. One no longer listed counts for
// nothing, and less than half a pixel is no move. At the list's top, as the
// browser does, it keeps nothing, so what arrives there shows.
export class PlaceKept extends Component<
  { by: unknown; within: RefObject<HTMLElement | null> },
  object,
  Kept | null
> {
  // React wants null, not undefined, for no snapshot.
  override getSnapshotBeforeUpdate(previous: Readonly<{ by: unknown }>): Kept | null {
    return previous.by === this.props.by ? null : (noted(this.props.within.current) ?? null);
  }

  override componentDidUpdate(_props: unknown, _state: unknown, kept: Kept | null): void {
    const list = this.props.within.current;
    // Crossing the width where the panes stand side by side in the same
    // commit changes what scrolls the list, which leaves nothing to compare.
    if (kept === null || list === null || scrollerOf(list) !== kept.scroller) {
      return;
    }
    const listMoved = list.getBoundingClientRect().top - kept.listTop;
    let least: { inList: number; onScreen: number } | undefined;
    // What went from the list, or is hidden, has no box, and counts for
    // nothing.
    for (const [holder, stood] of kept.tops) {
      const { top, width, height } = holder.getBoundingClientRect();
      if (width > 0 && height > 0) {
        const inList = top - stood - listMoved;
        if (least === undefined || Math.abs(inList) < Math.abs(least.inList)) {
          least = { inList, onScreen: top - stood };
        }
      }
    }
    if (least !== undefined && Math.abs(least.onScreen) >= 0.5) {
      (kept.scroller ?? window).scrollBy(0, least.onScreen);
    }
  }

  override render(): ReactNode {
    return null;
  }
}
