import {
  type ThreadGrouping,
  threadGrouping,
  type ThreadSort,
  type ThreadsView,
  threadSort,
} from "@wayfarerlabs/agention-api";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { PickList } from "../../icon-controls.tsx";
import { useFieldShortcuts } from "../../keyboard.tsx";
import { unfiltered } from "../../router.tsx";
import { HeadButton, ReverseCheckbox } from "../list-head.tsx";
import { SearchBox, type SearchText } from "./search.tsx";

// The thread list's head: one row of icon controls, Saved views, Search,
// Filters, the order beside the checkbox reversing it, and the grouping, each
// marked while it is set to anything but its default, Filters with how many
// filters are on, and the checkbox by its own box; then what the list puts
// last in the row (end), grouped, Fold all and Unfold all (FoldAllControls),
// which carry no mark. Saved views, whose name says the views whose list is
// on screen, opens their sheet; it holds no choice, so it carries no mark,
// and it shows its icon alone, since no width the head reaches has room for
// its words beside every other control's with every control set (styles.css,
// .list-head). Search, whose name says the search on, opens the search field
// holding it in place of the row, until it is closed, the one way to edit
// it; the search applied shows beneath, with the other filters, as a chip
// that removes it.

const sortLabel: Record<ThreadSort, string> = {
  priority: "Priority",
  due: "Due",
  effort: "Effort",
  latest: "Latest message",
  created: "Created",
};

// Each order's direction in words: its own, then reversed.
const directionLabel: Record<ThreadSort, [own: string, reversed: string]> = {
  priority: ["Most pressing first", "Least pressing first"],
  due: ["Soonest first", "Latest first"],
  effort: ["Quickest first", "Longest first"],
  latest: ["Newest first", "Oldest first"],
  created: ["Newest first", "Oldest first"],
};

const groupLabel: Record<ThreadGrouping, string> = {
  session_group: "Group",
  session: "Session",
  topic: "Topic",
  agent: "Agent",
};

// Where focus goes once the head shows a change: into the search field,
// selecting what it holds, or back to Search.
type FocusTo = "field" | "search";

// The head's search field: whether it is open, opening it with focus in it,
// selecting what it holds, closing it, and holds on Search and on the
// field's box.
interface HeadSearch {
  open: boolean;
  show: () => void;
  close: () => void;
  button: RefObject<HTMLButtonElement | null>;
  box: RefObject<HTMLInputElement | null>;
}

// useHeadSearch keeps the head's search field. Closing it applies the text
// it holds at once, as Enter does, or, when the search cannot take that text,
// puts back the search applied, which its chip shows; either way focus
// returns to Search.
export function useHeadSearch(search: SearchText, applied: string | undefined): HeadSearch {
  const [open, setOpen] = useState(false);
  // Wrapped in an object of its own each time, so asking again for the same
  // place, as / does with the field already open, moves focus again.
  const [focusTo, setFocusTo] = useState<{ to: FocusTo }>();
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (focusTo === undefined) {
      return;
    }
    if (focusTo.to === "search") {
      button.current?.focus();
      return;
    }
    box.current?.focus();
    box.current?.select();
  }, [focusTo]);
  const show = useCallback(() => {
    setOpen(true);
    setFocusTo({ to: "field" });
  }, []);
  const close = () => {
    if (search.problem === undefined) {
      search.applyNow();
    } else {
      search.reset(applied);
    }
    setOpen(false);
    setFocusTo({ to: "search" });
  };
  return { open, show, close, button, box };
}

// The head's Saved views: its name, a hold on it, and what pressing it
// does, opening the sheet.
interface HeadSavedViews {
  name: string;
  button: RefObject<HTMLButtonElement | null>;
  open: () => void;
}

// ListHead is the thread list's head. Choosing another order takes it in its
// own direction. Escape on any of its controls but the search field, which
// keeps its own, leaves the head for the list (leave), and so does a pick of
// the order or the grouping, once the list picked shows (picked); a choice
// made by keys browsing a closed pick list's options leaves focus there, so
// they go on browsing.
export function ListHead({
  view,
  saved,
  choose,
  search,
  field,
  searchId,
  on,
  opener,
  openSheet,
  sorting,
  grouping,
  leave,
  picked,
  end,
}: {
  view: ThreadsView;
  saved: HeadSavedViews;
  choose: (change: Partial<ThreadsView>) => void;
  search: SearchText;
  field: HeadSearch;
  searchId: string;
  // How many filters are on.
  on: number;
  // Filters, which opens the sheet.
  opener: RefObject<HTMLButtonElement | null>;
  openSheet: () => void;
  // The order's select and the grouping's.
  sorting: RefObject<HTMLSelectElement | null>;
  grouping: RefObject<HTMLSelectElement | null>;
  // Puts focus on the list at once.
  leave: () => void;
  // Puts focus on the list once the list a pick chose shows, unless it has
  // left the pick list meanwhile.
  picked: (from: HTMLElement | null) => void;
  // What stands last in the row, after its other controls.
  end?: ReactNode;
}) {
  const keys = useFieldShortcuts("List head", { leaveListHead: leave });
  if (field.open) {
    return (
      <div className="list-head">
        <div className="list-search">
          <SearchBox
            search={search}
            id={searchId}
            label="Search threads"
            box={field.box}
            done={field.close}
          />
          <HeadButton icon="close" shown="Close" name="Close search" onClick={field.close} />
        </div>
      </div>
    );
  }
  return (
    <div className="list-head" onKeyDown={keys}>
      <HeadButton
        icon="bookmark"
        name={saved.name}
        button={saved.button}
        popup="dialog"
        onClick={saved.open}
      />
      <HeadButton
        icon="search"
        shown="Search"
        name={view.search === undefined ? "Search" : `Search, "${view.search}"`}
        marked={view.search !== undefined}
        button={field.button}
        onClick={field.show}
      />
      <HeadButton
        icon="filters"
        shown="Filters"
        name={on > 0 ? `Filters, ${on} on` : "Filters"}
        count={on}
        button={opener}
        popup="dialog"
        onClick={openSheet}
      />
      <div className="sort-control">
        <PickList
          icon="sort"
          label="Sort"
          value={view.sort}
          options={threadSort.options.map((each) => ({ value: each, label: sortLabel[each] }))}
          marked={view.sort !== unfiltered.sort}
          select={sorting}
          choose={(value, browsed) => {
            if (!browsed) {
              picked(sorting.current);
            }
            choose({ sort: threadSort.safeParse(value).data ?? view.sort, reverse: false });
          }}
        />
        <ReverseCheckbox
          labels={directionLabel[view.sort]}
          reverse={view.reverse}
          onReverse={() => choose({ reverse: !view.reverse })}
        />
      </div>
      <PickList
        icon="group"
        label="Group"
        value={view.group ?? ""}
        options={[
          { value: "", label: "Flat" },
          ...threadGrouping.options.map((each) => ({ value: each, label: groupLabel[each] })),
        ]}
        marked={view.group !== undefined}
        select={grouping}
        choose={(value, browsed) => {
          if (!browsed) {
            picked(grouping.current);
          }
          choose({ group: threadGrouping.safeParse(value).data });
        }}
      />
      {end}
    </div>
  );
}
