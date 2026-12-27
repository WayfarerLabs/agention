import { useState } from "react";
import { useDeviceChoice, useDeviceOption } from "../../device.ts";
import type { IconName } from "../../icons.tsx";
import { keep, keys, read } from "../../storage.ts";

// Where the operator goes when they finish a thread, one choice this device
// keeps: back to the list, or on to the thread above or below it in that list.
// Archive all, Snooze, Mark unread from here, Archive through here on the
// latest message, and a send with Move on checked all go there; Back to threads,
// Thread above, and Thread below are plain moves it has no say in.
export const finishDestinations = ["list", "above", "below"] as const;
export type FinishDestination = (typeof finishDestinations)[number];

// Each destination's arrow, which every control that goes there carries, and
// where it goes in words, as the controls' names say it.
export const finishArrow: Record<FinishDestination, IconName> = {
  list: "arrow-left",
  above: "arrow-up",
  below: "arrow-down",
};
export const finishPlace: Record<FinishDestination, string> = {
  list: "the list",
  above: "the thread above",
  below: "the thread below",
};

// Where this device keeps where finishing a thread goes, and whether a send
// moves on there.
export const finishedChoice = "agention.when-finished-go-to";
export const moveOnChoice = "agention.move-on-after-sending";

// Where earlier releases kept the choices these replace: where Archive all
// went (Auto-advance); where a send went, staying among them (After
// sending); and before that, whether a send went back to the list or stayed.
export const autoAdvanceChoice = "agention.auto-advance";
export const afterSendingChoice = "agention.after-sending";
export const goBackChoice = "agention.go-back-after-sending";

const destinationOf = (value: string | undefined) =>
  finishDestinations.find((each) => each === value);

// seedFinishing carries an earlier release's choices over, once, on a device
// that keeps neither choice yet, and keeps both. Where finishing goes is
// Auto-advance's, which an earlier release took to be the thread above unless
// the operator chose otherwise, so it is that on a device an earlier release
// used, one holding any of this web UI's keys, and the list only on a device
// new to it. A send moves on unless After sending stayed, or, with no After
// sending kept, the choice before it to go back or stay did. The earlier
// choices stay kept, so an earlier release run again finds them as it left
// them. The page seeds them as it starts (main.tsx), before anything it does
// keeps a key of its own, and each hook reading them seeds them too, which
// changes nothing once they are kept.
export function seedFinishing(): void {
  if (read(finishedChoice) !== undefined || read(moveOnChoice) !== undefined) {
    return;
  }
  const used = keys("agention.").some((key) => key !== finishedChoice && key !== moveOnChoice);
  const afterSending = read(afterSendingChoice);
  const stayed =
    afterSending === "stay" ||
    (destinationOf(afterSending) === undefined && read(goBackChoice) === "false");
  keep(finishedChoice, destinationOf(read(autoAdvanceChoice)) ?? (used ? "above" : "list"));
  keep(moveOnChoice, String(!stayed));
}

// useFinishing gives where finishing a thread goes on this device, the list
// unless the operator chooses otherwise or an earlier release's choice says
// so, and a way to change and keep it.
export function useFinishing(): [FinishDestination, (to: FinishDestination) => void] {
  useState(seedFinishing);
  return useDeviceOption(finishedChoice, finishDestinations, "list");
}

// useMoveOn gives whether a send moves on where finishing goes, on this
// device, as an earlier release's choice says, or else so; and a way to
// change and keep it.
export function useMoveOn(): [boolean, (moveOn: boolean) => void] {
  useState(seedFinishing);
  return useDeviceChoice(moveOnChoice, true);
}
