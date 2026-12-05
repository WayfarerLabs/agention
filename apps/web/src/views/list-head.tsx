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

// FoldAllButton is a list's one button folding and unfolding its whole tree,
// of the head's kind, showing its icon alone, named in words, which are its
// tooltip: Fold all, two chevrons pointing together, while any header of the
// tree is unfolded, and once every one is folded (folded, as everyFolded
// says), Unfold all, two chevrons pointing apart. It is in the sessions
// view's head, and in the thread list's row just above its first header,
// since its head has no room. It takes effect at once, and stays the one
// button as it turns, so it keeps focus.
export function FoldAllButton({ whole, folded }: { whole: WholeFolds; folded: boolean }) {
  return folded ? (
    <HeadButton icon="unfold-all" name="Unfold all" onClick={whole.unfoldAll} />
  ) : (
    <HeadButton icon="fold-all" name="Fold all" onClick={whole.foldAll} />
  );
}

// What a list's head does to give focus back to the list (useBackToList).
export interface BackToList {
  // Puts focus on the list at once, or, while it has no header or row, as
  // while it loads, once it shows.
  leave: () => void;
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
// takes once it next shows (shown), until focus leaves that control.
export function useBackToList(rows: Rows): BackToList {
  const last = useRef<HTMLElement>(undefined);
  const owed = useRef<HTMLElement>(undefined);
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
        if (!enterList(rows, last.current)) {
          owe(document.activeElement);
        }
      },
      picked: owe,
      shown: () => {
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
