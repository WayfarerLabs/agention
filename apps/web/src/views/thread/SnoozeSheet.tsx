import { useEffect, useId, useRef, useState } from "react";
import { Sheet } from "../../components.tsx";
import {
  localInputValue,
  maxSnooze,
  pickedProblem,
  snoozeChoiceLabel,
  snoozeChoices,
  snoozeTime,
} from "./snoozing.ts";

// When a snooze's choices show it ends: the weekday, the date and the time,
// in the browser's own words and time zone.
const wakeWords = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

// How often the choices' times move on with the clock while the sheet is
// open, in milliseconds.
const clockStep = 30_000;

// SnoozeSheet asks when a snooze of the thread ends: Later today, Tomorrow
// morning, or Next week, each with the date and time it means, or a date and
// time picked, at most a year ahead. Choosing one snoozes the thread
// (snooze) until exactly the time it shows, even once the clock has crossed
// into another morning or week; the page then finishes it as Archive all
// does. While it is on its way the sheet holds still. Cancel, or Escape,
// closes it, doing nothing.
export function SnoozeSheet({
  snooze,
  pending,
  onClose,
}: {
  snooze: (until: Date) => void;
  pending: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const sheet = useRef<HTMLDialogElement>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const ticking = window.setInterval(() => setNow(new Date()), clockStep);
    return () => window.clearInterval(ticking);
  }, []);
  const [picked, setPicked] = useState("");
  const [problem, setProblem] = useState<string>();
  const pick = () => {
    const at = new Date(picked);
    const found = pickedProblem(at, new Date());
    setProblem(found);
    if (found === undefined) {
      snooze(at);
    }
  };
  return (
    <Sheet
      sheet={sheet}
      heading="Snooze until"
      held={pending}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        pick();
      }}
      foot={
        <button
          type="button"
          className="secondary"
          disabled={pending}
          onClick={() => sheet.current?.close()}
        >
          Cancel
        </button>
      }
    >
      <ul className="snooze-choices">
        {snoozeChoices.map((choice) => {
          const at = snoozeTime(choice, now);
          return (
            <li key={choice}>
              <button
                type="button"
                className="secondary"
                disabled={pending}
                onClick={() => snooze(at)}
              >
                <span>{snoozeChoiceLabel[choice]}</span>{" "}
                <time className="muted" dateTime={at.toISOString()}>
                  {wakeWords.format(at)}
                </time>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="snooze-pick">
        <label htmlFor={`${id}-picked`}>Pick a date and time</label>
        <input
          id={`${id}-picked`}
          type="datetime-local"
          value={picked}
          min={localInputValue(now)}
          max={localInputValue(new Date(now.getTime() + maxSnooze))}
          aria-describedby={problem === undefined ? undefined : `${id}-error`}
          aria-invalid={problem === undefined ? undefined : true}
          onChange={(event) => {
            setPicked(event.target.value);
            setProblem(undefined);
          }}
        />
        <button type="submit" disabled={pending || picked === ""}>
          Snooze
        </button>
        {problem !== undefined && (
          <p id={`${id}-error`} className="field-error" role="alert">
            {problem}
          </p>
        )}
      </div>
    </Sheet>
  );
}
