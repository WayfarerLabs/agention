import { useShortcuts } from "../../keyboard.tsx";
import {
  currentStop,
  fold,
  open,
  step,
  stopsOf,
  threadRows,
  toggle as toggleHeader,
  unfold,
} from "../row-keys.ts";
import type { MarkKey } from "./ListBar.tsx";
import { needsYou } from "./ThreadRow.tsx";

// The thread list's keyboard shortcuts. They stop at every header shown and
// every row, and the current one is the header or row holding focus, on its
// link, its checkbox, or its pull request or branch, or else, side by side,
// the row of the thread open beside the list; o, h, l, and z then a act only
// on the header or row holding focus (row-keys.ts). Selecting threads to act
// on together (selection.tsx) is apart from this: x selects the current
// row's thread, and I and U mark read or unread the threads selected, or with
// none, the current row's; on a header, which holds no one thread, x does
// nothing, and I and U act only on a selection.

// seek moves focus to the next row, or the previous, whose thread is unread
// or blocked on the operator, from the current header or row, going round
// past either end.
function seek(by: 1 | -1): void {
  const stops = stopsOf(threadRows);
  const at = currentStop(stops, threadRows);
  // From before the first going on, or from the first going back, so the
  // last comes first.
  const from = at !== -1 ? at : by === 1 ? -1 : 0;
  for (let count = 1; count <= stops.length; count += 1) {
    const stop = stops[(((from + by * count) % stops.length) + stops.length) % stops.length];
    if (stop instanceof HTMLAnchorElement && needsYou(stop)) {
      stop.focus();
      return;
    }
  }
}

// What the thread list's shortcuts act through, beyond its rows: search opens
// the list's search, filters its sheet of filters, and sort and grouping the
// choice of its order and of its grouping, as their controls in the list's
// head do; foldAll and unfoldAll fold and unfold all of its headers, as Fold
// all and Unfold all do; toggle selects or unselects a thread by its key, as
// the current row's checkbox does; and mark marks read or unread, as the bar
// at the list's foot does, the threads selected, or with none, the current
// row's thread, by its key.
export interface ListKeys {
  search: () => void;
  filters: () => void;
  sort: () => void;
  grouping: () => void;
  foldAll: () => void;
  unfoldAll: () => void;
  toggle: (key: string) => void;
  mark: MarkKey;
}

// useListShortcuts gives the thread list's shortcuts their actions while the
// list is mounted, which act while it is shown (keyboard.tsx).
export function useListShortcuts({
  search,
  filters,
  sort,
  grouping,
  foldAll,
  unfoldAll,
  toggle,
  mark,
}: ListKeys): void {
  // The current row's thread, by its key: none on a header, which holds no
  // one thread, so there x does nothing, and I and U mark the threads
  // selected, if any, and else nothing.
  const currentKey = () => {
    const stops = stopsOf(threadRows);
    return stops[currentStop(stops, threadRows)]?.dataset.thread;
  };
  useShortcuts("Thread list", {
    nextThread: () => step(threadRows, 1),
    previousThread: () => step(threadRows, -1),
    nextNeeding: () => seek(1),
    previousNeeding: () => seek(-1),
    openThread: () => open(threadRows),
    unfoldHeader: () => unfold(threadRows),
    foldHeader: () => fold(threadRows),
    toggleHeader: () => toggleHeader(threadRows),
    foldAll,
    unfoldAll,
    toggleSelected: () => {
      const key = currentKey();
      if (key !== undefined) {
        toggle(key);
      }
    },
    markRead: () => mark("read", currentKey()),
    markUnread: () => mark("unread", currentKey()),
    search,
    openFilters: filters,
    chooseSort: sort,
    chooseGrouping: grouping,
  });
}
