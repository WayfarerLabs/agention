import {
  type AuditSettings,
  type AuditSettingsInput,
  auditKeepDays,
  auditRetentionDays,
} from "@wayfarerlabs/agention-api";
import {
  type FormEvent,
  type KeyboardEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ApiFailure, describeFailure, request } from "../../api.ts";
import { Confirmation, Failure, focusLeftWith, Status } from "../../components.tsx";
import { useAction } from "../../data.ts";
import { plural } from "../../format.tsx";
import { cancelOnEscape } from "../../keyboard.tsx";
import { needingRecent, RecentSignIn } from "./RecentSignIn.tsx";

// Settings' audit log retention: how many days the database keeps events,
// with where it comes from, and how many renamed daily files the audit
// directory keeps, read-only. A window agention serve's option sets shows as
// set there and cannot be changed here; otherwise it is a whole number, 0
// keeping every event, saved behind a recent sign-in, or cleared back to its
// default. A shorter window that would remove events no sink set up holds
// is refused by the server unless confirmed, so the section asks first,
// naming how many the server counted, and saves again once the operator
// confirms. The question stays open over a confirmed save that fails, and
// closes once the sign-in is no longer recent, leaving Save held back under
// the offer to sign in again. The server's other refusals show at the field.
// The files' keep is --audit-keep-days alone, so the section shows it with
// how to change it.

const days = (value: number) => (value === 0 ? "Every event, kept forever" : plural(value, "day"));
const files = (value: number) => (value === 0 ? "Every file" : plural(value, "file"));

// A save the server refused until the operator confirms removing events no
// sink holds: what it sent, and how many events the server counted it would
// remove.
interface Asking {
  body: AuditSettingsInput;
  count: number;
}

// restoring says whether a save clears the window back to its default, which
// "Use the default" sends, rather than saving the field's.
const restoring = (body: AuditSettingsInput) => body.retention_days === null;

// removalQuestion asks to confirm a shorter window, naming how many events it
// removes that no sink keeps a copy of.
function removalQuestion({ body, count }: Asking): string {
  const shorter = plural(body.retention_days ?? auditRetentionDays.default, "day");
  return count === 0
    ? `Shorten retention to ${shorter}? It removes no event yet, but no sink set up keeps a ` +
        "copy of those it removes later."
    : `Shorten retention to ${shorter}? No sink set up keeps a copy of the ` +
        `${plural(count, "event")} it removes, or of those it removes later.`;
}

export function AuditRetention({
  settings,
  recent,
  refresh,
  fieldKeys,
}: {
  settings: AuditSettings;
  // Whether this browser signed in recently enough to save.
  recent: boolean;
  refresh: () => Promise<unknown>;
  // The section's key handler for its text fields, whose Escape leaves for
  // its heading (useFieldShortcuts).
  fieldKeys: (event: KeyboardEvent) => void;
}) {
  const id = useId();
  const save = useAction();
  const saveButton = useRef<HTMLButtonElement>(null);
  const defaultButton = useRef<HTMLButtonElement>(null);
  const signInAgain = useRef<HTMLButtonElement>(null);
  const retention = settings.retention_days;
  // What the operator typed, until a save takes it; until then the field
  // shows the window as it stands, following it as it changes. A save leaves
  // what it took, over the settings it was made from, until newer ones land.
  const [draft, setDraft] = useState<{ text: string; over?: AuditSettings }>();
  const value =
    draft !== undefined && (draft.over === undefined || draft.over === settings)
      ? draft.text
      : String(retention.value);
  const [problem, setProblem] = useState<string>();
  const [status, setStatus] = useState("");
  const [asking, setAsking] = useState<Asking>();
  // Once the question is answered, focus goes to Save after a confirmed
  // save, since one restoring the default takes its own button away once the
  // settings are read again; to the button the question came from when it is
  // cancelled; and, closed for want of a recent sign-in, to the offer to sign
  // in again. It moves only from where the question left it, never from
  // where the operator has put it since.
  const answered = useRef<AuditSettingsInput>(undefined);
  useLayoutEffect(() => {
    if (asking === undefined && answered.current !== undefined) {
      const { confirm_removal: confirmed } = answered.current;
      const opener = confirmed !== true && restoring(answered.current) ? defaultButton : saveButton;
      const target = recent ? (opener.current ?? saveButton.current) : signInAgain.current;
      if (focusLeftWith()) {
        target?.focus();
      }
      answered.current = undefined;
    }
  }, [asking]);
  // A default restored with no question takes its own button away once the
  // settings are read again, so focus left on it moves to Save, as after a
  // confirmed save.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (restored.current && defaultButton.current === null) {
      restored.current = false;
      if (focusLeftWith()) {
        saveButton.current?.focus();
      }
    }
  }, [settings]);
  const answer = (body: AuditSettingsInput) => {
    answered.current = body;
    setAsking(undefined);
  };
  // Cancel and Escape wait for a confirmed save in flight, which they could
  // no longer stop, and which answers the question once it lands.
  const cancel = () => {
    if (!save.pending && asking !== undefined) {
      answer(asking.body);
    }
  };
  // A question open once the sign-in is no longer recent closes, as one
  // whose confirmed save failed for it does, waiting for a confirmed save in
  // flight to land. It closes rather than disabling its
  // confirmation, as ConfirmButton's would be, so Save is mounted for Sign in
  // again to focus, and the count it named, stale by then, is not offered.
  useLayoutEffect(() => {
    if (!recent && asking !== undefined && !save.pending) {
      answer(asking.body);
    }
  }, [recent, asking, save.pending]);

  const send = async (body: AuditSettingsInput) => {
    setProblem(undefined);
    setStatus("");
    const result = await save.run(async (csrf) => {
      try {
        const saved = await needingRecent(
          request<AuditSettings>("POST", "/audit/settings", { csrf, body }),
          refresh,
        );
        return { saved };
      } catch (failure) {
        // A shortening that needs the operator's confirmation, which they
        // have not yet given.
        if (failure instanceof ApiFailure && failure.wouldRemove !== undefined) {
          return { count: failure.wouldRemove };
        }
        throw failure;
      }
    });
    if (result === undefined) {
      return;
    }
    if ("count" in result) {
      setAsking({ body, count: result.count });
      return;
    }
    // A confirmed save answers its question as soon as it lands, before the
    // settings are read again. One that fails leaves the question open.
    if (body.confirm_removal === true) {
      answer(body);
    } else if (restoring(body)) {
      restored.current = true;
    }
    setDraft({ text: String(result.saved.retention_days.value), over: settings });
    setStatus(restoring(body) ? "Default restored." : "Retention saved.");
    await refresh();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // Enter in the field while a save is in flight or a question is open,
    // when the form has no Save button to hold it back.
    if (save.pending || asking !== undefined) {
      return;
    }
    const { max } = auditRetentionDays;
    const text = value.trim();
    const number = /^\d{1,6}$/.test(text) ? Number(text) : Number.NaN;
    if (!(number >= 0 && number <= max)) {
      setProblem(`Enter a whole number from 0 to ${max.toLocaleString("en")}.`);
      return;
    }
    await send({ retention_days: number });
  };

  const refused =
    save.failure instanceof ApiFailure && save.failure.field === "retention_days"
      ? describeFailure(save.failure)
      : undefined;
  const shownProblem = problem ?? refused;
  const signInReason = recent ? undefined : `${id}-recent`;
  const fieldId = `${id}-days`;
  const keep = settings.keep_days;

  return (
    <section aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>Retention</h3>
      {retention.source === "option" ? (
        <div className="setting">
          <p className="label">Days the database keeps events</p>
          <p className="setting-value">{days(retention.value)}</p>
          <p className="hint">
            Set by agention serve&apos;s <code>--audit-retention-days</code> when the server
            started. To change it here, remove that option and restart the server.
          </p>
        </div>
      ) : (
        <form noValidate onSubmit={(event) => void submit(event)}>
          <div className="setting">
            <label htmlFor={fieldId}>Days the database keeps events</label>
            <p className="hint" id={`${fieldId}-hint`}>
              0 keeps every event. Older events are removed once every sink has them.{" "}
              {retention.source === "settings"
                ? `Saved here: ${days(retention.value)}.`
                : `The default: ${days(retention.value)}.`}
            </p>
            <input
              id={fieldId}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={value}
              // Typing would drop the question under a confirmed save in flight.
              readOnly={asking !== undefined && save.pending}
              aria-invalid={shownProblem === undefined ? undefined : true}
              aria-describedby={[
                `${fieldId}-hint`,
                ...(shownProblem === undefined ? [] : [`${fieldId}-error`]),
              ].join(" ")}
              onChange={(event) => {
                // A question about another window no longer applies.
                setAsking(undefined);
                setDraft({ text: event.target.value });
              }}
              onKeyDown={fieldKeys}
            />
            {shownProblem !== undefined && (
              <p id={`${fieldId}-error`} className="field-error">
                {shownProblem}
              </p>
            )}
          </div>
          <Failure failure={refused === undefined ? save.failure : undefined} />
          {asking !== undefined ? (
            <div onKeyDown={cancelOnEscape(cancel)}>
              <Confirmation
                question={removalQuestion(asking)}
                confirmLabel="Shorten retention"
                waiting={save.pending}
                onConfirm={() => {
                  if (!save.pending) {
                    void send({ ...asking.body, confirm_removal: true });
                  }
                }}
                onCancel={cancel}
              />
            </div>
          ) : (
            <div className="actions">
              <button
                ref={saveButton}
                type="submit"
                disabled={!recent || save.pending}
                aria-describedby={signInReason ?? `${id}-applies`}
              >
                Save
              </button>
              {retention.source === "settings" && (
                <button
                  ref={defaultButton}
                  type="button"
                  className="secondary"
                  disabled={!recent || save.pending}
                  aria-describedby={signInReason}
                  onClick={() => void send({ retention_days: null })}
                >
                  Use the default
                </button>
              )}
            </div>
          )}
          <RecentSignIn
            held={!recent}
            unlocks="change retention"
            reason={`${id}-recent`}
            refresh={refresh}
            control={saveButton}
            offer={signInAgain}
          />
          <p className="hint" id={`${id}-applies`}>
            A shorter window removes what falls past it within 10 minutes, or, while no sink has its
            place kept, once a warning has shown for 5 days.
          </p>
          {status !== "" && <Status>{status}</Status>}
        </form>
      )}
      <div className="setting audit-keep">
        <p className="label">Renamed audit files kept</p>
        <p className="setting-value">{files(keep.value)}</p>
        <p className="hint">
          {keep.source === "option" ? (
            <>
              Set by agention serve&apos;s <code>--audit-keep-days</code> when the server
              started.{" "}
            </>
          ) : (
            "The default. "
          )}
          It applies while agention serve is given <code>--audit-dir</code>. To change it, give
          agention serve <code>--audit-keep-days N</code>, from 0, keeping every file, to{" "}
          {auditKeepDays.max.toLocaleString("en")}, and restart it.
        </p>
      </div>
    </section>
  );
}
