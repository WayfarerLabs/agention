import { maxListed } from "@wayfarerlabs/agention-api";
import {
  type FormEvent,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ThreadSummary } from "@wayfarerlabs/agention-api";
import { describeFailure } from "./api.ts";
import type { FileDrop } from "./attach/drop.tsx";
import { settlerWords } from "./format.tsx";
import { SettledFlag } from "./icons.tsx";
import { serverName } from "./server-name.ts";

// Pieces the views share.

// usePageTitle names the page in the browser's tab and history, followed by
// the server's name, as in "Threads · Work"; with no title, it leaves the
// name to another part of the page, as the thread list does to a thread
// open beside it.
export function usePageTitle(title: string | undefined): void {
  useEffect(() => {
    if (title !== undefined) {
      document.title = `${title} · ${serverName()}`;
    }
  }, [title]);
}

// focusLanding moves focus to where a navigation lands on a page: the place
// a view marks with data-landing, on its heading or else the place itself,
// as side by side a thread's pane, or the row of the thread just left; with
// none marked, the page's heading, or the page itself. A landing with no
// heading yet, as a thread's while it loads, stays pending until the first
// heading to show in it takes focus from it (PageHeading).
export function focusLanding(page: HTMLElement): void {
  const landing = page.querySelector<HTMLElement>("[data-landing]") ?? page;
  const heading = landing.querySelector<HTMLElement>("h1");
  (heading ?? landing).focus();
  pendingLanding = heading === null ? landing : undefined;
}

// The landing focusLanding last moved focus to with no heading in it.
let pendingLanding: HTMLElement | undefined;

// PageHeading is the view's one level-one heading, the thread's while one is
// open from the thread list. The shell moves focus to it after each
// navigation, so a screen reader announces the new page. The first one to
// show in a landing focusLanding left pending takes focus as it shows, as a
// thread's does once it loads, but only while focus is still on that
// landing itself or on nothing, as when the control that had it went, never
// from where the operator has since put it, within the landing or not: a
// phone's landing is all of main, which the list beside the thread joins once
// the window widens. A page whose tab in the navigation names it on screen keeps
// its heading for assistive technology alone, visuallyHidden. ref lets the
// caller put focus on it later.
export function PageHeading({
  visuallyHidden = false,
  ref,
  children,
}: {
  visuallyHidden?: boolean;
  ref?: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}) {
  const own = useRef<HTMLHeadingElement>(null);
  const heading = ref ?? own;
  useLayoutEffect(() => {
    const landing = pendingLanding;
    const shown = heading.current;
    if (landing === undefined || shown === null || !landing.contains(shown)) {
      return;
    }
    pendingLanding = undefined;
    const focus = document.activeElement;
    if (focus === landing || focus === null || focus === document.body) {
      shown.focus();
    }
  }, []);
  return (
    <h1 ref={heading} tabIndex={-1} className={visuallyHidden ? "visually-hidden" : undefined}>
      {children}
    </h1>
  );
}

// The parts of where a thread is: its agent, its session and its topic.
export type PathKind = "agent" | "session" | "topic";

// What marks each part for the eye, a letter, and the word it is said in.
const pathKinds: Record<PathKind, { letter: string; word: string }> = {
  agent: { letter: "A", word: "Agent" },
  session: { letter: "S", word: "Session" },
  topic: { letter: "T", word: "Topic" },
};

// pathWord is the word a part of where a thread is is said in, such as
// "Agent".
export const pathWord = (kind: PathKind) => pathKinds[kind].word;

// PathBadge marks a part of where a thread is for the eye alone: a tinted
// square holding its letter, A, S or T, which hovering names. A space sets it
// apart from what follows, which says the word for assistive technology.
export function PathBadge({ kind }: { kind: PathKind }) {
  const { letter, word } = pathKinds[kind];
  return (
    <span className="path-badge" aria-hidden="true" title={word}>
      {letter}
    </span>
  );
}

// PathPart is one part of where a thread is: its badge, then its name, said
// as "Agent builder".
export function PathPart({ kind, children }: { kind: PathKind; children: ReactNode }) {
  return (
    <span className="path-part">
      <PathBadge kind={kind} />
      <span className="visually-hidden">{pathWord(kind)}</span>{" "}
      <span className="path-name">{children}</span>
    </span>
  );
}

// Where threads are, as the parts of it shown: each kind with its name.
export type Place = [PathKind, string][];

// placeOf gives where a thread is: its agent, its session and its topic.
export function placeOf(thread: {
  agent: string;
  session: string;
  topic?: string | undefined;
}): Place {
  const place: Place = [
    ["agent", thread.agent],
    ["session", thread.session],
  ];
  return thread.topic === undefined ? place : [...place, ["topic", thread.topic]];
}

// PathParts shows the parts of where threads are, one after another.
export function PathParts({ place }: { place: Place }) {
  return place.map(([kind, name], index) => (
    <Fragment key={kind}>
      {index > 0 && " "}
      <PathPart kind={kind}>{name}</PathPart>
    </Fragment>
  ));
}

// ThreadTitle is a thread's title as its heading shows it, led by its number,
// muted, as in "#9 Release checklist".
export function ThreadTitle({ thread }: { thread: { id: number; title: string } }) {
  return (
    <>
      <span className="thread-number">#{thread.id}</span> {thread.title}
    </>
  );
}

// SettledMark marks a Settled thread wherever its status shows, in its row
// and its head alike: Settled's flag, then who settled it, read together as
// "Settled by main", since the flag's icon is hidden from assistive
// technology. It shows nothing while the thread is not Settled.
export function SettledMark({ thread }: { thread: ThreadSummary }) {
  const who = settlerWords(thread);
  return (
    who !== undefined && (
      <span className="settled-mark">
        <SettledFlag>Settled</SettledFlag> by {who}
      </span>
    )
  );
}

// LeftOut notes, in one line beside a list, that it left some of its items
// out, past the most a list that comes whole holds, naming what it lists, as
// in "agents", followed by how to reach the rest, when there is a way.
export function LeftOut({ items, children }: { items: string; children?: ReactNode }) {
  return (
    <p className="muted" role="note">
      Only the first {maxListed} {items} are listed.{children !== undefined && <> {children}</>}
    </p>
  );
}

// Failure shows why something did not work, announced as it appears, and,
// when given, the action that failed.
export function Failure({
  failure,
  action,
  children,
}: {
  failure: unknown;
  action?: string | undefined;
  children?: ReactNode;
}) {
  if (failure === undefined) {
    return null;
  }
  return (
    <div className="notice danger" role="alert">
      <p>
        {action === undefined
          ? describeFailure(failure)
          : `${action} failed: ${describeFailure(failure)}`}
      </p>
      {children}
    </div>
  );
}

// Loadable shows a resource's state until its data arrives, then its content.
// A failed refresh keeps the content and says so above it.
export function Loadable<T>({
  data,
  failure,
  retry,
  children,
}: {
  data: T | undefined;
  failure: unknown;
  retry: () => void;
  children: (data: T) => ReactNode;
}) {
  const problem = failure !== undefined && (
    <Failure failure={failure}>
      <button type="button" className="secondary" onClick={retry}>
        Try again
      </button>
    </Failure>
  );
  if (data === undefined) {
    return problem || <p className="muted">Loading…</p>;
  }
  return (
    <>
      {problem}
      {children(data)}
    </>
  );
}

// useScrollClearOf keeps what scrolls into view, as the caret while typing
// or a control focused from the keyboard, clear of a bar stuck at an edge of
// its scroller, such as the composer's Send row at the foot of the screen or
// a group's header at the top of the list, however tall what it holds makes
// it: it gives the property the bar's height while the bar is shown, on the
// root or else on holder, for the stylesheet, whose scroll padding or scroll
// margins keep that much clear and which may stand other bars above it, as
// the Send row stands above the thread's bar. With no bar, as for a header
// that scrolls with what it heads, it gives the property nothing.
export function useScrollClearOf(
  bar: RefObject<HTMLElement | null> | null,
  property: string,
  holder?: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const element = bar?.current ?? null;
    const target = holder === undefined ? document.documentElement : holder.current;
    if (element === null || target === null || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      target.style.setProperty(property, `${element.offsetHeight}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      target.style.removeProperty(property);
    };
  }, [bar, property, holder]);
}

// focusLeftWith says whether focus is where a pressed control left it: on
// nothing, as when that control was removed, or within one of the elements
// given. A control that replaces another moves focus to its successor only
// then, never away from where the operator has since put it. Given
// document.body, as Safari reports when a pressed button takes no focus, it
// means focus was on nothing, not anywhere in the page.
export function focusLeftWith(...within: (Element | null | undefined)[]): boolean {
  const active = document.activeElement;
  return (
    active === null ||
    active === document.body ||
    within.some((element) => element !== document.body && element?.contains(active) === true)
  );
}

// Status announces the outcome of an action, politely, where it was taken.
export function Status({ children }: { children: ReactNode }) {
  return (
    <p className="status" role="status">
      {children}
    </p>
  );
}

// Confirmation asks once more before an action that cannot be undone: the
// question, a button that confirms and Cancel. Focus moves to the confirming
// button as it appears; where it goes once answered is the caller's to say.
// While waiting, the confirming button shows as unavailable but stays
// focusable, marked aria-disabled, so focus can rest on it as it waits, and
// onConfirm, still called, is the caller's to refuse. ref, when given, is the
// confirming button, and describedBy what says why it is unavailable, when it
// is.
export function Confirmation({
  question,
  confirmLabel,
  disabled,
  describedBy,
  waiting,
  onConfirm,
  onCancel,
  ref,
}: {
  question: string;
  confirmLabel: string;
  disabled?: boolean | undefined;
  describedBy?: string | undefined;
  waiting?: boolean | undefined;
  onConfirm: () => void;
  onCancel: () => void;
  ref?: RefObject<HTMLButtonElement | null> | undefined;
}) {
  const own = useRef<HTMLButtonElement>(null);
  const confirm = ref ?? own;
  useLayoutEffect(() => confirm.current?.focus(), []);
  return (
    <div className="confirm" role="group" aria-label={question}>
      <p>{question}</p>
      <div className="actions">
        <button
          ref={confirm}
          type="button"
          className="danger"
          disabled={disabled}
          aria-describedby={describedBy}
          aria-disabled={waiting || undefined}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ConfirmButton asks once more before an action that cannot be undone. Focus
// moves to the confirming button when it asks, and back when it stops asking.
// ref, when given, is the button that acts: the one that opens the question,
// or while it asks, the one that confirms, so a control that names it, such
// as RecentSignIn's, finds the button showing. onAsking, when given, hears
// that it asks, with true, and with false once it stops, including when it
// unmounts while asking.
export function ConfirmButton({
  label,
  confirmLabel,
  question,
  disabled,
  describedBy,
  onConfirm,
  onAsking,
  ref,
}: {
  label: string;
  confirmLabel: string;
  question: string;
  disabled?: boolean;
  // What says why the button is unavailable, when it is.
  describedBy?: string | undefined;
  onConfirm: () => void;
  onAsking?: (asking: boolean) => void;
  ref?: RefObject<HTMLButtonElement | null>;
}) {
  const [asking, setAsking] = useState(false);
  const own = useRef<HTMLButtonElement>(null);
  // The button showing: the opener, or while it asks, the confirming button.
  const shown = ref ?? own;
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (asking) {
      asked.current = true;
    } else if (asked.current) {
      shown.current?.focus();
    }
  }, [asking]);
  // This calls the onAsking given when asking last changed, a state setter in
  // practice.
  useLayoutEffect(() => {
    if (!asking) {
      return;
    }
    onAsking?.(true);
    return () => onAsking?.(false);
  }, [asking]);
  if (!asking) {
    return (
      <button
        ref={shown}
        type="button"
        className="secondary"
        disabled={disabled}
        aria-describedby={describedBy}
        onClick={() => setAsking(true)}
      >
        {label}
      </button>
    );
  }
  return (
    <Confirmation
      question={question}
      confirmLabel={confirmLabel}
      disabled={disabled}
      describedBy={describedBy}
      ref={ref}
      onConfirm={() => {
        setAsking(false);
        onConfirm();
      }}
      onCancel={() => setAsking(false)}
    />
  );
}

// Tags lists what stands out about something, each with a tone.
export function Tags({ tags }: { tags: { label: ReactNode; tone?: string | undefined }[] }) {
  return (
    <ul className="tags">
      {tags.map((tag, index) => (
        <li key={index} className={tag.tone}>
          {tag.label}
        </li>
      ))}
    </ul>
  );
}

// MoreButton loads the next page of a list. Where a page holds several
// lists, each with its own, name says whose it is, as in "Show more of Agent
// builder Session main".
export function MoreButton({
  next,
  loading,
  more,
  name,
}: {
  next: string | undefined;
  loading: boolean;
  more: () => void;
  name?: string | undefined;
}) {
  if (next === undefined) {
    return null;
  }
  return (
    <button
      type="button"
      className="secondary more"
      aria-label={name}
      disabled={loading}
      onClick={more}
    >
      Show more
    </button>
  );
}

// Sheet is a modal dialog rising from the bottom on a phone and a panel on a
// wide screen, as the filter sheet is, open from the moment it mounts with
// focus on its heading, so a phone's keyboard does not rise over it. Its body
// scrolls under its foot, and the two are one form when it submits; onClose
// runs once it closes, which closing sheet does. onKeyDown takes the keys
// pressed anywhere in it, such as a field place's shortcuts (useFieldShortcuts).
// Given a drop of files, the whole sheet takes it, though not its backdrop.
export function Sheet({
  sheet,
  heading,
  onClose,
  onSubmit,
  onKeyDown,
  foot,
  children,
  held = false,
  heldThroughBack = false,
  drop,
}: {
  sheet: RefObject<HTMLDialogElement | null>;
  heading: string;
  onClose: () => void;
  // Whether the sheet holds still, as while what it sends is on its way:
  // Escape does not close it, nor a back gesture the page may refuse.
  held?: boolean;
  // Whether even a back gesture the page may not refuse leaves it open, as
  // while closing would lose what only the sheet holds.
  heldThroughBack?: boolean;
  onSubmit?: (event: FormEvent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  // What takes files dropped anywhere on the sheet, when it takes them.
  drop?: FileDrop;
  foot: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  // Where focus stood as a held sheet's close could not be refused, so it
  // opens again with focus there.
  const reopen = useRef<Element | null | undefined>(undefined);
  useLayoutEffect(() => {
    sheet.current?.showModal();
    title.current?.focus();
  }, [sheet]);
  const body = (
    <>
      <div className="sheet-body">
        <h2 id={`${id}-heading`} ref={title} tabIndex={-1}>
          {heading}
        </h2>
        {children}
      </div>
      <div className="sheet-foot">{foot}</div>
    </>
  );
  return (
    <dialog
      ref={sheet}
      className="sheet"
      aria-labelledby={`${id}-heading`}
      {...drop?.zone}
      onClose={() => {
        const focused = reopen.current;
        if (focused !== undefined) {
          reopen.current = undefined;
          sheet.current?.showModal();
          (focused instanceof HTMLElement && sheet.current?.contains(focused)
            ? focused
            : title.current
          )?.focus();
          return;
        }
        onClose();
      }}
      onCancel={(event) => {
        if (!held) {
          return;
        }
        // A browser lets a page refuse a close only once for each tap or
        // key, so a second back gesture with none between cancels with no
        // way to refuse it: the sheet then closes, or, held through it,
        // opens again as it closes.
        if (event.cancelable) {
          event.preventDefault();
        } else if (heldThroughBack) {
          reopen.current = document.activeElement;
        }
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        // A keydown's default is what makes Escape cancel the dialog, and
        // the browser may not let its cancel event be refused every time.
        if (held && event.key === "Escape") {
          event.preventDefault();
        }
      }}
    >
      {onSubmit === undefined ? (
        body
      ) : (
        <form className="sheet-form" noValidate onSubmit={onSubmit}>
          {body}
        </form>
      )}
      {drop?.overlay}
    </dialog>
  );
}

// onControl says whether a tap on target lands on a control or within one:
// something the browser puts in the tab order, or a label, which hands the
// tap to its control. Such a tap keeps whatever focus it gives, which is
// none on iOS Safari for a button, a radio button or a link, so focus cannot
// say where the tap landed.
function onControl(target: EventTarget | null): boolean {
  for (let node = target instanceof Node ? target : null; node !== null; node = node.parentNode) {
    if (
      node instanceof HTMLElement &&
      (node.tabIndex >= 0 || (node instanceof HTMLLabelElement && node.control !== null))
    ) {
      return true;
    }
  }
  return false;
}

// useTapOutside shuts what a button discloses, such as a message's options,
// when a tap lands outside root, which holds both. Focus returns to the
// button, without scrolling to it, unless the tap landed on a control.
export function useTapOutside(
  open: boolean,
  root: RefObject<HTMLElement | null>,
  button: RefObject<HTMLElement | null>,
  shut: () => void,
): void {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target)) {
        return;
      }
      shut();
      if (!onControl(event.target)) {
        button.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [open, root, button, shut]);
}

// useFocusWhenShown puts focus on an element by its id as soon as it shows,
// which a change can take a render or a reload to bring, as a tag renamed
// shows under its new name once its list reloads. The next shown, as the
// list reloads, ends the wait whether the element came or not, so a stale
// one never takes focus later.
export function useFocusWhenShown(shown: unknown): (id: string) => void {
  const [wanted, setWanted] = useState<{ id: string; shown: unknown }>();
  // What shows now, for a wait asked for from a callback made before it.
  const now = useRef(shown);
  now.current = shown;
  useLayoutEffect(() => {
    if (wanted === undefined) {
      return;
    }
    const element = document.getElementById(wanted.id);
    if (element !== null || wanted.shown !== shown) {
      setWanted(undefined);
      element?.focus();
    }
  });
  return (id) => setWanted({ id, shown: now.current });
}
