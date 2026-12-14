import { type RefObject, useLayoutEffect, useRef } from "react";
import { useDeviceChoice } from "../../device.ts";
import { IconCheckbox } from "../../icon-controls.tsx";
import { type FinishDestination, finishArrow, finishPlace, useMoveOn } from "./finishing.ts";

// What follows a message the server accepts: whether the thread is archived,
// and whether the page moves on where finishing a thread goes (finishing.ts),
// or stays on the thread; the archive changes neither.
export interface AfterSending {
  moveOn: boolean;
  archive: boolean;
}

// Where this device keeps whether to archive the thread after sending.
export const archiveAfterSendingChoice = "agention.archive-after-sending";

// useAfterSending gives what follows a message the server accepts, choices
// this device keeps: moving on, archiving nothing, unless they choose
// otherwise, or an earlier release's choice says otherwise (finishing.ts).
// It gives a way to change and keep them too.
export function useAfterSending(): [AfterSending, (after: AfterSending) => void] {
  const [moveOn, keepMoveOn] = useMoveOn();
  const [archive, keepArchive] = useDeviceChoice(archiveAfterSendingChoice, false);
  const choose = (after: AfterSending) => {
    keepMoveOn(after.moveOn);
    keepArchive(after.archive);
  };
  return [{ moveOn, archive }, choose];
}

// AfterSendingOption is After sending, compact enough for the Send row at a
// phone's width: a checkbox for moving on, its arrow the way finishing a
// thread goes (to), and one for archiving the thread first, which goes with
// moving on or staying. It sits in that row, which stays at the foot of the
// screen, and below it while dictation shows its controls; no style can move
// a control out of that row, so moving it mounts it afresh. The one leaving
// records, in its layout cleanup, which of its controls had focus, before
// React removes it from the page; the one arriving gives that control focus
// back in the same commit's layout effects, before dictation's own focus
// moves run.
export function AfterSendingOption({
  value,
  to,
  onChange,
  disabled,
  hadFocus,
}: {
  value: AfterSending;
  to: FinishDestination;
  onChange: (value: AfterSending) => void;
  disabled: boolean;
  // The place among its controls of the one that had focus, or -1.
  hadFocus: RefObject<number>;
}) {
  const pair = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = pair.current;
    const controls = () => [...(element?.querySelectorAll<HTMLElement>("input") ?? [])];
    controls()[hadFocus.current]?.focus();
    hadFocus.current = -1;
    return () => {
      hadFocus.current = controls().findIndex((control) => control === document.activeElement);
    };
  }, [hadFocus]);
  return (
    <div ref={pair} className="after-sending">
      {/* For the eye, where there is room: each control's name says it. */}
      <span className="caption" aria-hidden="true">
        After sending
      </span>
      <IconCheckbox
        icon={finishArrow[to]}
        shown="Move on"
        name={`Move on to ${finishPlace[to]} after sending`}
        checked={value.moveOn}
        disabled={disabled}
        onChange={(moveOn) => onChange({ ...value, moveOn })}
      />
      <IconCheckbox
        icon="archive"
        shown="Archive"
        name="Archive after sending"
        checked={value.archive}
        disabled={disabled}
        onChange={(archive) => onChange({ ...value, archive })}
      />
    </div>
  );
}
