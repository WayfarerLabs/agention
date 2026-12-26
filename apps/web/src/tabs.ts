import type { ThreadsView } from "@wayfarerlabs/agention-api";
import { useSyncExternalStore } from "react";
import {
  currentListView,
  followNavigation,
  listHref,
  listViewAt,
  navigate,
  originOf,
} from "./router.tsx";
import { matchRoute, type Route } from "./routes.ts";
import { sessionsQuery, sessionsViewOf } from "./views/sessions/arrangement.ts";

// The navigation's tabs: each the page its tab opens, and the pages within
// it, such as a thread within the list's. The Threads and Sessions tabs
// remember where the operator left them while signed in on the page: going
// to one from another tab, by its link or its g key, returns to its address as
// left, the list's filters, order, grouping, and search, or the sessions'
// arrangement, and what was open there, with its history entry's state,
// which on a thread's page names the list it returns to. Going to the tab
// from a page within it goes to its list as that page returns to it, and on
// its own page goes there afresh, as the operator last arranged it (router.tsx,
// settled). The memory lasts while the operator is signed
// in, forgotten as the sign-in ends; a reload keeps the address on screen, so
// where a tab was left is not stored.
export interface Tab {
  to: string;
  label: string;
  route: Route["name"];
  within: readonly Route["name"][];
  remembers: boolean;
  // The tab's own page, from a page within it, as that page returns to it.
  fromWithin?: () => string;
}

export const threadsTab: Tab = {
  to: "/",
  label: "Threads",
  route: "threads",
  within: ["thread"],
  remembers: true,
  // The list the thread returns to, as u does.
  fromWithin: () => listHref(originOf(window.history.state)),
};

export const sessionsTab: Tab = {
  to: "/sessions",
  label: "Sessions",
  route: "sessions",
  within: ["session", "registration"],
  remembers: true,
  // The rows as the session's or registration's address arranges them.
  fromWithin: () =>
    `/sessions${sessionsQuery(sessionsViewOf(new URLSearchParams(window.location.search)))}`,
};

export const settingsTab: Tab = {
  to: "/settings",
  label: "Settings",
  route: "settings",
  within: ["settings-section"],
  remembers: false,
};

export const tabs: readonly Tab[] = [threadsTab, sessionsTab, settingsTab];

// Where a tab goes: an address, and the state its history entry records.
interface Place {
  to: string;
  state: unknown;
}

// Where the operator left each tab that remembers it.
const left = new Map<Tab, Place>();

const tabAt = (pathname: string): Tab | undefined => {
  const { name } = matchRoute(pathname);
  return tabs.find((tab) => tab.route === name || tab.within.includes(name));
};

// record keeps where the page is as where its tab was left, as the page
// follows each navigation, a change to the state of its history entry
// included, as a thread's list chosen beside it.
function record(): void {
  const { pathname, search } = window.location;
  const tab = tabAt(pathname);
  if (tab?.remembers === true) {
    left.set(tab, { to: pathname + search, state: window.history.state });
  }
}

// rememberTabs keeps where the operator leaves each tab, from now until the
// returned function forgets it, as the shell does from its start.
export function rememberTabs(): () => void {
  record();
  const stop = followNavigation(record);
  return () => {
    stop();
    forgetTabs();
  };
}

// forgetTabs forgets where every tab was left, as the shell does whenever no
// one is signed in.
export function forgetTabs(): void {
  left.clear();
}

// tabPlace gives where a tab goes: from another tab, where it was left, or
// its own page where it remembers nothing; from a page within it, its list as
// that page returns to it; and on its own page, that page afresh.
export function tabPlace(tab: Tab): Place {
  const { pathname } = window.location;
  if (tabAt(pathname) !== tab) {
    return left.get(tab) ?? { to: tab.to, state: null };
  }
  const own = matchRoute(pathname).name === tab.route;
  return { to: own ? tab.to : (tab.fromWithin?.() ?? tab.to), state: null };
}

// lastThreadList gives the thread list the operator was last on: on the
// Threads tab, the list on screen or the one the thread on screen returns
// to; from another tab, the one the tab was left on, or else no filters.
export function lastThreadList(): ThreadsView {
  if (tabAt(window.location.pathname) === threadsTab) {
    return currentListView();
  }
  const { to, state } = left.get(threadsTab) ?? { to: threadsTab.to, state: null };
  return listViewAt(to, state);
}

// useTabHref gives where a tab goes, following each navigation, a change to
// the state of the history entry on screen included, as when the list a
// thread returns to is chosen beside it, so the link's address, which a
// middle click or a new tab opens, stays current.
export function useTabHref(tab: Tab): string {
  return useSyncExternalStore(followNavigation, () => tabPlace(tab).to);
}

// goToTab goes where a tab goes, as its link does.
export function goToTab(tab: Tab): void {
  const { to, state } = tabPlace(tab);
  navigate(to, { state });
}
