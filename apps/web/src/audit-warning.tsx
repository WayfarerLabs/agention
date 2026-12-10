import type { AuditSettings } from "@wayfarerlabs/agention-api";
import { useEffect, useId, useRef, useState } from "react";
import { changeLanded, request } from "./api.ts";
import { focusLeftWith } from "./components.tsx";
import { useResource } from "./data.ts";
import { absoluteTime, plural } from "./format.tsx";
import { Link } from "./router.tsx";
import { keep, read } from "./storage.ts";

// The warning above every signed-in view while the server is within 5 days
// of removing audit events no sink holds a copy of, or already is, which
// sends the operator to Settings to set a sink up. It reads the audit log's
// settings as views refresh, and at once when a change the page makes lands,
// so a window saved in Settings moves it. It is a landmark of its own in the
// page's flow, taking no focus and announcing nothing, since it is there as
// the page loads rather than news arriving. Dismissing it keeps, in this
// browser's storage, the database's window it was dismissed under, so it
// shows again under another window, and in another browser, or this one with
// its storage refused, until dismissed there; focus goes back where it came
// from. Settings' audit log says it whether dismissed or not.

export const dismissedKey = "agention.audit-warning-dismissed";

export const loadAuditSettings = (signal: AbortSignal) =>
  request<AuditSettings>("GET", "/audit/settings", { signal });

// WarningWords says what the warning warns of: from when the server removes
// events no sink holds, or that it is removing them.
export function WarningWords({
  settings,
  warning,
}: {
  settings: AuditSettings;
  warning: { deletes_at: string };
}) {
  const days = plural(settings.retention_days.value, "day");
  return Date.parse(warning.deletes_at) <= Date.now() ? (
    <>
      The server is removing audit events older than {days}, and no audit sink keeps a copy of
      Agention&apos;s audit log.
    </>
  ) : (
    <>
      No audit sink keeps a copy of Agention&apos;s audit log. From{" "}
      <time dateTime={warning.deletes_at}>{absoluteTime(warning.deletes_at)}</time>, the server
      removes events older than {days}.
    </>
  );
}

export function AuditWarning() {
  const settings = useResource(loadAuditSettings);
  const { refresh } = settings;
  useEffect(() => {
    window.addEventListener(changeLanded, refresh);
    return () => window.removeEventListener(changeLanded, refresh);
  }, [refresh]);
  const [dismissed, setDismissed] = useState(() => read(dismissedKey));
  const id = useId();
  const box = useRef<HTMLElement>(null);
  // Where focus came from when it entered the warning, which it returns to
  // as the warning goes.
  const came = useRef<HTMLElement | null>(null);
  const data = settings.data;
  if (data === undefined || data.warning === null) {
    return null;
  }
  const underWindow = String(data.retention_days.value);
  if (dismissed === underWindow) {
    return null;
  }
  const dismiss = () => {
    if (focusLeftWith(box.current)) {
      const back = came.current;
      if (back?.isConnected === true) {
        back.focus({ preventScroll: true });
      } else {
        document.getElementById("main")?.focus({ preventScroll: true });
      }
    }
    keep(dismissedKey, underWindow);
    setDismissed(underWindow);
  };
  return (
    <aside
      ref={box}
      className="notice warning audit-warning"
      aria-labelledby={`${id}-said`}
      onFocus={(event) => {
        if (
          event.relatedTarget instanceof HTMLElement &&
          box.current?.contains(event.relatedTarget) !== true
        ) {
          came.current = event.relatedTarget;
        }
      }}
    >
      <p id={`${id}-said`}>
        <WarningWords settings={data} warning={data.warning} />
      </p>
      <div className="actions">
        <Link to="/settings/audit-log">Set up a sink</Link>
        <button type="button" className="secondary" onClick={dismiss}>
          Dismiss
        </button>
      </div>
    </aside>
  );
}
