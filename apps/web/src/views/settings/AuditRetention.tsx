import {
  type AuditSettings,
  type AuditSettingsInput,
  auditKeepDays,
  auditRetentionDays,
} from "@wayfarerlabs/agention-api";
import { type FormEvent, type RefObject, useId, useLayoutEffect, useRef, useState } from "react";
import { ApiFailure, describeFailure, request } from "../../api.ts";
import { Confirmation, Failure, Status } from "../../components.tsx";
import { useAction } from "../../data.ts";
import { plural } from "../../format.tsx";
import { needingRecent, RecentSignIn } from "./RecentSignIn.tsx";

// Settings' audit log retention: how many days the database keeps events,
// with where it comes from, and how many renamed daily files the audit
// directory keeps, read-only. A window agention serve's option sets shows as
// set there and cannot be changed here; otherwise it is a whole number, 0
// keeping every event, saved behind a recent sign-in, or cleared back to its
// default. A shorter window that would remove events no sink set up holds
// is refused by the server unless confirmed, so the section asks first,
// naming how many the server counted, and saves again once the operator
// confirms. The server's other refusals show at the field. The files' keep is
// --audit-keep-days alone, so the section shows it with how to change it.

const days = (value: number) => (value === 0 ? "Every event, kept forever" : plural(value, "day"));
const files = (value: number) => (value === 0 ? "Every file" : plural(value, "file"));

// A save the server refused until the operator confirms removing events no
// sink holds: what it sent, what to say once saved, how many events the
// server counted it would remove, and the control it was made from, where
// focus returns once the question is answered.
interface Asking {
  body: AuditSettingsInput;
  said: string;
  count: number;
  opener: RefObject<HTMLButtonElement | null>;
}

// removalQuestion asks to confirm a shorter window, naming how many events it
// removes that no sink keeps a copy of.
function removalQuestion({ body, count }: Asking): string {
  const shorter = plural(body.retention_days ?? auditRetentionDays.default, "day");
  return count === 0
    ? `Shorten retention to ${shorter}? It removes no event yet, but no sink set up keeps a ` +
        "copy of those it removes later."
    : `Shorten retention to ${shorter}? No sink set up keeps a copy of the ` +
        `${plural(count, "event")} it removes.`;
}

export function AuditRetention({
  settings,
  recent,
  refresh,
}: {
  settings: AuditSettings;
  // Whether this browser signed in recently enough to save.
  recent: boolean;
  refresh: () => Promise<unknown>;
}) {
  const id = useId();
  const save = useAction();
  const saveButton = useRef<HTMLButtonElement>(null);
  const defaultButton = useRef<HTMLButtonElement>(null);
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
  // Where focus returns once the question is answered: its opener, or Save
  // when a save took the opener away, as one restoring the default does.
  const returnTo = useRef<RefObject<HTMLButtonElement | null>>(undefined);
  useLayoutEffect(() => {
    if (asking === undefined && returnTo.current !== undefined) {
      (returnTo.current.current ?? saveButton.current)?.focus();
      returnTo.current = undefined;
    }
  }, [asking]);
  const answer = () => {
    returnTo.current = asking?.opener;
    setAsking(undefined);
  };

  const send = async (
    body: AuditSettingsInput,
    said: string,
    opener: RefObject<HTMLButtonElement | null>,
  ) => {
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
        if (
          failure instanceof ApiFailure &&
          failure.wouldRemove !== undefined &&
          body.confirm_removal !== true
        ) {
          return { count: failure.wouldRemove };
        }
        throw failure;
      }
    });
    if (result === undefined) {
      return;
    }
    if ("count" in result) {
      setAsking({ body, said, count: result.count, opener });
      return;
    }
    setDraft({ text: String(result.saved.retention_days.value), over: settings });
    setProblem(undefined);
    setStatus(said);
    await refresh();
  };

  const confirm = async (asked: Asking) => {
    await send({ ...asked.body, confirm_removal: true }, asked.said, asked.opener);
    answer();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const { max } = auditRetentionDays;
    const text = value.trim();
    const number = /^\d{1,6}$/.test(text) ? Number(text) : Number.NaN;
    if (!(number >= 0 && number <= max)) {
      setProblem(`Enter a whole number from 0 to ${max.toLocaleString("en")}.`);
      return;
    }
    setProblem(undefined);
    await send({ retention_days: number }, "Retention saved.", saveButton);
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
            />
            {shownProblem !== undefined && (
              <p id={`${fieldId}-error`} className="field-error">
                {shownProblem}
              </p>
            )}
          </div>
          <Failure failure={refused === undefined ? save.failure : undefined} />
          {asking !== undefined ? (
            // Escape answers the question with Cancel.
            <div
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  answer();
                }
              }}
            >
              <Confirmation
                question={removalQuestion(asking)}
                confirmLabel="Shorten retention"
                waiting={save.pending}
                onConfirm={() => {
                  if (!save.pending) {
                    void confirm(asking);
                  }
                }}
                onCancel={answer}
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
                  onClick={() =>
                    void send({ retention_days: null }, "Default restored.", defaultButton)
                  }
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
          />
          <p className="hint" id={`${id}-applies`}>
            A shorter window removes what falls past it within 10 minutes, or, while no sink keeps a
            copy, once a warning has shown for 5 days.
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
