import {
  createContext,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ErrorBoundary, PageFailed } from "../boundary.tsx";
import { focusLanding } from "../components.tsx";
import { ShortcutArea } from "../keyboard.tsx";
import { useMedia } from "../media.ts";
import { followNavigation, useLocation } from "../router.tsx";
import { listWidthStyle, PaneDivider, useListWidth } from "./pane-divider.tsx";

// A tab's list and what is open from it, side by side at a desktop's width
// and one at a time on a narrower screen, as on a phone: the Threads tab's
// thread list and thread (Threads.tsx), and the Sessions tab's rows and
// session (Sessions.tsx).

// At a desktop's width a tab shows its list and what is open side by side,
// on the list's address and on each opened thing's alike. 64rem is 1024px at
// the browser's default text size, the narrowest common desktop width: there
// a list pane of at least 20rem, about as wide as a phone shows the list,
// fits beside a pane of at least 36rem, a comfortable reading width, with
// the page's padding and the gap between (styles.css, .side-by-side). Like
// the 40rem at which the banner's tabs join its row, it is in rem, so larger
// text brings back one pane at a time before either grows cramped. The width
// is read in the script, not in CSS alone, since it decides what is shown:
// one at a time, the list is hidden while something is open.
const sideBySideQuery = "(min-width: 64rem)";

// useSideBySide says whether the window is wide enough for both panes.
export const useSideBySide = (): boolean => useMedia(sideBySideQuery);

// Where a list stands in its tab's panes, which keep it mounted while things
// open and close from it: sideBySide, whether it stands beside what is open,
// at a desktop's width; open, the address of what is open from it; left,
// once nothing is, the address of what was last open, so going back to the
// list lands on that one's row; and hidden, whether it is hidden behind what
// is open, as one at a time it is while anything is.
export interface ListPlace {
  sideBySide: boolean;
  open: string | undefined;
  left: string | undefined;
  hidden: boolean;
}

// The context's default, which no list reads, since the panes always give
// it a place: a list alone, with nothing open from it.
const alone: ListPlace = { sideBySide: false, open: undefined, left: undefined, hidden: false };

export const ListPlace = createContext<ListPlace>(alone);

// landFrom moves focus to where a navigation lands on the page holding an
// element, as a row does when what it opens is open beside it already.
export function landFrom(element: Element | null): void {
  const page = element?.closest("main");
  if (page !== null && page !== undefined) {
    focusLanding(page);
  }
}

// Panes is a tab's two panes, on the list's address and on each opened
// thing's: the list's pane, then the pane of what is open, which is in the
// same place at every width, so crossing the breakpoint keeps it as it is,
// with what it holds and focus. The list's pane stays mounted, with its
// filters, folds, loaded pages, and selection, while things open and close
// from it (ListPlace): side by side beside them, and one at a time hidden
// behind them, out of reach of focus, assistive technology, and its
// shortcuts (keyboard.tsx), and back where the page was scrolled in it once
// it shows again (useListScrollKept). The other pane mounts afresh for each
// address, holding what the caller gives it while nothing is open; each pane
// is named, the area of its shortcuts, and fails on its own. A navigation to
// something lands in its pane, as on a phone in the page's content, and one
// back to the list on the row of what it left (focusLanding). Clicking
// within a pane gives it focus, so a key both bind acts where the operator
// is. Side by side, a divider between the panes sets the list's width
// (pane-divider.tsx).
export function Panes({
  sideBySide,
  open,
  list,
  detail,
}: {
  sideBySide: boolean;
  // The address of what is open, if anything is.
  open: string | undefined;
  // Each pane's name, side by side, and what it holds: the detail's while
  // nothing is open is shown side by side alone.
  list: { label: string; content: ReactNode };
  detail: { label: string; content: ReactNode };
}) {
  // What was last open, whose row going back to the list lands on.
  const [last, setLast] = useState<string>();
  if (open !== undefined && open !== last) {
    setLast(open);
  }
  const left = open === undefined ? last : undefined;
  const hidden = !sideBySide && open !== undefined;
  const place = useMemo(
    () => ({ sideBySide, open, left, hidden }),
    [sideBySide, open, left, hidden],
  );
  const layout = useRef<HTMLDivElement>(null);
  const listPane = useRef<HTMLElement>(null);
  const detailPane = useRef<HTMLElement>(null);
  const listId = useId();
  const listWidth = useListWidth();
  useFocusKept(sideBySide, layout);
  usePaneTop(sideBySide, listPane);
  useListScrollKept(sideBySide, hidden);
  useSheetsClosedHidden(hidden, listPane);
  // A pane's own name and focus, side by side alone.
  const pane = (name: string) => (sideBySide ? { "aria-label": name, tabIndex: -1 } : {});
  return (
    <div
      ref={layout}
      className={sideBySide ? "side-by-side" : undefined}
      style={sideBySide ? listWidthStyle(listWidth.width) : undefined}
    >
      <section
        ref={listPane}
        id={listId}
        className="list-pane"
        hidden={hidden}
        {...pane(list.label)}
      >
        <ShortcutArea.Provider value={listPane}>
          <ListPlace.Provider value={place}>
            {/* A list that fails to render leaves the other pane
                standing. */}
            <ErrorBoundary fallback={<PageFailed />}>{list.content}</ErrorBoundary>
          </ListPlace.Provider>
        </ShortcutArea.Provider>
      </section>
      {sideBySide && <PaneDivider list={listId} label={`${list.label} width`} width={listWidth} />}
      {(sideBySide || open !== undefined) && (
        <section
          ref={detailPane}
          key={open ?? ""}
          {...pane(detail.label)}
          data-landing={sideBySide && open !== undefined ? "" : undefined}
        >
          <ShortcutArea.Provider value={detailPane}>
            {/* What is open leaves the list standing when it fails to
                render, and another starts afresh. */}
            <ErrorBoundary fallback={<PageFailed />}>{detail.content}</ErrorBoundary>
          </ShortcutArea.Provider>
        </section>
      )}
    </div>
  );
}

// useFocusKept moves focus to where a navigation lands when crossing the
// breakpoint took away what held it: the list's pane, which one at a time is
// hidden while something is open, or a pane itself, which one at a time
// takes no focus.
function useFocusKept(sideBySide: boolean, layout: RefObject<HTMLElement | null>): void {
  const was = useRef(sideBySide);
  useLayoutEffect(() => {
    if (was.current === sideBySide) {
      return;
    }
    was.current = sideBySide;
    const page = layout.current?.closest("main");
    const focus = document.activeElement;
    const lost =
      focus === null ||
      focus === document.body ||
      focus.parentElement === layout.current ||
      focus.closest("[hidden]") !== null;
    if (page !== null && page !== undefined && lost) {
      focusLanding(page);
    }
  }, [sideBySide, layout]);
}

// useListScrollKept keeps, one at a time, where the page was scrolled in the
// list while something opened from it is shown in its place: the window
// scrolls the list then, and what is open scrolls the same window. While
// the list shows alone, each navigation notes the page's scroll and the
// list's address as it is announced, before the page follows it, so the
// note is exact as the list hides, as the browser's own for Back is. As the
// list shows again on that address, still mounted as it was, the page goes
// back to that scroll before the browser paints, and before the shell lands
// focus on the row of what was left (focusLanding), which is then where it
// was. Side by side, the window scrolls what is open beside the list, and
// the list's own pane keeps its scroll, so nothing is noted there, and a note
// made one at a time stays for the list's return once the window narrows
// again.
function useListScrollKept(sideBySide: boolean, hidden: boolean): void {
  const { pathname, search } = useLocation();
  const address = pathname + search;
  const kept = useRef<{ at: string; top: number }>(undefined);
  const wasHidden = useRef(hidden);
  useLayoutEffect(() => {
    const returned = wasHidden.current && !hidden;
    wasHidden.current = hidden;
    if (sideBySide || hidden) {
      return;
    }
    if (returned && kept.current?.at === address) {
      window.scrollTo(0, kept.current.top);
    }
    return followNavigation(() => {
      kept.current = { at: address, top: window.scrollY };
    });
  }, [sideBySide, hidden, address]);
}

// useSheetsClosedHidden closes the sheets open over the page from the list as
// it hides, as unmounting it did: a dialog left open in it would stay modal
// while hidden, keeping the page's shortcuts from acting (keyboard.tsx), and
// show again as the list did. Each sheet's own close handler follows.
function useSheetsClosedHidden(hidden: boolean, pane: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    if (hidden) {
      pane.current?.querySelectorAll("dialog[open]").forEach((sheet) => {
        if (sheet instanceof HTMLDialogElement) {
          sheet.close();
        }
      });
    }
  }, [hidden, pane]);
}

// The list's pane's property holding how far below the top of the screen
// the pane starts, which its height leaves out (styles.css, .side-by-side).
const paneTop = "--pane-top";

// usePaneTop sets, side by side, how far below the top of the screen the
// list's pane starts, which its height leaves out so the pane, and the bar
// at its foot, stay within the screen: below the banner, and below what else
// stands above it until the page scrolls that away. It measures again as the
// page scrolls, as the window resizes and as what stands above the page's
// content, such as the banner, or above the pane within it, such as a notice,
// changes in height.
function usePaneTop(sideBySide: boolean, pane: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const shown = pane.current;
    if (!sideBySide || shown === null) {
      return;
    }
    let frame: number | undefined;
    const measure = () => {
      frame = undefined;
      // The pane sticks beneath the banner, so its top is where it starts
      // until the page scrolls past it, and the banner's foot after.
      const top = Math.max(0, shown.getBoundingClientRect().top);
      shown.style.setProperty(paneTop, `${top}px`);
    };
    const soon = () => {
      frame ??= requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", soon, { passive: true });
    window.addEventListener("resize", soon);
    const above = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(soon);
    // What stands above the pane: what precedes the page's content, as the
    // banner does, and what precedes the pane within it, as a notice at the
    // top of the page's content does.
    const page = shown.closest("main");
    for (
      let before = page?.previousElementSibling;
      before;
      before = before.previousElementSibling
    ) {
      above?.observe(before);
    }
    for (let within: Element | null = shown; within !== null && within !== page;) {
      for (
        let before = within.previousElementSibling;
        before;
        before = before.previousElementSibling
      ) {
        above?.observe(before);
      }
      within = within.parentElement;
    }
    return () => {
      above?.disconnect();
      window.removeEventListener("scroll", soon);
      window.removeEventListener("resize", soon);
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
      shown.style.removeProperty(paneTop);
    };
  }, [sideBySide, pane]);
}
