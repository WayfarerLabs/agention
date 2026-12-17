import {
  type ReactNode,
  type RefCallback,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useScrollClearOf } from "../../components.tsx";
import type { StagedAnswer } from "./writer.ts";

// The Send strip: while answers written on asks' cards wait to be sent and
// the composer's Send row is off screen, as when the operator answers an ask
// in the middle of a long thread, a strip docked just above the thread's bar
// says which asks the answers are for, with Edit message, which opens the
// composer's boxes in a sheet over the page, and Send. The composer gives
// both their meaning (Composer.tsx): Send sends the reply as the composer's
// Send would, but states how far the operator has read, so the messages
// after it they have not seen stay unread, and leaves them where they are,
// whatever After sending says (ADR 0022). It stands where the Send row
// stands while the composer is on screen, and as that row does, it drops to
// the foot of the screen, above a phone's keyboard, while a text field has
// focus and the bar rests (styles.css, .send-strip). What answers a send
// from it shows in it: a failure or the offer of messages that arrived
// (children), and once the message lands, what was sent, in a status region
// that is there from the first, which the strip goes on showing alone for a
// moment after nothing waits, under the same name, as the strip the operator
// just sent from. The thread's a shortcut moves focus to its Send
// (focusStripSend), since the strip comes after the composer for Tab.

// The root's property holding how tall the strip is while it shows, which
// the page's scroll padding keeps clear.
const sendStripHeight = "--send-strip-height";

// What the strip says waits to be sent: in full, and in short for a phone's
// width, which the full words name to a screen reader there too.
export interface StripSummary {
  full: string;
  short: string;
}

// stripSummary names the asks the staged answers are for, by their numbers,
// and whether they change answers already sent.
export function stripSummary(answers: readonly StagedAnswer[], changing: boolean): StripSummary {
  const numbers = answers.map((each) => each.ask);
  const what = changing ? "Changing" : numbers.length === 1 ? "Answer" : "Answers";
  const asks = numbers.length === 1 ? "ask" : "asks";
  return {
    full: `${what}: ${numbers.map((ask) => `ask ${ask}`).join(", ")}`,
    short: `${changing ? `Changing ${asks}` : asks === "ask" ? "Ask" : "Asks"} ${numbers.join(", ")}`,
  };
}

// focusStripSend moves focus to the strip's Send while the strip shows, or,
// while Send waits, as for an upload or a recording, to Edit message, and
// says whether it moved focus.
export function focusStripSend(strip: HTMLElement | null): boolean {
  if (strip?.hidden !== false) {
    return false;
  }
  const target = [".send-strip-send", ".send-strip-edit"]
    .map((selector) => strip.querySelector<HTMLButtonElement>(selector))
    .find((button) => button !== null && !button.disabled);
  target?.focus();
  return target !== undefined;
}

// WaitHint says why a Send waits, beside it, for its description.
export function WaitHint({ id, waiting }: { id: string; waiting: string | undefined }) {
  return waiting === undefined ? null : (
    <p id={id} className="hint hold">
      {waiting}
    </p>
  );
}

// useOnScreen says, while watching, whether element is on screen above the
// foot pixels at the screen's foot that the thread's bar hides, or undefined
// until the browser has said, and while not watching.
export function useOnScreen(
  element: RefObject<HTMLElement | null>,
  foot: number,
  watching: boolean,
): boolean | undefined {
  const [onScreen, setOnScreen] = useState<boolean>();
  useEffect(() => {
    const target = element.current;
    if (!watching || target === null || typeof IntersectionObserver === "undefined") {
      setOnScreen(undefined);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setOnScreen(entry.isIntersecting);
        }
      },
      { rootMargin: `0px 0px -${foot}px 0px` },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [element, foot, watching]);
  return onScreen;
}

// SendStrip is the strip, shown or not, so the page can measure what it
// covers as it comes and goes (useScreenEdges); strip takes its element, for
// the page. summary says what waits to be sent, or with nothing waiting
// leaves the strip saying only what was sent (said); waiting says why Send
// waits, if it does, and busy holds Edit message while a send is on its way.
export function SendStrip({
  strip,
  shown,
  summary,
  canSend,
  waiting,
  busy,
  said,
  send,
  edit,
  children,
}: {
  strip: RefCallback<HTMLElement>;
  shown: boolean;
  summary: StripSummary | undefined;
  canSend: boolean;
  waiting: string | undefined;
  busy: boolean;
  said: string;
  send: () => void;
  edit: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const own = useRef<HTMLElement>(null);
  useScrollClearOf(own, sendStripHeight);
  const ref = useCallback(
    (element: HTMLElement | null) => {
      own.current = element;
      strip(element);
    },
    [strip],
  );
  return (
    <section ref={ref} className="send-strip" aria-label="Answers to send" hidden={!shown}>
      {children}
      <p className="status" role="status">
        {said}
      </p>
      {summary !== undefined && (
        <>
          <p id={`${id}-summary`} className="send-strip-summary">
            <span className="send-strip-full">{summary.full}</span>
            <span className="send-strip-short" aria-hidden="true">
              {summary.short}
            </span>
          </p>
          <button
            type="button"
            className="secondary send-strip-edit"
            aria-haspopup="dialog"
            disabled={busy}
            onClick={edit}
          >
            Edit message
          </button>
          {/* Named for what it sends, which tells it from the composer's Send,
              its words leading as they show. */}
          <button
            type="button"
            className="send-strip-send"
            aria-label="Send answers"
            disabled={!canSend}
            aria-describedby={`${id}-summary${waiting === undefined ? "" : ` ${id}-hold`}`}
            onClick={send}
          >
            Send
          </button>
          <WaitHint id={`${id}-hold`} waiting={waiting} />
        </>
      )}
    </section>
  );
}
