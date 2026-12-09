import { type Ref, useEffect, useMemo, useRef } from "react";
import { IconCheckbox, SetMark } from "../icon-controls.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { enterList, type Rows, stopOf } from "./row-keys.ts";

// What a list's head holds beside its pick lists, as the thread list's and
// the sessions view's do: its buttons, and the checkbox that reverses its
// order. The head is one row of compact controls (icon-controls.tsx), which
// show their words only where it has room for them (styles.css, .list-head).
// A button or a pick list carries a mark while it is set to anything but its
// default.

// HeadButton is a button of the head: its icon, the words it shows where
// there is room, if it has any, and its name, which starts with those words,
// or with what it is called, as speech input hears them, and is its tooltip.
// It carries its mark while marked, or, given a count above none, the count
// in its own words' color, which its name must say: a plain number, never
// the navigation's filled badge, which counts what waits on the operator.
export function HeadButton({
  icon,
  shown,
  name,
  marked = false,
  count = 0,
  button,
  popup,
  onClick,
}: {
  icon: IconName;
  shown?: string | undefined;
  name: string;
  marked?: boolean;
  count?: number;
  button?: Ref<HTMLButtonElement>;
  // The dialog it opens, when it opens one.
  popup?: "dialog";
  onClick: () => void;
}) {
  return (
    <button
      ref={button}
      type="button"
      className="secondary icon-control"
      title={name}
      aria-label={name}
      aria-haspopup={popup}
      onClick={onClick}
    >
      <Icon name={icon} />
      {shown !== undefined && <span className="control-label">{shown}</span>}
      {count > 0 ? (
        <span className="control-count" aria-hidden="true">
          {count}
        </span>
      ) : (
        marked && <SetMark />
      )}
    </button>
  );
}

// What Fold all and Unfold all do, to every header of a list's tree.
export interface WholeFolds {
  foldAll: () => void;
  unfoldAll: () => void;
}

// FoldAllControls are a list's Fold all and Unfold all, last in its head's
// row: buttons of the head's kind showing their icons alone, two chevrons
// pointing together and apart, named in words, which are their tooltips.
// The page's styles fit them to the room the row's other controls leave
// (styles.css, .fold-controls): side by side where it has room for both;
// where it has room for one, the one button turning between them, Fold all
// while any header of the tree is unfolded and Unfold all once every one is
// folded (folded, as everyFolded says), the same element either way, so it
// keeps focus as it turns; and where it has room for neither, both on a line
// of their own beneath it. Both ways are rendered, and the styles show one.
// Each takes effect at once.
export function FoldAllControls({ whole, folded }: { whole: WholeFolds; folded: boolean }) {
  return (
    <div className="fold-controls">
      <div className="fold-pair">
        <HeadButton icon="fold-all" name="Fold all" onClick={whole.foldAll} />
        <HeadButton icon="unfold-all" name="Unfold all" onClick={whole.unfoldAll} />
      </div>
      <div className="fold-one">
        {folded ? (
          <HeadButton icon="unfold-all" name="Unfold all" onClick={whole.unfoldAll} />
        ) : (
          <HeadButton icon="fold-all" name="Fold all" onClick={whole.foldAll} />
        )}
      </div>
    </div>
  );
}

// What a list's head does to give focus back to the list (useBackToList).
export interface BackToList {
  // Puts focus on the list at once, or, while it loads or has no header or
  // row, once it shows.
  leave: () => void;
  // Says the list is loading what its head chose, until it next shows, for
  // a list whose headers can show before its rows do.
  loading: () => void;
  // Puts focus on the list once the list a pick in the head chose shows,
  // should focus still be on the pick list then.
  picked: (from: HTMLElement | null) => void;
  // Settles focus owed, once the list shows what its head chose.
  shown: () => void;
}

// useBackToList gives a list's head the way back to the list (enterList), as
// Escape on its controls and a pick of its order or grouping take it: onto
// the header or row that last held focus in the list's pane, kept as focus
// moves there. A pick, or an Escape while the list has no header or row,
// owes the list focus from the control it was pressed on, which the list
// takes once it next shows (shown), until focus leaves that control; so does
// an Escape while the list says it is loading (loading).
export function useBackToList(rows: Rows): BackToList {
  const last = useRef<HTMLElement>(undefined);
  const owed = useRef<HTMLElement>(undefined);
  const loading = useRef(false);
  useEffect(() => {
    const note = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".list-pane") !== null) {
        last.current = stopOf(target, rows) ?? last.current;
      }
    };
    document.addEventListener("focusin", note);
    return () => document.removeEventListener("focusin", note);
  }, [rows]);
  return useMemo(() => {
    const owe = (from: Element | null) => {
      if (!(from instanceof HTMLElement)) {
        return;
      }
      owed.current = from;
      from.addEventListener(
        "blur",
        () => {
          if (owed.current === from) {
            owed.current = undefined;
          }
        },
        { once: true },
      );
    };
    return {
      leave: () => {
        if (loading.current || !enterList(rows, last.current)) {
          owe(document.activeElement);
        }
      },
      loading: () => {
        loading.current = true;
      },
      picked: owe,
      shown: () => {
        loading.current = false;
        const from = owed.current;
        owed.current = undefined;
        if (from !== undefined && document.activeElement === from) {
          enterList(rows, last.current);
        }
      },
    };
  }, [rows]);
}

// ReverseCheckbox is the checkbox that reverses the list's order, on while
// the order runs against its own direction: an arrow pointing up, beside
// what turning it on gives, the order's reversed direction in words, where
// there is room, as in "Oldest first". Those words are its name, on or off,
// as a checkbox's say what it turns on; whether it is on is the checkbox's
// own state, and the box in its corner shows it, so it carries no mark
// besides.
export function ReverseCheckbox({
  labels,
  reverse,
  onReverse,
}: {
  // The order's direction in words: its own, then reversed.
  labels: readonly [own: string, reversed: string];
  reverse: boolean;
  onReverse: () => void;
}) {
  const reversed = labels[1];
  return (
    <IconCheckbox
      icon="arrow-up"
      shown={reversed}
      name={reversed}
      checked={reverse}
      onChange={onReverse}
    />
  );
}
