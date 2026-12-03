import type { Ref } from "react";
import { IconCheckbox, SetMark } from "../icon-controls.tsx";
import { Icon, type IconName } from "../icons.tsx";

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

// FoldAllButtons are a list's Fold all and Unfold all, buttons of the head's
// kind showing their icons alone, two chevrons pointing together and apart,
// named in words, which are their tooltips: in the sessions view's head, and
// in the thread list's row just above its first header, since its head has
// no room. Each takes effect at once.
export function FoldAllButtons({ foldAll, unfoldAll }: WholeFolds) {
  return (
    <>
      <HeadButton icon="fold-all" name="Fold all" onClick={foldAll} />
      <HeadButton icon="unfold-all" name="Unfold all" onClick={unfoldAll} />
    </>
  );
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
