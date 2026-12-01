import { type RefObject, useLayoutEffect, useRef } from "react";
import { plural } from "../../format.tsx";
import type { Hold } from "./hold.ts";
import type { StagedChange } from "./writer.ts";

// describeChange says what showing the messages that arrived would change of
// what the operator is writing.
export function describeChange(change: StagedChange, thread: number): string {
  if (change.kind !== "ask") {
    const what = change.kind === "edit" ? "edit of" : "change to the answers of";
    return (
      `Your ${what} message #${thread}.${change.replaces} ends: that message was replaced.` +
      (change.words ? " Your words wait below for you to place them." : "") +
      (change.links
        ? " The pull requests and branches it loaded leave with it; any you added stay."
        : "")
    );
  }
  const how = `Ask ${change.ask} was ${change.how}`;
  const goes =
    change.of === "change"
      ? "your answer to it stays with the message you are changing"
      : "your choices on it are cleared";
  return `${how}: ${goes}${change.words ? ", and your words wait below for you to place them" : ""}.`;
}

// HeldOffer offers the messages that arrived after the point the page holds
// the thread at, counting them, and once asked, says first what showing them
// would change of the draft, with a way to show them anyway or keep writing.
// focus is its first button, whichever it shows, where the page moves focus
// when it would show a message that waits here, and where focus returns when
// the button that had it goes as the offer changes. Showing waits until the
// page has loaded what arrived, the buttons unavailable meanwhile yet holding
// focus. As an alert, it says that a send was refused for them.
export function HeldOffer({
  hold,
  thread,
  focus,
  alert = false,
}: {
  hold: Hold;
  thread: number;
  focus: RefObject<HTMLButtonElement | null>;
  alert?: boolean;
}) {
  const { held, showing, ready } = hold;
  const saying = showing !== undefined;
  const said = useRef(saying);
  useLayoutEffect(() => {
    if (said.current === saying) {
      return;
    }
    said.current = saying;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (lost) {
      focus.current?.focus();
    }
  }, [saying, focus]);
  if (held === 0) {
    return null;
  }
  const waits = ready ? undefined : true;
  const count = plural(held, "new message");
  if (showing !== undefined) {
    return (
      <div className="notice warning held" role="region" aria-label="New messages">
        <p>Showing {count} changes what you are writing:</p>
        <ul>
          {showing.map((change) => (
            <li key={JSON.stringify(change)}>{describeChange(change, thread)}</li>
          ))}
        </ul>
        <div className="actions">
          <button ref={focus} type="button" aria-disabled={waits} onClick={hold.showAnyway}>
            Show them
          </button>
          <button type="button" className="secondary" onClick={hold.keepWriting}>
            Keep writing
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className={`held${alert ? " notice warning" : ""}`} role={alert ? "alert" : undefined}>
      {alert && <p>Not sent: {count} arrived while you wrote. Your draft is kept.</p>}
      <button
        ref={focus}
        type="button"
        className="secondary more"
        aria-disabled={waits}
        onClick={hold.show}
      >
        Show {count}
      </button>
      {!alert && (
        <p className="visually-hidden" role="status">
          {count} after what you are writing against
        </p>
      )}
    </div>
  );
}
