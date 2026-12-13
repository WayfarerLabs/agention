import type { ThreadList as ThreadListAnswer, ThreadsView } from "@wayfarerlabs/agention-api";
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { query, request } from "../../api.ts";
import { Loadable, MoreButton } from "../../components.tsx";
import { loadPages, useUnauthenticatedCheck } from "../../data.ts";
import { queryOf } from "../../router.tsx";
import { ListPlace } from "../side-by-side.tsx";
import { useSession } from "../../session.tsx";
import { distinct, type ListedThread } from "./listing.ts";
import { scrollerOf } from "./PlaceKept.tsx";

// A grouped list's threads, a session at a time. The list's own request
// brings the roll-ups that head every session (Groups.tsx), and each session
// unfolded loads its own threads, a page at a time with its own Show more,
// once its place comes near the screen: a session's header shows wherever it
// falls in a long list, and one never unfolded near the screen loads
// nothing. Each session asks for the list as the view names it, its filters,
// order, and direction, with the session as the one filter on sessions, and
// grouped by topic the grouping too, so its topics arrive together; within
// one session every other grouping orders as the flat list does.
//
// The list (ListBody) holds what every session has loaded, by its path,
// agent/session, apart from the headers drawn (useSessionPages): a session
// drawn afresh, as when its agent gains a second session, or folded away and
// unfolded again, shows what it had at once, and what works over the threads
// loaded, such as the selection, works over every session's together, those
// folded away among them. The list's own load, on its timer and on each
// refresh, reloads its roll-ups and the sessions unfolded and near the
// screen, each keeping its pages; any other session it holds goes stale, and
// loads afresh once it is next unfolded and near. The list also knows while
// any session placed is still finding out whether it is near the screen, or
// loading its first page since, so focus it owes a row waits for that row to
// show (ListBody).

// What the list holds of a session beside its rows: the cursor past its last
// page, whether a load is under way, why the latest failed, and whether it
// missed a reload, folded away or far from the screen.
export interface SessionStatus {
  next: string | undefined;
  loading: boolean;
  failure: unknown;
  stale: boolean;
}

// What the list gives its sessions: what one has loaded (rowsOf, statusOf);
// where it tells the list that a session's place is on the page (placed),
// and whether that place is near the screen (near), which it no longer is
// once it has gone, folded away or no longer listed; and loading one afresh,
// as Try again does, or one more page of it.
export interface SessionPages {
  rowsOf: (path: string) => ListedThread[] | undefined;
  statusOf: (path: string) => SessionStatus | undefined;
  placed: (path: string) => void;
  near: (path: string, near: boolean) => void;
  load: (path: string) => void;
  more: (path: string) => void;
}

// What the list holds of a session: its rows and status; how many pages it
// shows; what aborts its latest load, as a newer one or the list going does;
// and the started_since its rows were loaded with (since).
interface Held extends SessionStatus {
  rows: ListedThread[] | undefined;
  pages: number;
  controller: AbortController | undefined;
  since: string | undefined;
}

// useSessionPages holds what every session of a grouped list has loaded. Its
// pages are what the sessions drawn use; reloadNear reloads the sessions
// unfolded and near the screen, marking every other one it holds stale, and
// settles once each load has ended; pinReadyOf says whether the rows of the
// sessions near the screen were loaded under the whole list's pin, which
// reads what the list holds now, so a caller reads it as it renders; rowsOf
// gives a session's rows, and is made afresh as what the list holds of any
// session changes.
// waiting says, as of the latest commit, whether any session placed is
// waiting, which a session tells the list as it is placed, before the list's
// own effects run; settled changes each time the last one waiting stops.
// Loads, as useResource's do, stop once an ending of the session starts, and
// an older answer, aborted by a newer load, never replaces its.
export function useSessionPages(
  view: ThreadsView,
  startedSince: { readonly current: string | undefined },
): {
  pages: SessionPages;
  reloadNear: () => Promise<void>;
  pinReadyOf: (asOf: string) => boolean;
  rowsOf: (path: string) => ListedThread[] | undefined;
  waiting: () => boolean;
  settled: number;
} {
  const held = useRef(new Map<string, Held>());
  const nearScreen = useRef(new Set<string>());
  const waiting = useRef(new Set<string>());
  const [version, setVersion] = useState(0);
  const [settled, setSettled] = useState(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  const onFailure = useUnauthenticatedCheck();
  const { askSignal } = useSession();

  const hooks = useMemo(() => {
    const heldOf = (path: string): Held => {
      let session = held.current.get(path);
      if (session === undefined) {
        session = {
          rows: undefined,
          next: undefined,
          loading: false,
          failure: undefined,
          pages: 1,
          stale: false,
          controller: undefined,
          since: undefined,
        };
        held.current.set(path, session);
      }
      return session;
    };
    const stopWaiting = (path: string) => {
      if (waiting.current.delete(path) && waiting.current.size === 0) {
        setSettled((count) => count + 1);
      }
    };
    const changed = () => setVersion((count) => count + 1);
    const loadPage = (
      path: string,
      cursor: string | undefined,
      signal: AbortSignal,
      since: string | undefined,
    ) => {
      const shown = viewRef.current;
      return request<ThreadListAnswer>(
        "GET",
        `/threads${query({
          ...queryOf(shown),
          ...(shown.group === "topic" ? {} : { group: undefined }),
          session: [path],
          cursor,
          started_since: since,
        })}`,
        { signal },
      ).then(({ threads, next }) => ({ rows: threads, next }));
    };
    const load = (path: string): Promise<void> => {
      const ask = askSignal();
      if (ask.aborted) {
        return Promise.resolve();
      }
      const session = heldOf(path);
      session.controller?.abort();
      const own = new AbortController();
      session.controller = own;
      const signal = AbortSignal.any([ask, own.signal]);
      session.loading = true;
      session.stale = false;
      const since = startedSince.current;
      changed();
      const settle = () => {
        session.loading = false;
        changed();
        stopWaiting(path);
      };
      return loadPages(
        (cursor, each) => loadPage(path, cursor, each, since),
        session.pages,
        signal,
      ).then(
        (page) => {
          if (own.signal.aborted) {
            return;
          }
          // An answer read under a pin no longer current, or before one was
          // taken, is set aside, so it marks no thread by an old pin; near the
          // screen, the session loads again under the current one.
          if (since !== startedSince.current) {
            session.stale = true;
            settle();
            if (nearScreen.current.has(path)) {
              void load(path);
            }
            return;
          }
          session.rows = distinct(page.rows);
          session.since = since;
          session.next = page.next;
          session.failure = undefined;
          settle();
        },
        (failure: unknown) => {
          if (own.signal.aborted) {
            return;
          }
          if (!signal.aborted) {
            session.failure = failure;
            onFailure(failure);
          }
          settle();
        },
      );
    };
    const pages: SessionPages = {
      rowsOf: (path) => held.current.get(path)?.rows,
      statusOf: (path) => held.current.get(path),
      placed: (path) => {
        waiting.current.add(path);
      },
      near: (path, on) => {
        // Which sessions are near matters to the list only while the whole
        // list is pinned (pinReadyOf).
        const pinned = startedSince.current !== undefined;
        if (!on) {
          if (nearScreen.current.delete(path) && pinned) {
            changed();
          }
          stopWaiting(path);
          return;
        }
        if (!nearScreen.current.has(path)) {
          nearScreen.current.add(path);
          if (pinned) {
            changed();
          }
        }
        const session = held.current.get(path);
        if (
          session === undefined ||
          session.stale ||
          (session.rows === undefined && !session.loading)
        ) {
          void load(path);
        }
        if (session?.rows !== undefined) {
          stopWaiting(path);
        }
      },
      load: (path) => void load(path),
      more: (path) => {
        heldOf(path).pages += 1;
        void load(path);
      },
    };
    const reloadNear = () => {
      for (const [path, session] of held.current) {
        if (!nearScreen.current.has(path)) {
          session.stale = true;
        }
      }
      return Promise.all([...nearScreen.current].map(load)).then(() => undefined);
    };
    // pinReadyOf says whether the rows of the sessions near the screen, the
    // only ones it counts, were loaded under a pin: a session folded away or
    // far from the screen loads nothing, and was marked stale as the pin was
    // taken, so it reloads under it once it comes near. One whose load failed
    // shows its Try again meanwhile.
    const pinReadyOf = (asOf: string) =>
      [...nearScreen.current].every((path) => {
        const session = held.current.get(path);
        return session?.rows === undefined || session.since === asOf;
      });
    return { pages, reloadNear, pinReadyOf };
  }, [askSignal, onFailure]);

  // The list going aborts every load, which leaves nothing under way.
  useEffect(() => {
    const sessions = held.current;
    return () => {
      for (const session of sessions.values()) {
        session.controller?.abort();
        session.loading = false;
      }
    };
  }, []);

  // Made afresh as what the list holds of any session changes, which version
  // counts.
  const rowsOf = useCallback((path: string) => held.current.get(path)?.rows, [version]);
  const anyWaiting = useCallback(() => waiting.current.size > 0, []);
  return { ...hooks, rowsOf, waiting: anyWaiting, settled };
}

// How near the screen a session's place comes before it loads: within half
// a screen above or below what shows, so it has usually loaded by the time
// it scrolls into view.
const nearMargin = "50% 0px";

// SessionThreads is a session's threads, as children lay them out, under its
// header: what the list holds of them, or Loading until they load, with Show
// more while it holds more, named as its header names the session (name). It
// tells the list where its place stands, near the screen or not, for as long
// as it is drawn.
export function SessionThreads({
  path,
  name,
  pages,
  children,
}: {
  path: string;
  name: string;
  pages: SessionPages;
  children: (rows: ListedThread[]) => ReactNode;
}) {
  const place = useRef<HTMLDivElement>(null);
  const { placed, near } = pages;
  // Waiting from its first commit, before the list's own effects run, and
  // no longer near once gone.
  useLayoutEffect(() => {
    placed(path);
    return () => near(path, false);
  }, [placed, near, path]);
  // What scrolls the list changes as the layout crosses the width where
  // panes stand side by side, the list's own pane scrolling only there, so
  // the observer is made afresh with it.
  const { sideBySide } = useContext(ListPlace);
  useEffect(() => {
    const at = place.current;
    if (at === null) {
      return;
    }
    const watching = new IntersectionObserver(
      (entries) => {
        const latest = entries.at(-1);
        if (latest !== undefined) {
          near(path, latest.isIntersecting);
        }
      },
      { root: scrollerOf(at), rootMargin: nearMargin },
    );
    watching.observe(at);
    return () => watching.disconnect();
  }, [near, path, sideBySide]);
  const rows = pages.rowsOf(path);
  const status = pages.statusOf(path);
  return (
    <div ref={place} className="session-threads" data-session={path}>
      <Loadable data={rows} failure={status?.failure} retry={() => pages.load(path)}>
        {(shown) => (
          <>
            {children(shown)}
            <MoreButton
              next={status?.next}
              loading={status?.loading ?? false}
              more={() => pages.more(path)}
              name={`Show more of ${name}`}
            />
          </>
        )}
      </Loadable>
    </div>
  );
}
