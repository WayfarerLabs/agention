import { useCallback, useState, useSyncExternalStore } from "react";
import { forget, keep, read } from "./storage.ts";

// What the operator keeps on one device, in the browser's storage: the
// choices they make. A browser that holds no choice, or refuses storage,
// gives the default; a choice it cannot keep still holds while the page is
// open. Drafts the server has not confirmed yet are kept by drafts/device.ts.

function readChoice(key: string): boolean | undefined {
  const value = read(key);
  return value === "true" ? true : value === "false" ? false : undefined;
}

function keepChoice(key: string, value: boolean): void {
  keep(key, String(value));
}

// readNames reads a list of names kept as JSON. What is not one, a value
// another release or the operator left, counts as none.
function readNames(key: string): string[] {
  try {
    const value: unknown = JSON.parse(read(key) ?? "[]");
    return Array.isArray(value) ? value.filter((each) => typeof each === "string") : [];
  } catch {
    return [];
  }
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

// The names kept under each key while the page shows them, one set for every
// hook reading the key, so that two parts of a page keeping names under one
// key, as the sessions view's group heads do, see and keep each other's:
// read from storage once something on the page first reads them, and let go
// once nothing does, so the next to read them reads storage afresh.
const keptNames = new Map<string, { names: ReadonlySet<string>; listeners: Set<() => void> }>();

function namesUnder(key: string) {
  let kept = keptNames.get(key);
  if (kept === undefined) {
    kept = { names: new Set(readNames(key)), listeners: new Set() };
    keptNames.set(key, kept);
  }
  return kept;
}

// useDeviceNames gives the names kept under key, none by default, and a way
// to change and keep them, from the names as they stand then.
function useDeviceNames(
  key: string,
): [ReadonlySet<string>, (change: (names: ReadonlySet<string>) => ReadonlySet<string>) => void] {
  const subscribe = useCallback(
    (listener: () => void) => {
      const kept = namesUnder(key);
      kept.listeners.add(listener);
      return () => {
        kept.listeners.delete(listener);
        if (kept.listeners.size === 0 && keptNames.get(key) === kept) {
          keptNames.delete(key);
        }
      };
    },
    [key],
  );
  const names = useSyncExternalStore(subscribe, () => namesUnder(key).names);
  const change = (next: (names: ReadonlySet<string>) => ReadonlySet<string>) => {
    const kept = namesUnder(key);
    kept.names = next(kept.names);
    keep(key, JSON.stringify([...kept.names]));
    for (const listener of [...kept.listeners]) {
      listener();
    }
  };
  return [names, change];
}

// Folds are what this browser folded, or unfolded, of a view's headers, by
// name, such as the thread list's groups: whether it holds a name, and a way
// to flip it, which the browser keeps under key. Every Folds of one key holds
// the same names.
export interface Folds {
  has(name: string): boolean;
  toggle(name: string): void;
}

export function useFolds(key: string): Folds {
  const [names, change] = useDeviceNames(key);
  return {
    has: (name) => names.has(name),
    toggle: (name) =>
      change((current) => {
        const next = new Set(current);
        if (!next.delete(name)) {
          next.add(name);
        }
        return next;
      }),
  };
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
