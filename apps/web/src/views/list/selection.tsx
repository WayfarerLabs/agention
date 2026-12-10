import type { ThreadSummary } from "@wayfarerlabs/agention-api";
import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMedia } from "../../media.ts";

// Selecting threads in the list, to act on them together. With a mouse or a
// trackpad each row carries a checkbox; on a phone or a tablet, holding a
// row down selects it, and while any is selected a tap selects or unselects
// a row in place of opening it. Either way the bar at the list's foot then
// holds the actions on them, until Clear or Escape clears the selection.
// The list's header checkbox selects the whole list as it stands: every
// thread its filters keep as of the list's as_of, shown, under a folded
// header, or not loaded yet, pinned to that as_of and the list's total then
// (Pin), which the server finds again as it acts; unselecting a thread then
// leaves the whole list but that one, which the selection holds as an
// exception. While it is pinned, the list loads its threads marked when they
// started since that as_of (started_since), which are not among them, so they
// are drawn unselected, and cannot be selected until the whole list is
// selected again.
//
// The selection is the list's own, made afresh for each address, as the list
// is. It holds threads picked by their key, so it survives the list's refresh
// and pages loaded later, and drops one that leaves the loaded list. It holds
// an exception until the server says the filters no longer keep its thread
// (dropExceptions), never for its thread going unloaded, as below a page the
// list loads afresh, since dropping it would select that thread again.

// A device whose primary pointer is a finger, as AttachButton tells them.
export const touch = "(pointer: coarse)";

// How long a finger rests on a row to select it, in milliseconds.
export const longPress = 500;

// The key a thread is selected by: its number.
export const threadKey = (thread: { id: number }) => String(thread.id);

// What a row and a header need of the selection: whether the device is
// touch-first, whether anything is selected, whether a thread is, and whether
// it can be, a way to select or unselect one, and the threads marked, with
// whether the whole list is selected: the threads picked, loaded, or the whole
// list's exceptions, loaded or not, from which a header counts its own
// (Groups.tsx), its roll-up saying how many of them started since the whole
// list was selected.
interface RowSelection {
  touch: boolean;
  selecting: boolean;
  isSelected: (key: string) => boolean;
  selectable: (key: string) => boolean;
  toggle: (key: string) => void;
  whole: boolean;
  marked: readonly ThreadSummary[];
}

export const ListSelection = createContext<RowSelection | undefined>(undefined);

// How much of the list is selected, as the header checkbox shows it.
type Selected = "none" | "some" | "all";

// The list as it answered: how many threads it holds and its as_of.
export interface Listed {
  total: number;
  asOf: string;
}

// The list as it answered, and, read with started_since, what it was read
// with and how many threads it holds started since.
export interface Answered extends Listed {
  since?: string | undefined;
  startedSinceCount?: number | undefined;
}

export interface Selection extends RowSelection {
  // The loaded threads selected, in the list's order.
  chosen: ThreadSummary[];
  // The whole list's as_of and total as it was selected, while it is.
  pin: Listed | undefined;
  // How many threads are selected, loaded or not: with the whole list, its
  // total when selected less its exceptions.
  count: number;
  selected: Selected;
  // Selects the whole list as it now stands, or nothing.
  selectAll: (on: boolean) => void;
  // Pins the whole list selected to the list as it now stands, keeping its
  // exceptions, as an action refused as stale chooses again; it answers the
  // pin, or nothing once no thread is left selected.
  repin: () => Listed | undefined;
  // Drops the exceptions the server says the filters no longer keep.
  dropExceptions: (ids: readonly number[]) => void;
  clear: () => void;
  // Which choice of the operator's the selection stands at: each one, a
  // thread selected or unselected, the whole list selected, or the selection
  // cleared, moves it on, while a thread leaving the list, or the server
  // dropping an exception, does not. An action takes it as it asks, and
  // clearIf clears the selection only while it still stands there, so an
  // action that lands after the operator chose again leaves their new choice
  // alone.
  revision: () => number;
  clearIf: (revision: number) => void;
}

// What the selection holds: the threads picked, by key, or, with the whole
// list selected (pin), its exceptions, each with the thread as it was loaded.
interface Held {
  pin: Listed | undefined;
  keys: ReadonlyMap<string, ThreadSummary>;
}

const nothing: Held = { pin: undefined, keys: new Map() };

// pinned answers what the selection holds with the whole list pinned to the
// list given, or nothing once its exceptions leave no thread selected.
const pinned = (list: Listed, keys: ReadonlyMap<string, ThreadSummary>): Held =>
  list.total - keys.size > 0 ? { pin: { total: list.total, asOf: list.asOf }, keys } : nothing;

// selectedOf says how much of the list is selected: of threads picked, all
// once they number as many as the list holds; of the whole list, all only
// while none is unselected and the list holds none started since it was
// selected, as the list read under the pin counts them, or as the list read
// at the pin holds none. A thread leaving the list leaves the rest all
// selected; one arriving leaves them some.
function selectedOf(held: Held, count: number, list: Answered | undefined): Selected {
  if (count === 0) {
    return "none";
  }
  if (list === undefined) {
    return "some";
  }
  const { pin, keys } = held;
  if (pin === undefined) {
    return count >= list.total ? "all" : "some";
  }
  const arrived =
    list.since === pin.asOf
      ? (list.startedSinceCount ?? 0)
      : list.asOf === pin.asOf
        ? 0
        : undefined;
  return keys.size === 0 && arrived === 0 ? "all" : "some";
}

// useSelection holds the selection of the list whose loaded threads are
// given, as it answered, while it has.
export function useSelection<T extends ThreadSummary>(
  rows: readonly T[],
  list: Answered | undefined,
): Selection {
  const onTouch = useMedia(touch);
  const [held, setHeld] = useState<Held>(nothing);
  const loaded = useMemo(() => new Map(rows.map((row) => [threadKey(row), row])), [rows]);
  const revised = useRef(0);
  const listRef = useRef(list);
  listRef.current = list;

  // A thread picked that leaves the list leaves the selection, so it is not
  // selected should it come back. Exceptions stay (dropExceptions), each kept
  // as the list last loaded it, its topic and asks current, but the whole
  // list goes once the list holds nothing, so a thread arriving later is not
  // taken for one of it.
  useEffect(() => {
    setHeld((current) => {
      if (current.pin !== undefined) {
        if (list?.total === 0) {
          return nothing;
        }
        const keys = new Map(
          [...current.keys].map(([key, stored]) => [key, loaded.get(key) ?? stored]),
        );
        const changed = [...keys].some(([key, thread]) => current.keys.get(key) !== thread);
        return changed ? { pin: current.pin, keys } : current;
      }
      const kept = new Map([...current.keys].filter(([key]) => loaded.has(key)));
      return kept.size === current.keys.size ? current : { ...current, keys: kept };
    });
  }, [loaded, list?.total]);

  const whole = held.pin !== undefined;
  const selectable = useCallback(
    (key: string) => !whole || loaded.get(key)?.started_since !== true,
    [whole, loaded],
  );
  // A thread started since the whole list was selected is not in it, so
  // toggling it changes nothing, nor does toggling a thread not loaded that
  // the selection does not hold; only a change moves the revision on.
  const toggle = useCallback(
    (key: string) => {
      const thread = loaded.get(key);
      if (!selectable(key) || (thread === undefined && !held.keys.has(key))) {
        return;
      }
      revised.current += 1;
      setHeld(({ pin, keys }) => {
        const next = new Map(keys);
        if (!next.delete(key) && thread !== undefined) {
          next.set(key, thread);
        }
        // Unselecting the last thread of the whole list leaves nothing
        // selected.
        return pin === undefined ? { pin, keys: next } : pinned(pin, next);
      });
    },
    [loaded, held, selectable],
  );
  const selectAll = useCallback((on: boolean) => {
    revised.current += 1;
    const now = listRef.current;
    setHeld(on && now !== undefined ? pinned(now, new Map()) : nothing);
  }, []);
  const repin = useCallback(() => {
    const now = listRef.current;
    if (now === undefined || held.pin === undefined) {
      return undefined;
    }
    const next = pinned(now, held.keys);
    setHeld(next);
    return next.pin;
  }, [held]);
  const dropExceptions = useCallback((ids: readonly number[]) => {
    const gone = new Set(ids.map((id) => threadKey({ id })));
    setHeld(({ pin, keys }) =>
      pin === undefined
        ? { pin, keys }
        : pinned(pin, new Map([...keys].filter(([key]) => !gone.has(key)))),
    );
  }, []);
  const clear = useCallback(() => selectAll(false), [selectAll]);
  const revision = useCallback(() => revised.current, []);
  const clearIf = useCallback(
    (submitted: number) => {
      if (revised.current === submitted) {
        clear();
      }
    },
    [clear],
  );
  const { pin, keys } = held;
  const isSelected = useCallback(
    (key: string) => selectable(key) && whole !== keys.has(key),
    [selectable, whole, keys],
  );
  const chosen = useMemo(
    () => rows.filter((row) => isSelected(threadKey(row))),
    [rows, isSelected],
  );
  // An exception as the list now loads it, its topic and asks current, or as
  // it was last loaded.
  const marked = useMemo(
    () => (whole ? [...keys].map(([key, stored]) => loaded.get(key) ?? stored) : chosen),
    [whole, keys, loaded, chosen],
  );
  const count = pin === undefined ? chosen.length : pin.total - keys.size;
  return {
    touch: onTouch,
    selecting: count > 0,
    isSelected,
    selectable,
    toggle,
    whole,
    marked,
    chosen,
    pin,
    count,
    selected: selectedOf(held, count, list),
    selectAll,
    repin,
    dropExceptions,
    clear,
    revision,
    clearIf,
  };
}
