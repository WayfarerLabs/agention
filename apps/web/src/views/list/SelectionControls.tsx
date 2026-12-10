import {
  type MatchingThreadActionInput,
  maxActionThreads,
  statusKept,
  type ThreadAction,
  type ThreadActionInput,
  type ThreadActionResult,
  type ThreadCounts,
  threadFilters,
  type ThreadSummary,
  type ThreadsView,
} from "@wayfarerlabs/agention-api";
import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiFailure, query, request } from "../../api.ts";
import { BarButton, BarCaption, BarSlots } from "../../action-bar.tsx";
import { Confirmation, focusLeftWith } from "../../components.tsx";
import type { IconName } from "../../icons.tsx";
import { useFollowing } from "../../data.ts";
import { plural } from "../../format.tsx";
import { queryOf } from "../../router.tsx";
import { actionLabel, actOn, outcome, targetsOf } from "./actions.ts";
import { type BarActing, rowOf, useMarkKeys, withFocus } from "./ListBar.tsx";
import type { Listed, Selection } from "./selection.tsx";

// The selection's controls: the header checkbox, labelled with the count,
// selecting the whole list; and the actions the bar at the list's foot holds
// while anything is selected, which act on what is.

// The reason the header checkbox gives, while the list holds more than one
// action takes, for selecting nothing.
const tooManyToSelect = `Narrow the filters to select them all: at most ${maxActionThreads} at once`;

// SelectHead is the list's header checkbox, which selects the whole list:
// every thread the filters keep, shown, under a folded header, or not loaded
// yet. It is labelled with how many threads that is, and how many are shown
// while fewer show, its name going on to say what it selects, so the name
// begins with the words it shows. It is checked while every thread is
// selected, mixed while some are, and empty while none is; pressed while
// checked it clears the selection, and otherwise selects the whole list. While
// the list holds more threads than one action takes, it selects nothing, and
// says why, as its tooltip and, pressed, in the status line (say), unless
// everything is already selected, which it can still clear: marked
// aria-disabled rather than disabled, so focus the bar sends it as the
// selection clears, and focus on it as it clears, stays. The checkbox stands
// in the place the list gives it at the end of the chips' row (at), so it
// takes no row of its own.
// While the list loads, the place holds the count (count) with the
// checkbox's room unseen, so the row stands still as the list arrives; a list
// with no rows shows the count alone.
export function SelectHead({
  selection,
  total,
  shown,
  count,
  empty,
  checkbox,
  at,
  say,
}: {
  selection: Selection;
  // How many threads the list holds, while it has rows.
  total: number | undefined;
  // How many threads are shown, those under a folded header and those not
  // loaded left out.
  shown: number;
  // How many threads the filters keep, shown while the list has no rows.
  count: number | undefined;
  // Whether the list has loaded with no rows.
  empty: boolean;
  checkbox: RefObject<HTMLInputElement | null>;
  // Where the checkbox stands, once that place is shown.
  at: HTMLElement | null;
  say: (text: string) => void;
}) {
  const { selected } = selection;
  const indeterminate = selected === "some";
  const shownId = useId();
  const reasonId = useId();
  useLayoutEffect(() => {
    if (checkbox.current !== null) {
      checkbox.current.indeterminate = indeterminate;
    }
  });
  if (total === undefined) {
    // While the list loads, the checkbox's room is held unseen, and, while the
    // count is not yet known, a one-digit count's; a list with no rows shows
    // its count alone.
    return (
      at !== null &&
      createPortal(
        <span className="check select-all">
          {!empty && (
            <input type="checkbox" className="holding" disabled tabIndex={-1} aria-hidden="true" />
          )}
          {count === undefined && (
            <span className="holding" aria-hidden="true">
              {plural(0, "thread")}
            </span>
          )}
          <ListTotal total={count} />
        </span>,
        at,
      )
    );
  }
  const unavailable = total > maxActionThreads && selected !== "all";
  // Described by how many are shown, while fewer show, and by why it is
  // unavailable, while it is.
  const describedBy = [
    shown < total ? shownId : undefined,
    unavailable ? reasonId : undefined,
  ].filter((id) => id !== undefined);
  const selectAll = (
    <label className="check select-all" title={unavailable ? tooManyToSelect : undefined}>
      <input
        ref={checkbox}
        type="checkbox"
        aria-label={`${plural(total, "thread")}, select all`}
        aria-describedby={describedBy.length === 0 ? undefined : describedBy.join(" ")}
        checked={selected === "all"}
        aria-disabled={unavailable || undefined}
        onChange={(event) => {
          if (unavailable) {
            // A press clears the mixed mark, which no render follows to restore.
            event.currentTarget.indeterminate = indeterminate;
            say(`${tooManyToSelect}.`);
          } else {
            selection.selectAll(selected !== "all");
          }
        }}
      />
      <ListTotal total={total} shown={shown} shownId={shownId} />
      {unavailable && (
        <span id={reasonId} className="visually-hidden">
          {tooManyToSelect}
        </span>
      )}
    </label>
  );
  return at !== null && createPortal(selectAll, at);
}

// ListTotal says how many threads the filters keep, or nothing while that is
// not known, and how many are shown while fewer show, in plain text read in
// place, in the header checkbox's box, which keeps one width either way
// (styles.css, .list-end .select-all).
function ListTotal({
  total,
  shown,
  shownId,
}: {
  total: number | undefined;
  shown?: number;
  shownId?: string;
}) {
  return (
    <>
      <span className="list-total">{total === undefined ? "" : plural(total, "thread")}</span>
      {total !== undefined && shown !== undefined && shown < total && (
        <span id={shownId} className="list-shown">
          {shown} shown
        </span>
      )}
    </>
  );
}

// Each action's button in the bar: its icon, and the short label it shows
// in place of its full name.
const actionFace: Record<ThreadAction, { icon: IconName; label: string }> = {
  read: { icon: "read", label: "Read" },
  unread: { icon: "unread", label: "Unread" },
  read_and_archive: { icon: "archive", label: "Archive" },
  decline_read_and_archive: { icon: "decline", label: "Decline" },
};

// What started an action: its button, or a mark key, pressed on a row, named
// by its thread's key, or with focus elsewhere.
type Started = "button" | { row: string | undefined };

// What an action acts on: the threads selected, each through the latest
// message the list showed; or every thread the filters keep but those
// excepted, as of the list's as_of.
type Acted =
  | { threads: ThreadActionInput["threads"] }
  | { matching: Omit<MatchingThreadActionInput, "action"> };

// The question an action on the whole list asks before it acts, as it always
// does: acting says how many threads it acts on, and total how many the
// filters kept as it was selected; holding is how many of those it acts on
// hold an ask open to the operator, when known.
function wholeQuestion(
  action: ThreadAction,
  { acting, total }: { acting: number; total: number },
  holding: number | undefined,
): string {
  const all =
    acting === total
      ? `all ${plural(total, "thread")} that match`
      : `${acting} of the ${plural(total, "thread")} that match`;
  switch (action) {
    case "read":
      return `Mark ${all} read?`;
    case "unread":
      return `Mark ${all} unread?`;
    case "read_and_archive":
      return `Mark read and archive ${all}?`;
    case "decline_read_and_archive":
      return holding === undefined
        ? `Decline every ask open to you in ${all}, then mark read and archive them?`
        : `Decline every ask open to you in the ${plural(holding, "thread")} of them holding ` +
            `one, then mark read and archive ${all}?`;
  }
}

// The question an action on the threads picked asks before it acts, if it
// asks one: declining does, since it answers the agents.
function pickedQuestion(
  action: ThreadAction,
  chosen: readonly ThreadSummary[],
): string | undefined {
  if (action !== "decline_read_and_archive") {
    return undefined;
  }
  const asking = chosen.filter((thread) => thread.open_asks.count > 0);
  const asks = asking.reduce((sum, thread) => sum + thread.open_asks.count, 0);
  return (
    `Decline ${plural(asks, "ask")} in ${plural(asking.length, "thread")}, ` +
    `then mark read and archive ${plural(chosen.length, "thread")}?`
  );
}

// Why a question on the whole list waits, which it adds while its Confirm
// waits for the rows the list shows to load under the pin, and which a press
// of that Confirm says: true whether the load is under way or failed, as the
// list then shows.
const confirmWaits = "Confirm waits until the list has loaded the threads selected.";

// SelectionActions is what the bar at the list's foot holds while threads are selected: Clear,
// leading, then the actions on the threads selected, each in its fixed place, Decline among them,
// disabled while no thread selected holds an ask open to the operator. An action acts in one
// request: on the threads picked, each through the latest message the list showed, at most as many
// as one action takes; or, with the whole list selected, on every thread the filters keep as of the
// as_of it was selected at but those excepted. Declining the threads picked, and any action on the
// whole list, ask first, in the bar's place, and what they act on is taken as they ask, so what is
// sent is what was on screen; the question closes as the operator changes the selection. A question
// on the whole list is confirmed only while the rows the list shows were loaded under the pin
// (ready), its Confirm waiting meanwhile, and saying why when pressed. Refused as stale, an action
// on the whole list drops the exceptions the server names as no longer kept, loads the list afresh,
// pins the whole list to it, and asks again at once, unless that is more than one action takes. An
// action stays under way until the list has tried to load afresh; once it is done it says what it
// did and clears the selection, so what the bar offers then is what the list holds, or, when that
// load failed, the list's own error and its retry show. Focus it left goes back to its button while
// the selection stays, as when it failed. Focus in the bar as the selection clears, as Clear clears
// it, goes where the bar sends it. The mark keys choose Mark read or Mark unread, as their buttons
// do, while those could. Pressed on a row, focus goes back to it, or the row in its place should it
// leave the list, where it would go back to the button: once the action is done, and once its
// question is answered with Cancel. Pressed with focus elsewhere, as in the thread beside the list,
// focus stays there unless a question takes it.
export function SelectionActions({
  view,
  selection,
  ready,
  refresh,
  say,
  acting,
}: {
  view: ThreadsView;
  selection: Selection;
  // Whether the rows the list shows were loaded under the whole list's pin,
  // or no pin is taken.
  ready: boolean;
  refresh: () => Promise<boolean>;
  say: (text: string) => void;
  acting: BarActing;
}) {
  const { bar, pending, run, press, fromRow, leave, keys } = acting;
  // Focus is still in the bar as these actions go, before they leave it.
  useLayoutEffect(() => {
    const shown = bar.current;
    return () => {
      if (shown?.contains(document.activeElement) === true) {
        leave();
      }
    };
  }, [bar, leave]);
  const [asking, setAsking] = useState<{
    action: ThreadAction;
    acted: Acted;
    question: string;
    submitted: number;
    started: Started;
  }>();
  // The button of an action, which a question asked first stands in place
  // of.
  const buttonOf = (chosen: ThreadAction) =>
    bar.current?.querySelector<HTMLButtonElement>(`button[data-action="${chosen}"]`);
  // Once a question is answered with Cancel and the actions are back, focus
  // returns to the action that asked it, or the row its key was pressed on,
  // unless the operator has put it elsewhere; answered with the action, it
  // returns once that is done.
  const lastAsked = useRef<{ action: ThreadAction; started: Started }>(undefined);
  useLayoutEffect(() => {
    const before = lastAsked.current;
    lastAsked.current = asking;
    if (asking === undefined && before !== undefined && !pending && focusLeftWith(bar.current)) {
      const row = before.started === "button" ? undefined : rowOf(before.started.row);
      (row ?? buttonOf(before.action))?.focus();
    }
  }, [asking]);
  const { chosen, pin, count } = selection;
  // The threads unselected from the whole list, while it is selected.
  const excepted = pin === undefined ? [] : selection.marked;
  // How many threads that match hold an ask open to the operator, those
  // excepted left out, for the question declining the whole list asks: every
  // one or none while the filters keep a status, and otherwise as the list's
  // counts give it now.
  const filtersQuery = query(queryOf(view, threadFilters.shape));
  const kept = statusKept(view);
  const counts = useFollowing(filtersQuery, pin !== undefined && kept === undefined, () =>
    request<ThreadCounts>("GET", `/threads/counts${filtersQuery}`),
  );
  const exceptedHolding = excepted.filter((thread) => thread.open_asks.count > 0).length;
  // Of the whole list selected as it held total threads, those it acts on
  // that hold an ask open to the operator, never more than it acts on.
  const holdingOf = (total: number) => {
    const open = kept === undefined ? counts?.status.open : kept === "open" ? total : 0;
    return open === undefined
      ? undefined
      : Math.min(Math.max(open - exceptedHolding, 0), total - excepted.length);
  };
  // One action takes at most maxActionThreads, and on the whole list the
  // server counts every thread the filters keep, those excepted among them.
  const tooManyFor = (whole: Listed | undefined) =>
    whole === undefined ? chosen.length > maxActionThreads : whole.total > maxActionThreads;
  const tooMany = tooManyFor(pin);

  // An action on the whole list, refused as stale, asks again once the list
  // has loaded afresh, pinned to it.
  const [askAgain, setAskAgain] = useState<{ action: ThreadAction; started: Started }>();
  // Whether the list's status region says why a Confirm waits.
  const saidWaits = useRef(false);
  // submitted is the selection's revision as the action took what it acts
  // on, so one that lands after the operator chose again clears nothing;
  // started, what started it, where focus then goes back.
  const perform = async (
    chosenAction: ThreadAction,
    acted: Acted,
    submitted: number,
    started: Started,
  ) => {
    // Confirmed only while the selection stands as it asked, and on the
    // whole list only while the list shows what it acts on.
    if (selection.revision() !== submitted) {
      return;
    }
    if ("matching" in acted && !ready) {
      saidWaits.current = true;
      say(confirmWaits);
      return;
    }
    if (started === "button") {
      press(() => buttonOf(chosenAction));
    } else if (started.row !== undefined) {
      fromRow(started.row);
    } else if (asking !== undefined) {
      // A key pressed away from any row asked first, so focus is on the
      // question's answer, which goes as the actions come back: it returns
      // to the action, as a Cancel does.
      press(() => buttonOf(chosenAction));
    }
    setAsking(undefined);
    saidWaits.current = false;
    say("");
    const send = async (csrf: string | undefined) => {
      if ("threads" in acted) {
        return actOn(chosenAction, acted.threads, csrf);
      }
      try {
        return await request<ThreadActionResult>("POST", "/threads/actions/matching", {
          csrf,
          body: { action: chosenAction, ...acted.matching } satisfies MatchingThreadActionInput,
        });
      } catch (failure) {
        if (failure instanceof ApiFailure && failure.code === "stale") {
          return { stale: failure.unmatched ?? [] };
        }
        throw failure;
      }
    };
    const done = await run(actionLabel[chosenAction], async (csrf) => {
      const result = await send(csrf);
      return { result, loaded: await refresh() };
    });
    if (done === undefined) {
      // The server may have acted before the answer was lost, as when the
      // connection dropped, so the list shows what it holds now.
      void refresh();
      return;
    }
    if ("stale" in done.result) {
      say("The threads that match have changed since you chose. Look again before you confirm.");
      // Asked again only from the list loaded afresh, and only while the
      // selection is as it was, less the exceptions the filters no longer
      // keep; a load that failed shows why instead.
      if (done.loaded && selection.revision() === submitted) {
        selection.dropExceptions(done.result.stale);
        setAskAgain({ action: chosenAction, started });
      }
      return;
    }
    say(outcome(chosenAction, done.result));
    selection.clearIf(submitted);
  };

  // choose takes what an action acts on: the threads picked, or the whole
  // list as pinned (whole), which always asks first, and acts at once on the
  // threads picked unless its question asks.
  const choose = (chosenAction: ThreadAction, started: Started, whole = pin) => {
    const submitted = selection.revision();
    if (whole === undefined) {
      const asked = pickedQuestion(chosenAction, chosen);
      const acted: Acted = { threads: targetsOf(chosen) };
      if (asked === undefined) {
        void perform(chosenAction, acted, submitted, started);
      } else {
        setAsking({ action: chosenAction, acted, question: asked, submitted, started });
      }
      return;
    }
    const acted: Acted = {
      matching: {
        filters: threadFilters.parse(queryOf(view, threadFilters.shape)),
        as_of: whole.asOf,
        expected: whole.total,
        ...(excepted.length === 0
          ? {}
          : { except: excepted.map((thread) => ({ thread_id: thread.id })) }),
      },
    };
    const acting = { acting: whole.total - excepted.length, total: whole.total };
    const asked = wholeQuestion(chosenAction, acting, holdingOf(whole.total));
    setAsking({ action: chosenAction, acted, question: asked, submitted, started });
  };

  // Asked again, the whole list is pinned to the list as it loaded afresh,
  // and asks again at once, its Confirm waiting until the list has loaded
  // under that pin, unless it then holds more than one action takes, as the
  // bar then says, or nothing is left selected.
  useEffect(() => {
    if (askAgain === undefined) {
      return;
    }
    setAskAgain(undefined);
    const whole = selection.repin();
    if (whole !== undefined && !tooManyFor(whole)) {
      choose(askAgain.action, askAgain.started, whole);
    }
    // choose is this render's, with the list as it loaded afresh.
  }, [askAgain]);

  // An open question goes as the operator changes the selection, since what
  // it would act on is no longer what is selected.
  useEffect(() => {
    if (asking !== undefined && selection.revision() !== asking.submitted) {
      setAsking(undefined);
    }
  });

  // Why a Confirm waited, once said, goes as the question does or as Confirm
  // is ready.
  useEffect(() => {
    if (saidWaits.current && (asking === undefined || ready)) {
      saidWaits.current = false;
      say("");
    }
  }, [asking, ready]);
  // And as the bar goes with the selection, since the status region stays.
  useEffect(
    () => () => {
      if (saidWaits.current) {
        say("");
      }
    },
    [],
  );

  useMarkKeys(keys, (chosenAction, current) => {
    if (asking === undefined && !pending && !tooMany) {
      choose(chosenAction, { row: withFocus(current) });
    }
  });

  // While a question on the whole list is open, its Confirm waits until the
  // rows the list shows were loaded under the pin, and it says so meanwhile.
  const waiting = asking !== undefined && "matching" in asking.acted && !ready;
  const declining =
    pin !== undefined
      ? holdingOf(pin.total) !== 0
      : chosen.some((each) => each.open_asks.count > 0);
  return (
    <>
      {asking !== undefined ? (
        // Escape answers the question with Cancel, before it would clear the
        // selection.
        <div
          className="bar-confirm"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setAsking(undefined);
            }
          }}
        >
          <Confirmation
            question={waiting ? `${asking.question} ${confirmWaits}` : asking.question}
            confirmLabel={actionLabel[asking.action]}
            disabled={pending}
            waiting={waiting}
            onConfirm={() =>
              void perform(asking.action, asking.acted, asking.submitted, asking.started)
            }
            onCancel={() => setAsking(undefined)}
          />
        </div>
      ) : (
        <>
          {/* The group of actions is named by the count, so the caption's
              copy of it is hidden from assistive technology. */}
          <BarCaption ownLine aria-hidden>
            {count} selected
          </BarCaption>
          {tooMany && (
            <BarCaption ownLine reason>
              {pin !== undefined
                ? `Narrow the filters to act on them together: at most ${maxActionThreads} at once.`
                : `Select at most ${maxActionThreads} to act on them together.`}
            </BarCaption>
          )}
          <BarSlots group={`${count} selected`}>
            <BarButton
              icon="close"
              label="Clear"
              name="Clear selection"
              onClick={() => selection.clear()}
            />
            {(Object.keys(actionLabel) as ThreadAction[]).map((each, index) => (
              <BarButton
                key={each}
                {...actionFace[each]}
                name={actionLabel[each]}
                trailing={index === 0}
                action={each}
                disabled={pending || tooMany || (each === "decline_read_and_archive" && !declining)}
                onClick={() => choose(each, "button")}
              />
            ))}
          </BarSlots>
        </>
      )}
    </>
  );
}
