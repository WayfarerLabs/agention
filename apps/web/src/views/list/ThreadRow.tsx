import type { AskSummary, OpenAsks, ThreadSummary } from "@wayfarerlabs/agention-api";
import {
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { Failure, PathParts, placeOf, SettledMark, Tags, ThreadTitle } from "../../components.tsx";
import { useAction } from "../../data.ts";
import type { FoldLevel } from "../../Fold.tsx";
import {
  absenceOf,
  absenceWords,
  askTypeLabel,
  BriefTime,
  effortLabel,
  plural,
  priorityLabel,
  priorityTone,
  asksOutcomeWords,
  settledByWords,
  Spoken,
  threadWhereabouts,
  Time,
} from "../../format.tsx";
import { askTypeIcon, Icon, Mark } from "../../icons.tsx";
import { threadKey as draftKey } from "../../drafts/device.ts";
import { useDraftMark } from "../../drafts/marks.tsx";
import { Link } from "../../router.tsx";
import { openedThreadState } from "../../opening-threads.tsx";
import { threadHref } from "../../routes.ts";
import { CodeLinksMark, RowCodeLink } from "../code-links.tsx";
import { unsnoozeThread } from "../thread/snoozing.ts";
import type { ListShown } from "../filter-links.tsx";
import { landFrom, ListPlace } from "../side-by-side.tsx";
import { RowFocusLeft, RowFocusOwed } from "./focus-owed.ts";
import { ListSelection, longPress, threadKey } from "./selection.tsx";

// What stands out about the asks open to the operator: the one the thread
// leads with, whose type leads its question instead; the earliest answer-by
// among them all, whichever ask carries it, overdue once the server says it has
// passed and never by the browser's clock, so the row agrees with the Overdue
// filter; and how many more are open.
function askTags(ask: AskSummary, asks: OpenAsks): { label: ReactNode; tone?: string }[] {
  const tone = priorityTone[ask.priority];
  const more = asks.count - 1;
  const due = asks.answer_by === undefined ? undefined : <BriefTime value={asks.answer_by} />;
  return [
    { label: priorityLabel[ask.priority], ...(tone === undefined ? {} : { tone }) },
    ...(ask.impact === "blocking"
      ? [{ label: "Blocked on you", tone: "danger" }]
      : ask.impact === "assuming"
        ? [{ label: "Assuming" }]
        : []),
    ...(due === undefined
      ? []
      : [
          asks.overdue
            ? { label: <>Overdue since {due}</>, tone: "warning" }
            : { label: <>Due {due}</> },
        ]),
    ...(ask.effort === undefined ? [] : [{ label: <Spoken {...effortLabel[ask.effort]} /> }]),
    ...(more > 0 ? [{ label: `${more} more open`, tone: "attention" }] : []),
  ];
}

// strandedTags mark a stranded thread with why its session is not there to
// read it: it stopped, with its outcome; it is quiet, with when it was last
// seen; or it has no active credential, which the credential's own tag says
// of any thread, stranded or not, unless the stranded mark already does.
function strandedTags(thread: ThreadSummary): { label: ReactNode; tone?: string }[] {
  const absence = thread.stranded === true ? absenceOf(threadWhereabouts(thread)) : undefined;
  const stranded = absence === undefined ? "Stranded" : `Stranded · ${absenceWords(absence)}`;
  return [
    ...(thread.stranded === true ? [{ label: stranded, tone: "warning" }] : []),
    ...(thread.credential_active || absence?.kind === "credential"
      ? []
      : [{ label: "No active credential" }]),
  ];
}

// The headings a row or a group's header can sit at: under the list's, or
// under one, two or three levels of groups.
const headings = { 2: "h2", 3: "h3", 4: "h4", 5: "h5" } as const;

// MessageCount says how much of a thread the operator has read: while any
// of its messages is unread, the closed envelope with the unread messages
// over all it holds ("2/5"), and otherwise the open envelope with how many
// it holds ("5").
function MessageCount({ unread, total }: { unread: number; total: number }) {
  return unread > 0 ? (
    <Mark
      icon="unread"
      label={`${unread} of ${plural(total, "message")} unread`}
      shown={`${unread}/${total}`}
      tone="accent"
    />
  ) : (
    <Mark icon="read" label={`${plural(total, "message")} read`} shown={total} />
  );
}

// ThreadRow is one thread in the list, marked unread while any message is: a
// link holding its heading, its number leading its title, beside its message
// count and archive mark; where the thread is, its agent, session and topic
// each behind its badge, and when it last changed; for a thread with asks
// open, which the operator as its audience answers, the question of the one
// it leads with, after its type's icon: the first in the list's order among
// those the filters keep; otherwise, muted, that its asks were answered or
// withdrawn; while it is Settled, Settled's flag with who settled it, its
// card's border taking Settled's color unless unread's accent holds it;
// whether it is stranded, and why; and whether the operator has a draft of a
// reply to it, the server's or one this device has not saved yet. Beneath it, while the
// operator has the thread snoozed, as the Snoozed filter lists it, when the
// snooze ends, with Unsnooze (RowSnooze). The link records the list on
// screen as it is followed, so the thread page returns to it. While its live
// messages name several pull requests and branches, a mark among the others
// counts them; while they name one, beneath the link, that entry, which adds
// its filter to the list on screen.
//
// Side by side, the row of the thread open beside the list is marked current,
// and opening it again moves focus to where opening it lands, in the
// thread's pane. At either width, the row of the thread just left is where
// going back to the list lands; and a row that goes while anything in it has
// focus, its link, its pull request or branch, or its Unsnooze, as the row of
// a thread archived beside the list does once the list follows, that of a
// thread read out of a list of the unread once the list shows again, or that
// of a thread unsnoozed out of the Snoozed filter's list, tells the list the
// place of its link (RowFocusLeft), so focus goes to the row then in its
// place and is not lost, unless the list's bar owes the rows focus
// (RowFocusOwed), as after a mark key, and places it itself.
//
// Within a list that selects (ListSelection), the row carries a checkbox
// named by its heading, with a mouse or a trackpad, and on a touch screen
// while anything is selected; there a finger held on the row selects it, and
// while anything is selected a tap selects or unselects it in place of
// opening it, or of following its pull request or branch. The checkbox is
// disabled on a thread the selection cannot take, one started since the whole
// list was selected.
export function ThreadRow({
  thread,
  level,
  list,
}: {
  thread: ThreadSummary;
  level: FoldLevel;
  // The list on screen, which the row's one pull request or branch adds to.
  list: ListShown;
}) {
  const href = threadHref(thread.id);
  const drafted = useDraftMark(draftKey(thread.id));
  const place = useContext(ListPlace);
  const current = place.sideBySide && place.open === href;
  const left = place.left === href;
  const row = useRef<HTMLLIElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const focusOwed = useContext(RowFocusOwed);
  const focusLeft = useContext(RowFocusLeft);
  useLayoutEffect(() => {
    const shown = row.current;
    const shownLink = link.current;
    return () => {
      if (
        shown !== null &&
        shownLink !== null &&
        shown.contains(document.activeElement) &&
        focusOwed?.current !== true
      ) {
        focusLeft?.(rowLinks().indexOf(shownLink));
      }
    };
  }, []);
  // The browser brings into view only the link that takes focus, so a row
  // whose ring shows comes into view whole, the ring and anything beneath
  // the link included, however focus came: a key, Tab or a landing.
  const onFocus = (event: FocusEvent) => {
    if (event.target === link.current && event.target.matches(":focus-visible")) {
      event.currentTarget.scrollIntoView?.({ block: "nearest" });
    }
  };
  // Opening the thread already open beside the list lands in its pane.
  const openAgain = () => landFrom(link.current);
  const selection = useContext(ListSelection);
  const key = threadKey(thread);
  const selected = selection?.isSelected(key) === true;
  // A row the selection cannot take, as one started since the whole list was
  // selected, is left to open on a held finger as on a tap.
  const press = usePress(
    selection === undefined || !selection.selectable(key) ? undefined : () => selection.toggle(key),
  );
  // On a touch screen, while anything is selected, a tap anywhere on the
  // row selects, its pull request or branch included; one on its checkbox is
  // left to the checkbox, which selects as it changes. A row the selection
  // cannot take opens as usual.
  const tapSelects = selection?.touch === true && selection.selecting && selection.selectable(key);
  const onClickCapture = (event: MouseEvent) => {
    if (tapSelects && !(event.target instanceof HTMLInputElement)) {
      event.preventDefault();
      event.stopPropagation();
      selection.toggle(key);
    }
  };
  const headingId = useId();
  const { open_asks: asks } = thread;
  const ask = asks.lead;
  const Heading = headings[level];
  // A Settled thread says so with Settled's flag, whatever else it shows,
  // and who settled it in words, since a phone shows no tooltip, ahead of
  // how its asks ended, so a narrow row that cuts the line still shows it.
  const settled = settledByWords(thread);
  const outcome = ask === undefined ? asksOutcomeWords(thread) : undefined;
  const statusParts = [settled, outcome].filter((part) => part !== undefined);
  const status = statusParts.length === 0 ? undefined : statusParts.join(" · ");
  const notes = strandedTags(thread);
  const classes = [
    "thread-row",
    thread.unread > 0 ? "unread" : "",
    settled === undefined ? "" : "settled",
    selected ? "selected" : "",
  ];
  return (
    <li
      ref={row}
      className={classes.filter(Boolean).join(" ")}
      onClickCapture={onClickCapture}
      onFocus={onFocus}
      {...press.handlers}
    >
      {selection !== undefined && (!selection.touch || selection.selecting) && (
        <input
          type="checkbox"
          className="row-select"
          aria-labelledby={headingId}
          checked={selected}
          disabled={!selection.selectable(key)}
          onChange={() => selection.toggle(key)}
        />
      )}
      <Link
        ref={link}
        to={href}
        state={openedThreadState}
        {...(current ? { follow: openAgain } : {})}
        className="thread-link"
        aria-current={current ? "page" : undefined}
        data-landing={left ? "" : undefined}
        data-needs-you={thread.unread > 0 || asks.blocking ? "" : undefined}
        data-thread={key}
      >
        <div className="row-title">
          <Heading id={headingId}>
            <ThreadTitle thread={thread} />
          </Heading>
          <span className="marks">
            <MessageCount unread={thread.unread} total={thread.message_count} />
            {drafted && <Mark icon="draft" label="Draft" />}
            {thread.archived && <Mark icon="archive" label="Archived" />}
            <CodeLinksMark links={thread.links} />
          </span>
        </div>
        <p className="where">
          <span className="path">
            <PathParts place={placeOf(thread)} />
          </span>{" "}
          · <Time value={thread.updated_at} />
        </p>
        {ask !== undefined && (
          <>
            <p className="next-ask">
              <Mark icon={askTypeIcon[ask.type]} label={askTypeLabel[ask.type]} /> {ask.question}
            </p>
            <Tags tags={askTags(ask, asks)} />
          </>
        )}
        {status !== undefined && (
          <p className="row-status" title={status}>
            <SettledMark thread={thread} />
            {settled !== undefined && outcome !== undefined && " · "}
            {outcome}
          </p>
        )}
        {notes.length > 0 && <Tags tags={notes} />}
      </Link>
      <RowCodeLink links={thread.links} list={list} />
      {thread.snoozed_until !== undefined && (
        <RowSnooze thread={thread.id} until={thread.snoozed_until} list={list} />
      )}
    </li>
  );
}

// RowSnooze says, beneath a snoozed thread's row, as the Snoozed filter lists
// them, when its snooze ends, with Unsnooze, which ends it now; the list then
// reads again, at either width, and the row leaves it. While Unsnooze waits
// it is unavailable but keeps focus (aria-disabled), so the row can pass
// focus on as it goes. Where the row stays, as the drafts filter keeps it,
// focus Unsnooze held goes to the row's link once the snooze line goes.
// Why Unsnooze failed shows beside it.
function RowSnooze({ thread, until, list }: { thread: number; until: string; list: ListShown }) {
  const unsnoozing = useAction();
  const own = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const shown = own.current;
    return () => {
      if (shown?.contains(document.activeElement) !== true) {
        return;
      }
      // Once the change is committed: a row gone with it leaves focus to
      // the list (RowFocusLeft).
      const rowLink = shown.closest("li")?.querySelector<HTMLElement>("a.thread-link");
      queueMicrotask(() => {
        const focus = document.activeElement;
        if (rowLink?.isConnected === true && (focus === null || focus === document.body)) {
          rowLink.focus();
        }
      });
    };
  }, []);
  const unsnooze = async () => {
    if (unsnoozing.pending) {
      return;
    }
    const done = await unsnoozing.run((csrf) => unsnoozeThread(thread, csrf));
    if (done !== undefined) {
      list.refresh();
    }
  };
  return (
    <div ref={own} className="row-snooze">
      <p>
        <Icon name="snooze" /> Snoozed until <BriefTime value={until} />
      </p>
      <button
        type="button"
        className="secondary"
        aria-disabled={unsnoozing.pending || undefined}
        onClick={() => void unsnooze()}
      >
        Unsnooze
      </button>
      <Failure failure={unsnoozing.failure} />
    </div>
  );
}

// How far a finger may move while held before it is taken for a scroll, in
// pixels.
const pressSlop = 10;

// How long after the finger lifts the click that may follow a press comes,
// in milliseconds; past it, no such click is coming.
const clickAfterLift = 300;

// swallowNextClick keeps the click that may follow a press that selected
// from reaching the page: the row it selected, or whichever row the list,
// changing as the selection begins, has moved under the finger, so it
// listens on the whole page. It stops listening once that click comes, a
// key is pressed or another touch starts, which mean none is coming, or
// shortly after the finger lifts.
function swallowNextClick(): void {
  let timer: number | undefined;
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    stop();
  };
  const lifted = () => {
    timer = window.setTimeout(stop, clickAfterLift);
  };
  const stop = () => {
    window.clearTimeout(timer);
    window.removeEventListener("click", swallow, true);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("pointerup", lifted, true);
  };
  window.addEventListener("click", swallow, true);
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("keydown", stop, true);
  window.addEventListener("pointerup", lifted, true);
}

// usePress selects a row when a finger is held anywhere on it (longPress),
// as a phone selects, and the browser's own menu for a link, which a held
// finger opens, stays shut.
function usePress(select: (() => void) | undefined) {
  const held = useRef<{ timer: number; x: number; y: number }>(undefined);
  const fired = useRef(false);
  const cancel = () => {
    window.clearTimeout(held.current?.timer);
    held.current = undefined;
  };
  // A row that goes, as one archived does, selects nothing after.
  useEffect(() => cancel, []);
  const handlers =
    select === undefined
      ? {}
      : {
          onPointerDown: (event: PointerEvent) => {
            cancel();
            fired.current = false;
            if (event.pointerType !== "touch" || !event.isPrimary) {
              return;
            }
            const timer = window.setTimeout(() => {
              held.current = undefined;
              fired.current = true;
              swallowNextClick();
              select();
            }, longPress);
            held.current = { timer, x: event.clientX, y: event.clientY };
          },
          onPointerMove: (event: PointerEvent) => {
            const start = held.current;
            if (
              start !== undefined &&
              Math.hypot(event.clientX - start.x, event.clientY - start.y) > pressSlop
            ) {
              cancel();
            }
          },
          onPointerUp: cancel,
          onPointerCancel: cancel,
          onContextMenu: (event: MouseEvent) => {
            if (held.current !== undefined || fired.current) {
              event.preventDefault();
            }
          },
        };
  return { handlers };
}

// The links of the rows on the page, in order: a row under a folded header is
// not rendered, so not among them.
export const rowLinks = (): HTMLAnchorElement[] =>
  Array.from(document.querySelectorAll<HTMLAnchorElement>("a.thread-link"));

// rowInPlace finds the link of the row now at a place among the rows, where
// one that went stood, or with none there, the last row's.
export const rowInPlace = (at: number): HTMLAnchorElement | undefined => {
  const links = rowLinks();
  return links[at] ?? links.at(-1);
};

// needsYou says whether a row's thread is unread or blocked on the operator.
export const needsYou = (link: HTMLAnchorElement) => link.hasAttribute("data-needs-you");
