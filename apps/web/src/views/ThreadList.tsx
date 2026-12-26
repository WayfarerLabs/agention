import {
  type GroupsAndTags,
  type ThreadCounts,
  type ThreadGroups,
  threadFilters,
  type ThreadList as ThreadListAnswer,
  type ThreadsView,
} from "@wayfarerlabs/agention-api";
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { changeLanded, query, request } from "../api.ts";
import {
  LeftOut,
  Loadable,
  MoreButton,
  PageHeading,
  Status,
  usePageTitle,
} from "../components.tsx";
import { useFollowing, usePages, useResource } from "../data.ts";
import { everyFolded, foldAllUnder, unfoldAllUnder, useFolds } from "../device.ts";
import { openPicker } from "../icon-controls.tsx";
import { takeNotice } from "../notice.ts";
import { PaletteProvider } from "../organizing.tsx";
import {
  arrangementOf,
  currentListView,
  keepArrangement,
  listHref,
  queryOf,
  showList,
  unfiltered,
  useListView,
  useLocation,
} from "../router.tsx";
import { matchRoute } from "../routes.ts";
import { currentViews, loadSavedViews, useSavedViewsOpener } from "../saved-views.ts";
import type { ListShown } from "./filter-links.tsx";
import { type BackToList, FoldAllControls, useBackToList, type WholeFolds } from "./list-head.tsx";
import { beforeFoldingAll, foldTree, threadRows } from "./row-keys.ts";
import { ListPlace } from "./side-by-side.tsx";
import { Chips, chipsOf } from "./list/Chips.tsx";
import { FilterSheet } from "./list/FilterSheet.tsx";
import { useFollowOpen } from "./list/follow-open.ts";
import { RowFocusLeft, RowFocusOwed } from "./list/focus-owed.ts";
import { groupFoldKey } from "./list/group-headers.ts";
import { GroupedRows, treeHeaders } from "./list/Groups.tsx";
import { ListBar, type MarkKey, ShownActions } from "./list/ListBar.tsx";
import { distinct, type ListedThread } from "./list/listing.ts";
import { ListHead, useHeadSearch } from "./list/ListHead.tsx";
import { PlaceKept } from "./list/PlaceKept.tsx";
import { useSearchText } from "./list/search.tsx";
import { SavedViewsSheet, savedViewsName } from "./list/SavedViews.tsx";
import { ListSelection, threadKey, useSelection } from "./list/selection.tsx";
import { SelectHead, SelectionActions } from "./list/SelectionControls.tsx";
import { useSessionPages } from "./list/SessionThreads.tsx";
import { type ListKeys, useListShortcuts } from "./list/shortcuts.ts";
import { rowInPlace, ThreadRow } from "./list/ThreadRow.tsx";

// The thread list, built filters first: with no filter on it holds every
// thread the operator has not archived, and every way of narrowing it is a
// filter that combines with the others. Its head (ListHead) is one row of
// icon buttons: Saved views, which opens the sheet of the operator's saved
// views, each a list to go to, and g v opens from anywhere; Search, which
// opens the search field in place of the row;
// Filters, which opens a sheet holding every filter, the search among them,
// whose box there edits the same text; the order beside the button that
// reverses it; how the list is grouped; and grouped, Fold all and Unfold
// all, set off at the row's end (FoldAllControls). Each filter that is on
// shows beneath as a chip that removes it. How many threads the filters keep,
// as the header checkbox that selects them, ends the chips' row (ListEnd).
// Grouped, each header's links add its group, and a mark's filter, to the
// filters on. All of it lives in the address but the folds, which this
// browser keeps. The head stays put while the list below it loads afresh, so
// its controls keep focus.

export function ThreadList() {
  const view = useListView();
  const here = listHref(view);
  const filters = query(queryOf(view, threadFilters.shape));
  // How many threads the filters keep, which the server counts by the
  // filters alone, so it stays as another order or grouping loads and
  // clears while a list with other filters does.
  const [loaded, setLoaded] = useState<{ filters: string; total: number }>();
  const total = loaded?.filters === filters ? loaded.total : undefined;
  const onTotal = useCallback((count: number) => setLoaded({ filters, total: count }), [filters]);
  // The page has one title and one level-one heading: the thread's while one
  // is open from the list, beside it or in its place, and the list's
  // otherwise.
  const { open: threadOpen, hidden } = useContext(ListPlace);
  usePageTitle(threadOpen === undefined ? "Threads" : undefined);
  // Choosing a filter, an order or a grouping shows that list in place of
  // this one (showList), so going back leaves the list rather than stepping
  // through every choice. Choosing a search, as removing its chip does,
  // replaces any search still being typed; choosing anything else applies
  // that search first, so the choice keeps it. An order or a grouping chosen
  // is kept for the lists whose address names none (keepArrangement).
  const search = useSearchText(view, (text) => showList({ ...currentListView(), search: text }));
  // Text typed but not yet applied goes as the list hides, as when a row
  // tapped opens its thread in the list's place: applied then, it would
  // change the list the thread goes back to.
  const { reset: resetSearch } = search;
  useLayoutEffect(() => {
    if (hidden) {
      resetSearch(view.search);
    }
  }, [hidden, resetSearch, view.search]);
  const choose = (change: Partial<ThreadsView>) => {
    if ("search" in change) {
      search.reset(change.search);
    } else {
      search.applyNow();
    }
    keepArrangement(view, change);
    showList({ ...currentListView(), ...change });
  };
  // Reset filters turns every filter off, and keeps the order, its direction
  // and the grouping.
  const reset = () => {
    search.reset(undefined);
    showList({ ...unfiltered, ...arrangementOf(view) });
  };
  const sheet = useRef<HTMLDialogElement>(null);
  const sheetHeading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const sorting = useRef<HTMLSelectElement>(null);
  const grouping = useRef<HTMLSelectElement>(null);
  const field = useHeadSearch(search, view.search);
  const searchId = useId();
  // The way back to the list from its head.
  const back = useBackToList(threadRows);
  // A chip removed, or a header's link followed, leaves the control that had
  // focus gone, so focus moves to Filters, or, while the search field takes
  // the head's row, to the field.
  const focusHead = () => (opener.current ?? field.box.current)?.focus();
  // The sheet's counts load while it is open, and again after each change,
  // but not while the list is hidden, though the sheet's close, as the list
  // hides, has yet to land.
  const [sheetOpen, setSheetOpen] = useState(false);
  const openSheet = () => {
    sheet.current?.showModal();
    setSheetOpen(true);
    // On the heading, not the search box, so a phone's keyboard does not
    // rise over the sheet as it opens.
    sheetHeading.current?.focus();
  };
  const counts = useFollowing(filters, !hidden && sheetOpen, () =>
    request<ThreadCounts>("GET", `/threads/counts${filters}`),
  );
  // The operator's groups and tags, which name the groups chosen, say which
  // groups and tags are gone and color them, loaded while the list shows and
  // the sheet is open, either filter is on, or the list is grouped by session
  // group.
  const naming =
    view.session_group !== undefined || view.tag !== undefined || view.group === "session_group";
  const known = useFollowing(`${filters}|${sheetOpen}`, !hidden && (sheetOpen || naming), () =>
    request<GroupsAndTags>("GET", "/groups-and-tags"),
  );
  const chips = chipsOf(view, known);
  const on = chips.length;
  // How many threads the filters keep, as the header checkbox that selects
  // them, ends the chips' row, which holds it alone while no filter is on, so
  // it takes no row of its own; the list fills that place (selectAt).
  const [selectAt, setSelectAt] = useState<HTMLElement | null>(null);
  // Fold all and Unfold all reach the headers of the list's grouping alone,
  // each grouping folding apart; ungrouped, there are none.
  const foldKey = view.group === undefined ? undefined : groupFoldKey(view.group);
  const whole: WholeFolds | undefined =
    foldKey === undefined
      ? undefined
      : {
          foldAll: () => {
            beforeFoldingAll();
            foldAllUnder(foldKey);
          },
          unfoldAll: () => unfoldAllUnder(foldKey),
        };
  // The headers of the list's tree, as the list on screen holds them, which
  // say which of Fold all and Unfold all the button shows; none while
  // another list loads.
  const [heads, setHeads] = useState<{ here: string; names: readonly string[] }>();
  const headers = heads?.here === here ? heads.names : noHeaders;
  const onHeaders = useCallback((names: readonly string[]) => setHeads({ here, names }), [here]);
  const count = <ListEnd selectAt={setSelectAt} />;
  // The operator's saved views, which name the button by those whose list is
  // on screen, and fill its sheet, which is open while it is mounted, loaded
  // while the list shows.
  const savedViews = useResource(loadSavedViews, { paused: hidden });
  const savedButton = useRef<HTMLButtonElement>(null);
  const [savedOpen, setSavedOpen] = useState(false);
  const openSaved = useCallback(() => setSavedOpen(true), []);
  useSavedViewsOpener(openSaved, !hidden);
  const current = currentViews(savedViews.data?.views ?? [], view);
  return (
    <PaletteProvider known={known}>
      {threadOpen === undefined && <PageHeading visuallyHidden>Threads</PageHeading>}
      <ListHead
        view={view}
        saved={{ name: savedViewsName(current), button: savedButton, open: openSaved }}
        choose={choose}
        search={search}
        field={field}
        searchId={searchId}
        on={on}
        opener={opener}
        openSheet={openSheet}
        sorting={sorting}
        grouping={grouping}
        leave={back.leave}
        picked={back.picked}
        end={
          foldKey !== undefined &&
          whole !== undefined && <ListFoldAll foldKey={foldKey} whole={whole} headers={headers} />
        }
      />
      {/* The search's chip hides while the field shows the search. */}
      <Chips
        chips={field.open ? chips.filter((chip) => chip.key !== "search") : chips}
        remove={(chip) => {
          choose(chip.remove);
          focusHead();
        }}
        end={count}
      />
      {savedOpen && (
        <SavedViewsSheet
          views={savedViews}
          shown={view}
          current={current}
          onClose={() => {
            setSavedOpen(false);
            savedButton.current?.focus();
          }}
        />
      )}
      <FilterSheet
        sheet={sheet}
        heading={sheetHeading}
        opener={opener}
        view={view}
        search={search}
        total={total}
        counts={counts}
        known={known}
        choose={choose}
        reset={reset}
        onClose={() => setSheetOpen(false)}
      />
      <ListBody
        key={here}
        list={{
          view,
          choose: (change) => {
            if (listHref({ ...view, ...change }) !== here) {
              choose(change);
              focusHead();
            }
          },
        }}
        empty={on > 0 ? "No threads match these filters." : "No threads to show."}
        onTotal={onTotal}
        onHeaders={onHeaders}
        back={back}
        count={total}
        selectAt={selectAt}
        head={{
          search: field.show,
          // As pressing Filters, the order, and the grouping do, while the
          // head shows them: not while the search field takes its row.
          filters: () => opener.current?.click(),
          sort: () => openPicker(sorting.current),
          grouping: () => openPicker(grouping.current),
          foldAll: () => whole?.foldAll(),
          unfoldAll: () => whole?.unfoldAll(),
        }}
      />
    </PaletteProvider>
  );
}

// The list's tree, while it is grouped: the key this browser keeps its
// folds under, Fold all and Unfold all, and the headers the list holds.
interface ListFolds {
  foldKey: string;
  whole: WholeFolds;
  headers: readonly string[];
}

// ListEnd is the place at the right end of the chips' row where the list puts
// how many threads the filters keep, as the header checkbox that selects them
// (SelectHead).
function ListEnd({ selectAt }: { selectAt: (place: HTMLElement | null) => void }) {
  return <span ref={selectAt} className="list-end" />;
}

// ListFoldAll is the grouped list's Fold all and Unfold all, which, as one
// button, shows Unfold all once every header the list holds is folded.
function ListFoldAll({ foldKey, whole, headers }: ListFolds) {
  const folds = useFolds(foldKey);
  return <FoldAllControls whole={whole} folded={everyFolded([[folds, headers]])} />;
}

// No headers, while the list is ungrouped or loads.
const noHeaders: readonly string[] = [];

// ListBody is the list as its address names it: flat, a page at a time; or
// grouped, a header for every session, each session's threads loading on their
// own beneath it (SessionThreads.tsx). One polite status region says what the
// list's actions did and, on arrival from a thread page that went back after
// sending, what it sent. The list is mounted afresh for each address, so a list
// chosen afresh starts quiet. It stays mounted as threads open from it, so what
// it said goes as the page moves on, and it loads again on each return to it
// from a thread, so a list gone back to is current, as one mounted afresh would
// be. Side by side it also loads again as each change the page makes lands,
// such as the thread beside it being read, besides its refresh; one at a time,
// hidden behind the thread, it neither refreshes nor loads, and its sessions,
// out of sight, are far from the screen. As its threads change, it holds its
// place, but at its top (PlaceKept). It holds the list's
// selection (useSelection) and its keyboard shortcuts, among them the one that
// selects a row and those that mark threads, which act through the bar; head is
// what the shortcuts acting on the list's head, and on all of its headers, do.
// At its foot, while it holds anything, one bar acts on threads (ListBar): on
// every thread shown (ShownActions) while none is selected, its caption saying
// what the status region says, and on those selected (SelectionActions) while
// any are. Escape within the list clears the selection. It tells the list the
// headers of its tree as it loads (onHeaders), and once it shows its threads,
// settles focus its head owes it (back).
function ListBody({
  list,
  empty,
  onTotal,
  onHeaders,
  back,
  count,
  selectAt,
  head,
}: {
  // The list on screen, which a grouped header's links choose changes to;
  // the body adds its reading again, which a row's own change asks for.
  list: Omit<ListShown, "refresh">;
  empty: string;
  onTotal: (total: number) => void;
  onHeaders: (names: readonly string[]) => void;
  back: BackToList;
  // How many threads the filters keep, while the list has no rows to select.
  count: number | undefined;
  // Where the count and the header checkbox stand, outside the list's rows.
  selectAt: HTMLElement | null;
  head: Pick<ListKeys, "search" | "filters" | "sort" | "grouping" | "foldAll" | "unfoldAll">;
}) {
  const { view } = list;
  const [said, say] = useState("");
  const { pathname } = useLocation();
  useEffect(() => {
    say(takeNotice() ?? "");
  }, [pathname]);
  // Grouped, the list's own request is for its roll-ups, total, and as_of,
  // with a page of one thread, since no page is smaller, which it does not
  // show; each session loads its own threads (SessionThreads.tsx), and the
  // list's own load, on its timer and on each refresh, reloads those
  // unfolded and near the screen beside it.
  const grouped = view.group !== undefined;
  const { sideBySide, hidden, open } = useContext(ListPlace);
  // While the whole list is selected, every load marks the threads started
  // since it was (useSelection), which the selection then leaves out.
  const startedSince = useRef<string>(undefined);
  const sessions = useSessionPages(view, startedSince);
  const { reloadNear } = sessions;
  const pages = usePages<
    ListedThread,
    Omit<ThreadListAnswer, "threads" | "next"> & { since: string | undefined }
  >(
    (cursor, signal) => {
      const since = startedSince.current;
      return Promise.all([
        request<ThreadListAnswer>(
          "GET",
          `/threads${query({
            ...queryOf(view),
            cursor,
            started_since: since,
            ...(grouped ? { limit: 1 } : {}),
          })}`,
          { signal },
        ),
        // reloadNear gives up quietly once a newer load stops it, which
        // would leave the roll-ups alone to answer; the flat list's own
        // answer is whole.
        grouped ? reloadNear().then(() => signal.throwIfAborted()) : undefined,
      ]).then(([{ threads, ...rest }]) => ({ ...rest, rows: threads, since }));
    },
    { paused: hidden },
  );
  const { refresh } = pages;
  const shownList: ListShown = { ...list, refresh };
  // One at a time, the list loads again as it shows again, its load no
  // longer paused.
  const seen = useRef(pathname);
  useEffect(() => {
    const returned = seen.current !== pathname && matchRoute(pathname).name === "threads";
    seen.current = pathname;
    if (sideBySide && returned) {
      refresh();
    }
  }, [sideBySide, pathname, refresh]);
  useEffect(() => {
    if (!sideBySide) {
      return;
    }
    window.addEventListener(changeLanded, refresh);
    return () => window.removeEventListener(changeLanded, refresh);
  }, [sideBySide, refresh]);
  const { data } = pages;
  // The threads loaded: grouped, every session's that shows any, in the
  // order of their headers.
  const { rowsOf } = sessions;
  const shown = useMemo(
    () =>
      data === undefined
        ? undefined
        : {
            ...data,
            rows: grouped
              ? (data.groups?.sessions ?? []).flatMap(
                  (session) => rowsOf(`${session.agent}/${session.session}`) ?? [],
                )
              : distinct(data.rows),
          },
    [data, grouped, rowsOf],
  );
  // Whether the list holds anything to show: grouped, a session to head,
  // whether or not any of its threads has loaded.
  const holds =
    shown !== undefined &&
    (grouped ? (shown.groups?.sessions.length ?? 0) > 0 : shown.rows.length > 0);
  useEffect(() => {
    if (data !== undefined) {
      onTotal(data.total);
    }
  }, [data, onTotal]);
  const headers = useMemo(
    () =>
      shown === undefined || view.group === undefined
        ? noHeaders
        : treeHeaders(shown.rows, shown.groups, view.group),
    [shown, view.group],
  );
  useEffect(() => onHeaders(headers), [headers, onHeaders]);
  // Focus the head owes the list goes to it in the commit that shows its
  // threads: grouped, once no session placed is waiting to find out whether
  // it is near the screen or to load its first page. Until then the list is
  // loading, so an Escape in its head owes it focus too, rather than putting
  // focus on a header that shows before the row that held it.
  const { shown: settle, loading } = back;
  const { waiting, settled } = sessions;
  useLayoutEffect(() => {
    if (shown !== undefined && !waiting()) {
      settle();
    } else {
      loading();
    }
  }, [shown, settle, loading, waiting, settled]);
  const body = useRef<HTMLDivElement>(null);
  // The threads shown, by key: those loaded but for any under a folded
  // header, which renders none. They are read from the rows on the page after
  // every render, before anything can act on them, and as a header folds,
  // which it does by its own state.
  const [rendered, setRendered] = useState<readonly string[]>(noRows);
  const readRendered = useCallback(() => {
    const keys = Array.from(
      body.current?.querySelectorAll<HTMLAnchorElement>("a.thread-link[data-thread]") ?? [],
      (link) => link.dataset.thread ?? "",
    );
    setRendered((current) =>
      current.length === keys.length && current.every((key, index) => key === keys[index])
        ? current
        : keys,
    );
  }, []);
  useLayoutEffect(readRendered);
  useLayoutEffect(() => {
    const shownNow = body.current;
    if (shownNow === null) {
      return;
    }
    const observer = new MutationObserver(readRendered);
    observer.observe(shownNow, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [readRendered]);
  useFollowOpen({
    body,
    sideBySide,
    open,
    address: listHref(view),
    rows: shown?.rows,
    grouped,
    flat: { next: data?.next, loading: pages.loading, failure: pages.failure, more: pages.more },
    sessions: sessions.pages,
  });
  const listed = useMemo(
    () =>
      shown === undefined
        ? undefined
        : {
            total: shown.total,
            asOf: shown.as_of,
            since: shown.since,
            startedSinceCount: shown.started_since_count,
          },
    [shown],
  );
  const selection = useSelection(shown?.rows ?? noRows, listed);
  // As the whole list is selected, the list loads again, its sessions near
  // the screen with it, every other session it holds marked stale, so each
  // reloads under the pin once it comes near; folded away, a session loads
  // nothing. Every thread shown that started since then says so.
  const pinnedAt = selection.pin?.asOf;
  startedSince.current = pinnedAt;
  const { pinReadyOf } = sessions;
  useEffect(() => {
    if (pinnedAt !== undefined) {
      void refresh();
    }
  }, [pinnedAt, refresh]);
  // Whether the rows the list shows were loaded under the pin: a question on
  // the whole list is confirmed only while they were, so it shows what it
  // acts on. The list's own answer and each session near the screen count;
  // the server finds the rest as of the pin. A load that failed shows its own
  // error and Try again meanwhile.
  const pinReady =
    pinnedAt === undefined || (data?.since === pinnedAt && (!grouped || pinReadyOf(pinnedAt)));
  // The threads loaded that show, those under a folded header left out, which
  // the bar's bulk marks act on.
  const shownThreads = useMemo(() => {
    const keys = new Set(rendered);
    return (shown?.rows ?? noRows).filter((thread) => keys.has(threadKey(thread)));
  }, [shown, rendered]);
  // The mark keys' action, which the bar's state gives while the bar shows.
  const marking = useRef<MarkKey>(undefined);
  // Whether the bar owes the rows focus, which they leave to it as they go.
  const focusOwed = useRef(false);
  // The place among the rows of one that went while it held focus, which the
  // row now in its place takes, without scrolling, once the list has changed,
  // unless focus went elsewhere meanwhile; with no row left, the page's
  // heading takes it. A row that goes with the whole list, as another list's
  // address mounts another in its place, has no place to leave, so the
  // page's heading, which stays, takes focus at once: the list going says so
  // before its rows go.
  const focusLeftAt = useRef<number>(undefined);
  const going = useRef(false);
  const page = useRef<HTMLElement>(undefined);
  useLayoutEffect(() => {
    going.current = false;
    page.current = body.current?.closest("main") ?? undefined;
    return () => {
      going.current = true;
    };
  }, []);
  const focusLeft = useCallback((at: number) => {
    if (going.current) {
      page.current?.querySelector<HTMLElement>("h1")?.focus();
    } else {
      focusLeftAt.current = at;
    }
  }, []);
  useLayoutEffect(() => {
    const at = focusLeftAt.current;
    focusLeftAt.current = undefined;
    const focus = document.activeElement;
    if (at === undefined || (focus !== null && focus !== document.body)) {
      return;
    }
    const taking =
      rowInPlace(at) ?? body.current?.closest("main")?.querySelector<HTMLElement>("h1");
    taking?.focus({ preventScroll: true });
  });
  useListShortcuts({
    ...head,
    toggle: selection.toggle,
    mark: (action, current) => marking.current?.(action, current),
  });
  const selectAll = useRef<HTMLInputElement>(null);
  // Where focus goes from the bar as what holds it goes: the header
  // checkbox, or where it is not shown, as once the list is empty, the list's
  // own pane beside a thread, which takes focus there alone, or else the
  // page's heading.
  const fallback = () =>
    selectAll.current ??
    body.current?.closest<HTMLElement>(".list-pane[tabindex]") ??
    body.current?.closest("main")?.querySelector<HTMLElement>("h1");
  return (
    <div
      ref={body}
      {...foldTree}
      onKeyDown={(event) => {
        if (event.key === "Escape" && selection.selecting && !event.defaultPrevented) {
          event.preventDefault();
          selection.clear();
        }
      }}
    >
      <Status>{said}</Status>
      <SelectHead
        selection={selection}
        total={holds ? shown.total : undefined}
        shown={rendered.length}
        checkbox={selectAll}
        count={count}
        empty={shown !== undefined && !holds}
        at={selectAt}
        say={say}
      />
      <PlaceKept by={shown} within={body} />
      <Loadable data={shown} failure={pages.failure} retry={refresh}>
        {({ rows, next, groups, total }) =>
          !holds ? (
            <p className="empty">{empty}</p>
          ) : (
            <ListSelection.Provider value={selection}>
              <RowFocusOwed.Provider value={focusOwed}>
                <RowFocusLeft.Provider value={focusLeft}>
                  {view.group === undefined ? (
                    <>
                      <ul className="threads">
                        {rows.map((thread) => (
                          <ThreadRow key={thread.id} thread={thread} level={2} list={shownList} />
                        ))}
                      </ul>
                      <MoreButton next={next} loading={pages.loading} more={pages.more} />
                    </>
                  ) : (
                    <>
                      <GroupedRows
                        groups={groups}
                        grouping={view.group}
                        list={shownList}
                        pages={sessions.pages}
                      />
                      {groups !== undefined && sessionsLeftOut(groups, total) && (
                        <LeftOut items="sessions">Filter the list to see the others.</LeftOut>
                      )}
                    </>
                  )}
                  <ListBar fallback={fallback} keys={marking} focusOwed={focusOwed}>
                    {(acting) =>
                      selection.selecting ? (
                        <SelectionActions
                          view={view}
                          selection={selection}
                          ready={pinReady}
                          refresh={refresh}
                          say={say}
                          acting={acting}
                        />
                      ) : (
                        <ShownActions
                          view={view}
                          threads={shownThreads}
                          total={total}
                          more={grouped ? shownThreads.length < total : next !== undefined}
                          rest={
                            !grouped
                              ? "more"
                              : groups !== undefined && sessionsLeftOut(groups, total)
                                ? "filter"
                                : "unfold"
                          }
                          refresh={refresh}
                          said={said}
                          say={say}
                          acting={acting}
                        />
                      )
                    }
                  </ListBar>
                </RowFocusLeft.Provider>
              </RowFocusOwed.Provider>
            </ListSelection.Provider>
          )
        }
      </Loadable>
    </div>
  );
}

// No rows, while the list loads, and none shown.
const noRows: never[] = [];

// sessionsLeftOut says whether a grouped list's roll-ups left sessions out,
// past the most they list. They say they left something out (truncated)
// also when, grouped by topic, they left out topics alone; the sessions
// listed then hold every thread the list holds, and otherwise fewer.
function sessionsLeftOut(groups: ThreadGroups, total: number): boolean {
  const listed = groups.sessions.reduce((sum, session) => sum + session.rollup.threads, 0);
  return groups.truncated && listed < total;
}
