import { useId } from "react";
import { type FinishDestination, finishDestinations, useFinishing } from "../thread/finishing.ts";

const finishLabels: Record<FinishDestination, string> = {
  list: "List",
  above: "Thread above",
  below: "Thread below",
};

// Settings' threads section: where finishing a thread takes the operator.
// This browser keeps the choice.
export function ThreadsSection() {
  const [finishTo, setFinishTo] = useFinishing();
  const id = useId();
  return (
    <>
      <label htmlFor={`${id}-finish`}>When you finish a thread, go to</label>
      <select
        id={`${id}-finish`}
        value={finishTo}
        aria-describedby={`${id}-finish-hint`}
        onChange={(event) => {
          const chosen = finishDestinations.find((option) => option === event.target.value);
          if (chosen !== undefined) {
            setFinishTo(chosen);
          }
        }}
      >
        {finishDestinations.map((option) => (
          <option key={option} value={option}>
            {finishLabels[option]}
          </option>
        ))}
      </select>
      <p className="hint" id={`${id}-finish-hint`}>
        Where you go once you finish a thread with Archive all, Snooze, Mark unread from here,
        Archive through here on its latest message, or a message you send with Move on checked: back
        to the list you came from, or the thread that was just above it or just below it there. At
        the end of the list that way, you go back to the list. Back to threads, Thread above, and
        Thread below always go where they say. This browser keeps the choice.
      </p>
    </>
  );
}
