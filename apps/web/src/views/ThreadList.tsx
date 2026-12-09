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
import { ListBeside } from "./side-by-side.tsx";
import { Chips, chipsOf } from "./list/Chips.tsx";
import { FilterSheet } from "./list/FilterSheet.tsx";
import { RowFocusOwed } from "./list/focus-owed.ts";
import { groupFoldKey, GroupedRows, treeHeaders } from "./list/Groups.tsx";
import { ListBar, type MarkKey, ShownActions } from "./list/ListBar.tsx";
import { distinct, type ListedThread } from "./list/listing.ts";
import { ListHead, useHeadSearch } from "./list/ListHead.tsx";
import { useSearchText } from "./list/search.tsx";
import { SavedViewsSheet, savedViewsName } from "./list/SavedViews.tsx";
import { ListSelection, threadKey, useSelection } from "./list/selection.tsx";
import { SelectHead, SelectionActions } from "./list/SelectionControls.tsx";
import { useSessionPages } from "./list/SessionThreads.tsx";
import { type ListKeys, useListShortcuts } from "./list/shortcuts.ts";
import { ThreadRow } from "./list/ThreadRow.tsx";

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
  // The page has one title and one level-one heading: side by side, the
  // thread's while one is open beside the list, and the list's otherwise.
  const threadBeside = useContext(ListBeside)?.open !== undefined;
  usePageTitle(threadBeside ? undefined : "Threads");
  // Choosing a filter, an order or a grouping shows that list in place of
  // this one (showList), so going back leaves the list rather than stepping
  // through every choice. Choosing a search, as removing its chip does,
  // replaces any search still being typed; choosing anything else applies
  // that search first, so the choice keeps it.
  const search = useSearchText(view, (text) => showList({ ...currentListView(), search: text }));
  const choose = (change: Partial<ThreadsView>) => {
    if ("search" in change) {
      search.reset(change.search);
    } else {
      search.applyNow();
    }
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
  // The sheet's counts load while it is open, and again after each change.
  const [sheetOpen, setSheetOpen] = useState(false);
  const openSheet = () => {
    sheet.current?.showModal();
    setSheetOpen(true);
    // On the heading, not the search box, so a phone's keyboard does not
    // rise over the sheet as it opens.
    sheetHeading.current?.focus();
  };
  const counts = useFollowing(filters, sheetOpen, () =>
    request<ThreadCounts>("GET", `/threads/counts${filters}`),
  );
  // The operator's groups and tags, which name the groups chosen, say which
  // groups and tags are gone and color them, loaded while the sheet is open,
  // either filter is on or the list is grouped by session group.
  const naming =
    view.session_group !== undefined || view.tag !== undefined || view.group === "session_group";
  const known = useFollowing(`${filters}|${sheetOpen}`, sheetOpen || naming, () =>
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
  // on screen, and fill its sheet, open while it is mounted.
  const savedViews = useResource(loadSavedViews);
  const savedButton = useRef<HTMLButtonElement>(null);
  const [savedOpen, setSavedOpen] = useState(false);
  const openSaved = useCallback(() => setSavedOpen(true), []);
  useSavedViewsOpener(openSaved);
  const current = currentViews(savedViews.data?.views ?? [], view);
  return (
    <PaletteProvider known={known}>
      {!threadBeside && <PageHeading visuallyHidden>Threads</PageHeading>}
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
// chosen afresh starts quiet. Side by side it stays mounted as threads open
// beside it, so what it said goes as the page moves on, and it loads again on
// each return to it from a thread, so a list gone back to is current, as one
// mounted afresh would be, and as each change the page makes lands, such as the
// thread beside it being read, besides its refresh. It holds the list's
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
  // The list on screen, which a grouped header's links choose changes to.
  list: ListShown;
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
  const sessions = useSessionPages(view);
  const { reloadNear } = sessions;
  const pages = usePages<ListedThread, Omit<ThreadListAnswer, "threads" | "next">>(
    (cursor, signal) =>
      Promise.all([
        request<ThreadListAnswer>(
          "GET",
          `/threads${query({ ...queryOf(view), cursor, ...(grouped ? { limit: 1 } : {}) })}`,
          { signal },
        ),
        // reloadNear gives up quietly once a newer load stops it, which
        // would leave the roll-ups alone to answer; the flat list's own
        // answer is whole.
        grouped ? reloadNear().then(() => signal.throwIfAborted()) : undefined,
      ]).then(([{ threads, ...rest }]) => ({ ...rest, rows: threads })),
  );
  const { refresh } = pages;
  const beside = useContext(ListBeside) !== undefined;
  const seen = useRef(pathname);
  useEffect(() => {
    const returned = seen.current !== pathname && matchRoute(pathname).name === "threads";
    seen.current = pathname;
    if (beside && returned) {
      refresh();
    }
  }, [beside, pathname, refresh]);
  useEffect(() => {
    if (!beside) {
      return;
    }
    window.addEventListener(changeLanded, refresh);
    return () => window.removeEventListener(changeLanded, refresh);
  }, [beside, refresh]);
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
  const selection = useSelection(shown?.rows ?? noRows, rendered);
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
  useListShortcuts({
    ...head,
    toggle: selection.toggle,
    mark: (action, current) => marking.current?.(action, current),
  });
  const selectAll = useRef<HTMLInputElement>(null);
  // Where focus goes from the bar, and from the button in the banner beneath
  // the header checkbox, as what holds it goes: the header checkbox, or
  // where it is not shown, as once the list is empty, the list's own pane
  // beside a thread, which takes focus there alone, or else the page's
  // heading.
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
        checkbox={selectAll}
        count={count}
        empty={shown !== undefined && !holds}
        at={selectAt}
        leaveTo={fallback}
      />
      <Loadable data={shown} failure={pages.failure} retry={refresh}>
        {({ rows, next, groups, total, as_of: asOf }) =>
          !holds ? (
            <p className="empty">{empty}</p>
          ) : (
            <ListSelection.Provider value={selection}>
              <RowFocusOwed.Provider value={focusOwed}>
                {view.group === undefined ? (
                  <>
                    <ul className="threads">
                      {rows.map((thread) => (
                        <ThreadRow key={thread.id} thread={thread} level={2} list={list} />
                      ))}
                    </ul>
                    <MoreButton next={next} loading={pages.loading} more={pages.more} />
                  </>
                ) : (
                  <>
                    <GroupedRows
                      groups={groups}
                      grouping={view.group}
                      list={list}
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
                        total={total}
                        asOf={asOf}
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
