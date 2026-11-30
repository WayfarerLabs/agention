import { useLayoutEffect, useRef } from "react";

// useRemoveFocus keeps focus on a list whose items each have a Remove button
// as the list changes: once an item goes, on the next item's Remove, else the
// previous one's, else where away gives, such as the control that adds to
// the list. Focus moves in the commit that changed the list, so it never
// rests on the page between. A list keys its items by K.
export function useRemoveFocus<K>(away: () => HTMLElement | null | undefined): {
  // The ref of an item's Remove.
  removeRef: (key: K) => (element: HTMLButtonElement | null) => void;
  // Moves focus to an item's Remove, or away, once the list next changes.
  focusRemove: (key: K | undefined) => void;
  // Says the item at index of keys is going, moving focus on as above.
  removing: (keys: readonly K[], index: number) => void;
} {
  const removes = useRef(new Map<K, HTMLButtonElement>());
  const next = useRef<{ key: K | undefined }>(undefined);
  useLayoutEffect(() => {
    const target = next.current;
    if (target === undefined) {
      return;
    }
    next.current = undefined;
    (target.key === undefined ? away() : removes.current.get(target.key))?.focus();
  });
  const focusRemove = (key: K | undefined) => {
    next.current = { key };
  };
  return {
    removeRef: (key) => (element) => {
      if (element === null) {
        removes.current.delete(key);
      } else {
        removes.current.set(key, element);
      }
    },
    focusRemove,
    removing: (keys, index) => focusRemove(keys[index + 1] ?? keys[index - 1]),
  };
}
