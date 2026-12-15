import { useLayoutEffect, useRef } from "react";
import { BriefTime } from "../../format.tsx";
import { Icon } from "../../icons.tsx";

// SnoozedLine says, in a snoozed thread's head, until when it is snoozed,
// with Unsnooze, which ends the snooze now. While Unsnooze waits it is
// unavailable but keeps focus (aria-disabled); and once the snooze has ended
// and the line goes, focus it held goes to the thread's heading, which
// stays, rather than being lost.
export function SnoozedLine({
  until,
  waiting,
  unsnooze,
}: {
  until: string;
  waiting: boolean;
  unsnooze: () => void;
}) {
  const line = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const shown = line.current;
    return () => {
      if (shown?.contains(document.activeElement) === true) {
        shown.closest(".thread-page")?.querySelector<HTMLElement>("h1")?.focus();
      }
    };
  }, []);
  return (
    <p ref={line} className="thread-status snoozed">
      <Icon name="snooze" />{" "}
      <span>
        Snoozed until <BriefTime value={until} />
      </span>{" "}
      <button
        type="button"
        className="secondary"
        aria-disabled={waiting || undefined}
        onClick={() => {
          if (!waiting) {
            unsnooze();
          }
        }}
      >
        Unsnooze
      </button>
    </p>
  );
}
