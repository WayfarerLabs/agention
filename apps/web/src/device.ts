import { useCallback, useState, useSyncExternalStore } from "react";
import { forget, keep, read } from "./storage.ts";

// What the operator keeps on one device, in the browser's storage: the
// choices they make. A browser that holds no choice, or refuses storage,
// gives the default; a choice it cannot keep still holds while the view that
// made it is shown, and a fold, or what Fold all or Unfold all did, while the
// page is open. Drafts the server has not confirmed yet are kept by
// drafts/device.ts.

function readChoice(key: string): boolean | undefined {
  const value = read(key);
  return value === "true" ? true : value === "false" ? false : undefined;
}

function keepChoice(key: string, value: boolean): void {
  keep(key, String(value));
}

// useDeviceChoice gives the choice kept under key, or fallback, and a way to
// change and keep it.
export function useDeviceChoice(
  key: string,
  fallback: boolean,
): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => readChoice(key) ?? fallback);
  const choose = (next: boolean) => {
    setValue(next);
    keepChoice(key, next);
  };
  return [value, choose];
}

// useDeviceOption gives the option kept under key, one of options, or else
// fallback, as for a value it does not know, and a way to change and keep it.
export function useDeviceOption<T extends string>(
  key: string,
  options: readonly T[],
  fallback: T,
): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(
    () => options.find((option) => option === read(key)) ?? fallback,
  );
  const choose = (next: T) => {
    setValue(next);
    keep(key, next);
  };
  return [value, choose];
}

// What a view's headers fold to, as the operator leaves them.
type FoldState = "folded" | "unfolded";

// The folds kept under one key: the state every header takes, and the names
// of the headers that differ from it, as the operator folded or unfolded
// each on its own.
interface FoldRecord {
  all: FoldState;
  except: ReadonlySet<string>;
}

const foldStates = new Set<unknown>(["folded", "unfolded"] satisfies FoldState[]);

const stringsOf = (value: unknown[]) => value.filter((each) => typeof each === "string");

// readFolds reads the folds kept under key, which this browser's storage
// holds in one of two shapes: while every header takes the state headers
// start in, unfolded, the names folded alone, as a plain list; once Fold all
// set every header folded, an object holding that state and the names
// unfolded since. A list is the shape every release before Fold all kept,
// so the names an older release kept keep their meaning. What is neither, a
// value another release or the operator left, counts as no names, every
// header unfolded.
function readFolds(key: string): FoldRecord {
  const none = { all: "unfolded" as const, except: new Set<string>() };
  try {
    const value: unknown = JSON.parse(read(key) ?? "[]");
    if (Array.isArray(value)) {
      return { all: "unfolded", except: new Set(stringsOf(value)) };
    }
    if (typeof value !== "object" || value === null) {
      return none;
    }
    const { all, except } = value as { all?: unknown; except?: unknown };
    return foldStates.has(all) && Array.isArray(except)
      ? { all: all as FoldState, except: new Set(stringsOf(except)) }
      : none;
  } catch {
    return none;
  }
}

// keepFolds keeps folds in the shape readFolds reads: a plain list while
// every header takes the state headers start in, which an older release
// reads as it always did. An older release reads the object as no names,
// every header unfolded, and its next fold writes a plain list back; nothing
// worse follows. It says whether the browser kept them.
function keepFolds(key: string, folds: FoldRecord): boolean {
  const except = [...folds.except];
  return keep(key, JSON.stringify(folds.all === "unfolded" ? except : { all: folds.all, except }));
}

// The folds kept under each key while the page shows them, one record for
// every hook reading the key, so that two parts of a page keeping folds
// under one key, as the sessions view's group heads do, see and keep each
// other's: read from storage once something on the page first reads them,
// and let go once nothing does, so the next to read them reads storage
// afresh. A record whose latest change the browser refused to keep (unkept)
// is never let go, so that change holds for as long as the page is open,
// though nothing reads it for a while, as when Fold all folds away every
// header that read it, or comes before the list it folds has loaded.
interface Kept {
  folds: FoldRecord;
  listeners: Set<() => void>;
  unkept: boolean;
}

const keptFolds = new Map<string, Kept>();

function foldsUnder(key: string): Kept {
  let kept = keptFolds.get(key);
  if (kept === undefined) {
    kept = { folds: readFolds(key), listeners: new Set(), unkept: false };
    keptFolds.set(key, kept);
  }
  return kept;
}

// changeFolds changes the folds kept under a key and keeps them, telling
// every part of the page reading them. With none reading them, it changes
// what storage holds alone, or, should the browser refuse it, what the page
// holds.
function changeFolds(key: string, next: (folds: FoldRecord) => FoldRecord): void {
  const kept = keptFolds.get(key);
  const folds = next(kept?.folds ?? readFolds(key));
  const unkept = !keepFolds(key, folds);
  if (kept === undefined) {
    if (unkept) {
      keptFolds.set(key, { folds, listeners: new Set(), unkept });
    }
    return;
  }
  kept.folds = folds;
  kept.unkept = unkept;
  for (const listener of [...kept.listeners]) {
    listener();
  }
}

// foldsKeptUnder gives the folds kept under a key as the page holds them now,
// whether or not anything on the page shows them: every header's state, and
// the names that differ from it, in the order they were kept: a header the
// operator flips on its own comes last, and those Fold all or Unfold all kept
// as they were come in the tree's order.
export function foldsKeptUnder(key: string): {
  folded: boolean;
  except: readonly string[];
} {
  const { all, except } = keptFolds.get(key)?.folds ?? readFolds(key);
  return { folded: all === "folded", except: [...except] };
}

const isFolded = ({ all, except }: FoldRecord, name: string) =>
  (all === "folded") !== except.has(name);

// What a header stands for, whatever arrangement shows it: the tree its
// folds belong to, and its name there. Names are unique within one tree
// only, as an agent named waiting beside the sessions view's Waiting for
// approval shows; and one tree's names keep their meaning across the keys it
// is kept under, as a session's header does whether the thread list is
// grouped by session or by topic.
export interface KeptFold {
  under: string;
  as: string;
}

// Folds are what this browser folded, or unfolded, of a view's headers, by
// name, such as the thread list's groups, kept under one key: whether a
// header is folded, whether a header not named yet starts folded, as after
// Fold all, a way to flip one, and where a header's fold is kept. Every
// Folds of one key holds the same folds.
export interface Folds {
  folded(name: string): boolean;
  startFolded: boolean;
  toggle(name: string): void;
  kept(name: string): KeptFold;
}

// everyFolded says whether every header of a list's tree is folded, each
// tree part given as the folds keeping its headers and the names of those
// the list holds now, at every level, shown or folded away. Before the list
// holds any, it says whether headers start folded under every part, as
// after Fold all.
export function everyFolded(parts: readonly (readonly [Folds, readonly string[]])[]): boolean {
  return parts.every(([, names]) => names.length === 0)
    ? parts.every(([folds]) => folds.startFolded)
    : parts.every(([folds, names]) => names.every((name) => folds.folded(name)));
}

// useFolds gives the folds kept under key, every header starting unfolded
// until the operator folds it, or Fold all folds them all. tree names the
// tree its headers belong to (KeptFold): the key itself, unless one tree is
// kept under several keys, as the thread list's is, one for each grouping.
export function useFolds(key: string, tree: string = key): Folds {
  const subscribe = useCallback(
    (listener: () => void) => {
      const kept = foldsUnder(key);
      kept.listeners.add(listener);
      return () => {
        kept.listeners.delete(listener);
        if (kept.listeners.size === 0 && !kept.unkept && keptFolds.get(key) === kept) {
          keptFolds.delete(key);
        }
      };
    },
    [key],
  );
  const folds = useSyncExternalStore(subscribe, () => foldsUnder(key).folds);
  return {
    folded: (name) => isFolded(folds, name),
    startFolded: folds.all === "folded",
    kept: (name) => ({ under: tree, as: name }),
    toggle: (name) =>
      changeFolds(key, ({ all, except }) => {
        const next = new Set(except);
        if (!next.delete(name)) {
          next.add(name);
        }
        return { all, except: next };
      }),
  };
}

// setAllUnder folds or unfolds every header kept under a key, those that
// arrive later included, as Fold all and Unfold all do, but for the names
// kept, whose headers keep the state they had.
function setAllUnder(key: string, all: FoldState, keeping: readonly string[]): void {
  changeFolds(key, (current) => ({
    all,
    except: new Set(keeping.filter((name) => isFolded(current, name) !== (all === "folded"))),
  }));
}

export const foldAllUnder = (key: string, keeping: readonly string[] = []) =>
  setAllUnder(key, "folded", keeping);

export const unfoldAllUnder = (key: string, keeping: readonly string[] = []) =>
  setAllUnder(key, "unfolded", keeping);

// forgetHeldFolds has the page read every key's folds from storage afresh,
// for tests that refuse storage, whose changes the page would otherwise hold.
export function forgetHeldFolds(): void {
  keptFolds.clear();
}

// Whether this device receives notifications, as the operator left it here:
// on, which the web UI refreshes with the server as it starts; stopped, with
// why, once a refresh found them ended, which Settings say until the operator
// turns them on again; or off, with nothing kept. Only on is the operator's
// intent: a stopped device is never subscribed again without a tap.
export type StopReason = "dropped" | "removed";
export type DeviceNotifications =
  { state: "on" } | { state: "off" } | { state: "stopped"; why: StopReason };

const notificationsKey = "agention.notifications";
const notificationsListeners = new Set<() => void>();
// What the page holds of it, read from storage once, so it holds while the
// page is open where the browser refuses storage.
let notificationsHeld: { value: string | undefined } | undefined;

const heldNotifications = (): string | undefined => {
  notificationsHeld ??= { value: read(notificationsKey) };
  return notificationsHeld.value;
};

function parseNotifications(value: string | undefined): DeviceNotifications {
  switch (value) {
    case "on":
      return { state: "on" };
    case "stopped:dropped":
      return { state: "stopped", why: "dropped" };
    case "stopped:removed":
      return { state: "stopped", why: "removed" };
    default:
      return { state: "off" };
  }
}

// readDeviceNotifications reads what this device keeps of its notifications.
export const readDeviceNotifications = (): DeviceNotifications =>
  parseNotifications(heldNotifications());

// keepDeviceNotifications keeps it, forgetting it for off, and tells every
// part of the page that shows it.
export function keepDeviceNotifications(next: DeviceNotifications): void {
  const value =
    next.state === "off" ? undefined : next.state === "on" ? "on" : `stopped:${next.why}`;
  notificationsHeld = { value };
  if (value === undefined) {
    forget(notificationsKey);
  } else {
    keep(notificationsKey, value);
  }
  for (const listener of [...notificationsListeners]) {
    listener();
  }
}

const subscribeNotifications = (listener: () => void) => {
  notificationsListeners.add(listener);
  return () => {
    notificationsListeners.delete(listener);
  };
};

// useDeviceNotifications gives what this device keeps of its notifications,
// following each change the page makes.
export function useDeviceNotifications(): DeviceNotifications {
  return parseNotifications(useSyncExternalStore(subscribeNotifications, heldNotifications));
}

// forgetHeldNotifications has the page read the device's notifications from
// storage afresh, for tests that set storage themselves.
export function forgetHeldNotifications(): void {
  notificationsHeld = undefined;
}
