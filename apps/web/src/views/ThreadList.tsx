import {
  type GroupsAndTags,
  type ThreadCounts,
  threadFilters,
  type ThreadList as ThreadListAnswer,
  type ThreadsView,
} from "@wayfarerlabs/agention-api";
import {
  type ReactNode,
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
import { Loadable, MoreButton, PageHeading, Status, usePageTitle } from "../components.tsx";
import { useFollowing, usePages, useResource } from "../data.ts";
import { everyFolded, foldAllUnder, unfoldAllUnder, useFolds } from "../device.ts";
import { plural } from "../format.tsx";
import { openPicker } from "../icon-controls.tsx";
import { useMedia } from "../media.ts";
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
import { ListSelection, threadKey, touch, useSelection } from "./list/selection.tsx";
import { SelectHead, SelectionActions } from "./list/SelectionControls.tsx";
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
// shows beneath as a chip that removes it. How many threads the filters keep
// stands at the right end of the row just above the first thread (ListEnd).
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
  // How many threads the filters keep stands at the right end of the row
  // just above the first thread: with a mouse or a trackpad the row holding
  // Select all, and on a touch screen, where no checkbox stands beside a row
  // until a selection starts, the chips' row, which holds it alone while no
  // filter is on, with Select all just before it (selectAt), so neither
  // takes a row of its own.
  const onTouch = useMedia(touch);
  const [selectAt, setSelectAt] = useState<HTMLElement | null>(null);
  // Fold all and Unfold all reach the headers of the list's grouping alone,
  // each grouping folding apart; ungrouped, there are none.
  const grouped = view.group === undefined ? undefined : groupFoldKey(view.group);
  const whole: WholeFolds | undefined =
    grouped === undefined
      ? undefined
      : {
          foldAll: () => {
            beforeFoldingAll();
            foldAllUnder(grouped);
          },
          unfoldAll: () => unfoldAllUnder(grouped),
        };
  // The headers of the list's tree, as the list on screen holds them, which
  // say which of Fold all and Unfold all the button shows; none while
  // another list loads.
  const [heads, setHeads] = useState<{ here: string; names: readonly string[] }>();
  const headers = heads?.here === here ? heads.names : noHeaders;
  const onHeaders = useCallback((names: readonly string[]) => setHeads({ here, names }), [here]);
  const count = <ListEnd total={total} selectAt={onTouch ? setSelectAt : undefined} />;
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
          grouped !== undefined &&
          whole !== undefined && <ListFoldAll foldKey={grouped} whole={whole} headers={headers} />
        }
      />
      {/* The search's chip hides while the field shows the search. */}
      <Chips
        chips={field.open ? chips.filter((chip) => chip.key !== "search") : chips}
        remove={(chip) => {
          choose(chip.remove);
          focusHead();
        }}
        end={onTouch ? count : undefined}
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
        count={onTouch ? undefined : count}
        selectAt={onTouch ? selectAt : null}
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

// ListEnd is what stands at the right end of the row just above the list's
// first thread or header: how many threads the filters keep, and on a touch
// screen, the place for Select all just before it (selectAt), which the list
// fills while it has rows (SelectHead).
function ListEnd({
  total,
  selectAt,
}: {
  total: number | undefined;
  selectAt?: ((place: HTMLElement | null) => void) | undefined;
}) {
  return (
    <span className="list-end">
      {selectAt !== undefined && <span ref={selectAt} className="select-place" />}
      <ListTotal total={total} />
    </span>
  );
}

// ListFoldAll is the grouped list's Fold all and Unfold all, which, as one
// button, shows Unfold all once every header the list holds is folded.
function ListFoldAll({ foldKey, whole, headers }: ListFolds) {
  const folds = useFolds(foldKey);
  return <FoldAllControls whole={whole} folded={everyFolded([[folds, headers]])} />;
}

// No headers, while the list is ungrouped or loads.
const noHeaders: readonly string[] = [];

// ListTotal says how many threads the filters keep, or nothing while that is
// not known, in plain text read in place, in a box that keeps one width
// either way (styles.css, .list-total).
function ListTotal({ total }: { total: number | undefined }) {
  return <p className="list-total">{total === undefined ? "" : plural(total, "thread")}</p>;
}

// ListBody is the list as its address names it, a page at a time, flat or
// grouped. One polite status region says what the list's actions did and, on
// arrival from a thread page that went back after sending, what it sent. The
// list is mounted afresh for each address, so a list chosen afresh starts
// quiet. Side by side it stays mounted as threads open beside it, so what it
// said goes as the page moves on, and it loads again on each return to it
// from a thread, so a list gone back to is current, as one mounted afresh
// would be, and as each change the page makes lands, such as the thread
// beside it being read, besides its refresh. It holds the list's selection
// (useSelection) and its keyboard shortcuts, among them the one that selects
// a row and those that mark threads, which act through the bar; head is what
// the shortcuts acting on the list's head, and on all of its headers, do. At
// its foot, while it has rows, one bar acts on threads (ListBar): on every
// thread shown (ShownActions) while none is selected, its caption saying
// what the status region says, and on those selected (SelectionActions)
// while any are. Escape within the list clears the selection. It tells the
// list the headers of its tree as it loads (onHeaders), and once it shows its
// threads, settles focus its head owes it (back).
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
  // What stands at the end of the row holding Select all, as it loads too.
  count: ReactNode;
  // On a touch screen, where Select all stands, outside the list's own rows.
  selectAt: HTMLElement | null;
  head: Pick<ListKeys, "search" | "filters" | "sort" | "grouping" | "foldAll" | "unfoldAll">;
}) {
  const { view } = list;
  const [said, say] = useState("");
  const { pathname } = useLocation();
  useEffect(() => {
    say(takeNotice() ?? "");
  }, [pathname]);
  const pages = usePages<ListedThread, Omit<ThreadListAnswer, "threads" | "next">>(
    (cursor, signal) =>
      request<ThreadListAnswer>("GET", `/threads${query({ ...queryOf(view), cursor })}`, {
        signal,
      }).then(({ threads, ...rest }) => ({ ...rest, rows: threads })),
  );
  const beside = useContext(ListBeside) !== undefined;
  const { refresh } = pages;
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
  const shown = useMemo(
    () => (data === undefined ? undefined : { ...data, rows: distinct(data.rows) }),
    [data],
  );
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
  // threads.
  const { shown: settle } = back;
  useLayoutEffect(() => {
    if (shown !== undefined) {
      settle();
    }
  }, [shown, settle]);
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
  const shownKeys = useMemo(() => new Set(rendered), [rendered]);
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
  // Where focus goes from the bar as what it holds goes: the header
  // checkbox, or where it is not shown, as once the list is empty, the
  // list's own pane beside a thread, which takes focus there alone, or else
  // the page's heading.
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
        total={shown !== undefined && shown.rows.length > 0 ? shown.total : undefined}
        checkbox={selectAll}
        count={count}
        at={selectAt}
      />
      <Loadable data={shown} failure={pages.failure} retry={pages.refresh}>
        {({ rows, next, groups, total, as_of: asOf }) =>
          rows.length === 0 ? (
            <p className="empty">{empty}</p>
          ) : (
            <ListSelection.Provider value={selection}>
              <RowFocusOwed.Provider value={focusOwed}>
                {view.group === undefined ? (
                  <ul className="threads">
                    {rows.map((thread) => (
                      <ThreadRow key={thread.id} thread={thread} level={2} list={list} />
                    ))}
                  </ul>
                ) : (
                  <GroupedRows threads={rows} groups={groups} grouping={view.group} list={list} />
                )}
                <MoreButton next={next} loading={pages.loading} more={pages.more} />
                <ListBar fallback={fallback} keys={marking} focusOwed={focusOwed}>
                  {(acting) =>
                    selection.selecting ? (
                      <SelectionActions
                        view={view}
                        selection={selection}
                        total={total}
                        asOf={asOf}
                        refresh={pages.refresh}
                        say={say}
                        acting={acting}
                      />
                    ) : (
                      <ShownActions
                        view={view}
                        threads={rows.filter((thread) => shownKeys.has(threadKey(thread)))}
                        total={total}
                        more={next !== undefined}
                        refresh={pages.refresh}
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
