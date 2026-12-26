import { type ThreadsView, threadsView } from "@wayfarerlabs/agention-api";
import { type AnchorHTMLAttributes, type MouseEvent, type Ref, useSyncExternalStore } from "react";
import { type QueryValues, query } from "./api.ts";
import { type PathKind, placeOf } from "./components.tsx";
import { matchRoute } from "./routes.ts";
import { keep, read } from "./storage.ts";
import { sessionsQuery, sessionsViewOf } from "./views/sessions/arrangement.ts";

// Navigation over the History API, between the routes routes.ts names.

// The thread list's address is the API's query of the list without its
// page, a ThreadsView: each part not at its default, in the API's order, a
// flag as true and a filter of several values once for each, as
// /?search=release&unread=true&agent=builder&agent=reviewer&session=builder/main&topic=builder/main/auth&pull_request=acme/agention%23135&sort=due&reverse=true&group=session.
// With no filter, the list holds every thread the operator has not archived.
// An address naming any of the order, the direction and the grouping says how
// the list is arranged, the parts it leaves out at their default: priority
// order, in that order's own direction, ungrouped. One naming none leaves the
// arrangement unspecified: the page fills it in as it goes there (settled), as
// the operator last arranged a list in this browser (keptArrangement), or by
// the defaults before they have, so what is on screen always names its own.

// The list with no filter on, in priority order, ungrouped.
export const unfiltered = threadsView.parse({});

// queryOf gives the parts of a list's view that are not at their default, as
// the API's query takes them, of those a schema's shape names, in its order:
// by default the whole view; the counts' query names only its filters.
export function queryOf(
  view: ThreadsView,
  shape: Partial<Record<keyof ThreadsView, unknown>> = threadsView.shape,
): QueryValues {
  return Object.fromEntries(
    (Object.keys(shape) as (keyof ThreadsView)[]).flatMap((part) =>
      view[part] === unfiltered[part] ? [] : [[part, view[part]]],
    ),
  );
}

// The parts of a list's view that are no filters: its order, its direction
// and its grouping, which turning filters off or on leaves as they are.
const arrangementParts = ["sort", "reverse", "group"] as const;
export const arrangementOf = ({ sort, reverse, group }: ThreadsView) => ({
  sort,
  reverse,
  group,
});

// listViewOf reads the list a query names, as the server reads the
// list's query: each part by the API's own schema for it, a name given once
// as its text and several times as a list. A part it cannot read is left at
// its default: an unknown value, a name given twice, or more names than the
// list takes.
export function listViewOf(search: URLSearchParams): ThreadsView {
  const parts = Object.fromEntries(
    Object.entries(threadsView.shape).flatMap(([part, schema]) => {
      const given = search.getAll(part);
      const read = schema.safeParse(given.length > 1 ? given : given[0]);
      return read.success ? [[part, read.data]] : [];
    }),
  );
  return threadsView.parse(parts);
}

// listHref writes the address of a list, which always says how the list is
// arranged: at the defaults, by naming the order. The slashes of a session or a
// topic, and the colon of a branch, are left as they are, which a query may
// hold.
export function listHref(view: ThreadsView): string {
  const parts = queryOf(view);
  const named = arrangementParts.some((part) => part in parts);
  return `/${query(named ? parts : { ...parts, sort: view.sort })
    .replaceAll("%2F", "/")
    .replaceAll("%3A", ":")}`;
}

// The arrangement the operator last chose, kept as a list's query: at the
// defaults an empty one, so having chosen them differs from having chosen
// nothing, when none is kept.
const arrangementKey = "agention.threads-arrangement";

function keptArrangement(): ReturnType<typeof arrangementOf> | undefined {
  const kept = read(arrangementKey);
  return kept === undefined ? undefined : arrangementOf(listViewOf(new URLSearchParams(kept)));
}

// keepArrangement keeps what a change the operator chose on a list sets of
// its arrangement, if anything: its grouping, or its order with the direction
// it runs in. The other stays as kept, so choosing an order in a saved view
// does not take on the view's grouping; before anything is kept, a first
// choice keeps the rest as the list on screen has it. Opening an address or a
// saved view keeps nothing.
export function keepArrangement(view: ThreadsView, change: Partial<ThreadsView>): void {
  const ordered = "sort" in change || "reverse" in change;
  if (!ordered && !("group" in change)) {
    return;
  }
  const { sort, reverse, group } = { ...view, ...change };
  const next = {
    ...unfiltered,
    ...(keptArrangement() ?? arrangementOf(view)),
    ...(ordered ? { sort, reverse } : {}),
    ...("group" in change ? { group } : {}),
  };
  keep(arrangementKey, query(queryOf(next)));
}

// listAt gives the list an address shows: as its query names it, arranged as
// kept when that names no arrangement.
export function listAt(search: URLSearchParams): ThreadsView {
  return { ...listViewOf(search), ...(namesArrangement(search) ? {} : keptArrangement()) };
}

// namesArrangement says whether a list's or the sessions' query says how it
// is arranged, each by the same parts.
const namesArrangement = (search: URLSearchParams) =>
  arrangementParts.some((part) => search.has(part));

// settled gives an entry of the page's own, by its address and state, with
// the arrangement it leaves unspecified filled in: a list's or the sessions'
// address, or the list a thread returns to. The page settles each entry it
// goes to once, as it starts, navigates, or goes back or forward, so what is
// on screen stays as it is while another window chooses otherwise, reloads
// the same, and is copied whole.
function settled(to: string, state: unknown): { to: string; state: unknown } {
  const { pathname, searchParams, hash } = pageUrl(to);
  switch (matchRoute(pathname).name) {
    case "threads":
      return namesArrangement(searchParams)
        ? { to, state }
        : { to: listHref(listAt(searchParams)) + hash, state };
    case "thread": {
      const kept = typeof state === "object" && state !== null ? state : {};
      const from = listHref(originOf(state));
      return "from" in kept && kept.from === from
        ? { to, state }
        : { to, state: { ...kept, from } };
    }
    case "sessions":
    case "session":
    case "registration":
      return namesArrangement(searchParams)
        ? { to, state }
        : { to: pathname + sessionsQuery(sessionsViewOf(searchParams)) + hash, state };
    default:
      return { to, state };
  }
}

// settleEntry settles the history entry the page is on, writing it only when
// that changes it. The address goes whole, since a path starting with two
// slashes alone would name another site, which the browser refuses.
export function settleEntry(): void {
  const { origin, hash } = window.location;
  const here = currentPath() + hash;
  const state: unknown = window.history.state;
  const next = settled(here, state);
  if (next.to !== here || next.state !== state) {
    window.history.replaceState(next.state, "", origin + next.to);
  }
}

// Every change of the history entry is announced as navigated, which the
// page follows: navigate announces its own, since a same-document navigation
// does not fire popstate, and going back or forward is announced with the
// corrections registered for it (correctPoppedEntry) run in the same
// listener. A correction in a popstate listener of its own would run only
// once the page had rendered the entry as it was popped, as Chromium showed.
// Nothing else listens to popstate.
const navigated = "agention:navigate";
const corrections = new Set<() => void>();

window.addEventListener("popstate", () => {
  corrections.forEach((correct) => correct());
  settleEntry();
  window.dispatchEvent(new Event(navigated));
});

// correctPoppedEntry registers a correction to the history entry that going
// back or forward reaches, which runs before the page follows it, until the
// returned function takes it away.
export function correctPoppedEntry(correct: () => void): () => void {
  corrections.add(correct);
  return () => corrections.delete(correct);
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(navigated, onChange);
  return () => window.removeEventListener(navigated, onChange);
}

const currentPath = () => window.location.pathname + window.location.search;

// pageUrl is the URL of a path of this server's, which must start with a
// slash. One starting with two, or a slash and a backslash, which resolving
// against the origin would take for another host's or refuse, stays this
// server's.
const pageUrl = (path: string) => new URL(window.location.origin + path);

// followNavigation runs run each time the page follows a navigation, until
// the returned function takes it away.
export const followNavigation = subscribe;

// afterNextNavigation runs run once, as the page next follows a navigation.
export function afterNextNavigation(run: () => void): void {
  window.addEventListener(navigated, run, { once: true });
}

// useLocation returns the current path and query, and re-renders on change.
export function useLocation(): URL {
  const path = useSyncExternalStore(subscribe, currentPath);
  return pageUrl(path);
}

// navigate goes to a path, with state recorded in its history entry, settled.
export function navigate(path: string, options: { replace?: boolean; state?: unknown } = {}): void {
  const { to, state } = settled(path, options.state ?? null);
  if (to === currentPath()) {
    return;
  }
  if (options.replace === true) {
    window.history.replaceState(state, "", to);
  } else {
    window.history.pushState(state, "", to);
  }
  window.dispatchEvent(new Event(navigated));
}

// plainClick says whether a click on a link is a plain one, which the page
// handles itself: any other, as for a new tab or a download, is the
// browser's own.
export const plainClick = (event: MouseEvent<HTMLAnchorElement>) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

// Link is an anchor that navigates within the page on a plain click, and
// leaves every other click (a new tab, a download) to the browser. state, when
// given, says on the click what the new history entry records. follow, when
// given, is what a plain click does in place of navigating: choosing a
// filter of the list on screen, which goes to the same address its own way,
// or moving focus to the thread already open beside the list.
export function Link({
  to,
  state,
  follow,
  ...rest
}: {
  to: string;
  state?: () => unknown;
  follow?: () => void;
  ref?: Ref<HTMLAnchorElement>;
} & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick">) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!plainClick(event)) {
      return;
    }
    event.preventDefault();
    if (follow === undefined) {
      navigate(to, { state: state?.() });
    } else {
      follow();
    }
  };
  return <a {...rest} href={to} onClick={onClick} />;
}

// A thread page returns to the list it was opened from, which its history
// entry's state records as from (originOf); opening-threads.tsx says what
// each way the page opens a thread records there.

// narrowedHref is the address of the list narrowed by a change alone, with
// no other filter on, so it shows everything the change keeps, in the order,
// direction and grouping of the list given, which a thread page returns to.
export const narrowedHref = (origin: ThreadsView, change: Partial<ThreadsView>): string =>
  listHref({ ...unfiltered, ...arrangementOf(origin), ...change });

// threadPathParts gives where a thread is, its agent, session and topic,
// each linking to the list narrowed to it alone, as narrowedHref does.
export function threadPathParts(
  thread: {
    agent: string;
    session: string;
    topic?: string | undefined;
  },
  origin: ThreadsView,
): { kind: PathKind; label: string; href: string }[] {
  const session = `${thread.agent}/${thread.session}`;
  // The one filter each part sets, to it.
  const narrowing: Record<PathKind, (name: string) => Partial<ThreadsView>> = {
    agent: (agent) => ({ agent: [agent] }),
    session: () => ({ session: [session] }),
    topic: (topic) => ({ topic: [`${session}/${topic}`] }),
  };
  return placeOf(thread).map(([kind, label]) => ({
    kind,
    label,
    href: narrowedHref(origin, narrowing[kind](label)),
  }));
}

// originOf reads the list a thread page returns to from its history entry's
// state, as the list's address names it. The state outlives the page that
// wrote it, through reloads and upgrades, so only a path to the list is taken.
export function originOf(state: unknown): ThreadsView {
  const from =
    typeof state === "object" && state !== null && "from" in state ? state.from : undefined;
  if (typeof from === "string" && from.startsWith("/")) {
    const url = pageUrl(from);
    if (matchRoute(url.pathname).name === "threads") {
      return listAt(url.searchParams);
    }
  }
  return listAt(new URLSearchParams());
}

// listViewAt reads the list a page of the Threads tab is on, by its address
// and its history entry's state: on the list, the one its address names; on a
// thread page, the one the page returns to, which the list beside the thread
// shows when they are side by side.
export function listViewAt(path: string, state: unknown): ThreadsView {
  const url = pageUrl(path);
  return matchRoute(url.pathname).name === "threads" ? listAt(url.searchParams) : originOf(state);
}

// currentListView reads the list the page on screen is on (listViewAt).
export function currentListView(): ThreadsView {
  return listViewAt(currentPath(), window.history.state);
}

// useListView returns currentListView, and re-renders when it changes.
export function useListView(): ThreadsView {
  const href = useSyncExternalStore(subscribe, () => listHref(currentListView()));
  return listViewOf(new URL(href, window.location.origin).searchParams);
}

// showList puts another list in place of the one the page is on, replacing
// the history entry, so going back leaves the list rather than stepping
// through every choice: on the list, its address; on a thread page beside
// the list, the list the page returns to, so the thread stays open.
export function showList(view: ThreadsView): void {
  if (matchRoute(window.location.pathname).name === "threads") {
    navigate(listHref(view), { replace: true });
    return;
  }
  const state: unknown = window.history.state;
  const kept = typeof state === "object" && state !== null ? state : {};
  window.history.replaceState({ ...kept, from: listHref(view) }, "", currentPath());
  window.dispatchEvent(new Event(navigated));
}

// safeReturnPath accepts a path to come back to after signing in only if it
// is one of the UI's own routes, so the sign-in page cannot be made to send
// the operator anywhere else.
export function safeReturnPath(value: string | null): string {
  if (value === null || !value.startsWith("/")) {
    return "/";
  }
  const url = pageUrl(value);
  const route = matchRoute(url.pathname);
  return route.name !== "not-found" && route.name !== "sign-in" && route.name !== "link"
    ? url.pathname + url.search
    : "/";
}

// sessionHref is a session's address on the Sessions tab, which the tab's
// arrangement follows as its query (sessions/arrangement.ts).
export function sessionHref(agent: string, session: string): string {
  return `/sessions/${agent}/${session}`;
}

// registrationHref is a registration's address on the Sessions tab, which
// the tab's arrangement follows as its query, as a session's does.
export function registrationHref(id: number): string {
  return `/registrations/${id}`;
}

// useArranged gives the sessions' arrangement the address on screen names, as
// its query, which every link within the sessions view carries, so what it
// opens leaves the rows as they are.
export function useArranged(): string {
  return sessionsQuery(sessionsViewOf(useLocation().searchParams));
}
