import { type RefObject, useLayoutEffect, useRef } from "react";
import { useDeviceChoice, useDeviceOption } from "../../device.ts";
import { IconCheckbox, PickList } from "../../icon-controls.tsx";
import type { IconName } from "../../icons.tsx";

// Where Send takes the operator once the server accepts the message: nowhere,
// staying on the thread; back to the list; or on to the thread above or
// below.
const destinations = ["stay", "list", "above", "below"] as const;
export type Destination = (typeof destinations)[number];

// What follows a message the server accepts: whether the thread is archived,
// and where the operator goes, which the archive does not change.
export interface AfterSending {
  to: Destination;
  archive: boolean;
}

// Each destination as After sending offers it: its arrow, the word the
// control shows where it has room, and what its option says it does, naming
// sending, since a phone's own picker shows the options without the
// control's name.
const destinationOptions: readonly {
  value: Destination;
  icon: IconName;
  shown: string;
  label: string;
}[] = [
  { value: "stay", icon: "stay", shown: "Stay", label: "After sending, stay on this thread" },
  { value: "list", icon: "arrow-left", shown: "List", label: "After sending, go back to the list" },
  {
    value: "above",
    icon: "arrow-up",
    shown: "Above",
    label: "After sending, open the thread above",
  },
  {
    value: "below",
    icon: "arrow-down",
    shown: "Below",
    label: "After sending, open the thread below",
  },
];

// Where this device keeps where to go after sending, and whether to archive
// the thread then.
export const afterSendingChoice = "agention.after-sending";
export const archiveAfterSendingChoice = "agention.archive-after-sending";

// Where an earlier release kept whether to go back after sending, which this
// device's choice carries on from: back to the list, or staying.
export const goBackChoice = "agention.go-back-after-sending";

// useAfterSending gives what follows a message the server accepts, choices
// this device keeps: back to the list, archiving nothing, unless they choose
// otherwise, or, with no destination kept, as the earlier release's choice to
// go back or stay was. It gives a way to change and keep them too.
export function useAfterSending(): [AfterSending, (after: AfterSending) => void] {
  const [wentBack] = useDeviceChoice(goBackChoice, true);
  const [to, keepTo] = useDeviceOption(
    afterSendingChoice,
    destinations,
    wentBack ? "list" : "stay",
  );
  const [archive, keepArchive] = useDeviceChoice(archiveAfterSendingChoice, false);
  const choose = (after: AfterSending) => {
    keepTo(after.to);
    keepArchive(after.archive);
  };
  return [{ to, archive }, choose];
}

// AfterSendingOption is After sending, compact enough for the Send row at a
// phone's width: a pick list of where Send takes the operator, its arrow the
// way it goes, and a checkbox for archiving the thread first, which goes
// with any of them. It sits in that row, which stays at the foot of the
// screen, and below it while dictation shows its controls; no style can move
// a control out of that row, so moving it mounts it afresh. The one leaving
// records, in its layout cleanup, which of its controls had focus, before
// React removes it from the page; the one arriving gives that control focus
// back in the same commit's layout effects, before dictation's own focus
// moves run.
export function AfterSendingOption({
  value,
  onChange,
  disabled,
  hadFocus,
}: {
  value: AfterSending;
  onChange: (value: AfterSending) => void;
  disabled: boolean;
  // The place among its controls of the one that had focus, or -1.
  hadFocus: RefObject<number>;
}) {
  const pair = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = pair.current;
    const controls = () => [...(element?.querySelectorAll<HTMLElement>("select, input") ?? [])];
    controls()[hadFocus.current]?.focus();
    hadFocus.current = -1;
    return () => {
      hadFocus.current = controls().findIndex((control) => control === document.activeElement);
    };
  }, [hadFocus]);
  const to = destinationOptions.find((option) => option.value === value.to);
  return (
    <div ref={pair} className="after-sending">
      {/* For the eye, where there is room: each control's name says it. */}
      <span className="caption" aria-hidden="true">
        After sending
      </span>
      <PickList
        icon={to?.icon ?? "arrow-left"}
        label="After sending"
        value={value.to}
        options={destinationOptions}
        disabled={disabled}
        choose={(chosen) => onChange({ ...value, to: chosen })}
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
