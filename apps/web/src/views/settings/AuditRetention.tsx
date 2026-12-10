import {
  type AuditSettings,
  type AuditSettingsInput,
  type AuditSink,
  auditKeepDays,
  auditRetentionDays,
} from "@wayfarerlabs/agention-api";
import { type FormEvent, useId, useRef, useState } from "react";
import { ApiFailure, describeFailure, request } from "../../api.ts";
import { Failure, Status } from "../../components.tsx";
import { useAction } from "../../data.ts";
import { plural } from "../../format.tsx";
import { needingRecent, RecentSignIn } from "./RecentSignIn.tsx";

// Settings' audit log retention: how many days the database keeps events,
// with where it comes from, and how many renamed daily files the audit
// directory keeps, read-only. A window agention serve's option sets shows as
// set there and cannot be changed here; otherwise it is a whole number, 0
// keeping every event, saved behind a recent sign-in, or cleared back to its
// default. The server refuses shortening it unless a sink set up holds what
// it would remove; the section says so beside it, and shows the server's
// refusal where a save meets it. The files' keep is --audit-keep-days alone,
// so the section shows it with how to change it.

const days = (value: number) => (value === 0 ? "Every event, kept forever" : plural(value, "day"));
const files = (value: number) => (value === 0 ? "Every file" : plural(value, "file"));

// shortenRefusal says why the server would refuse a shorter window, if it
// would: no sink set up holds its place in the log.
function shortenRefusal(sinks: AuditSink[]): string | undefined {
  const holding = sinks.some((sink) => sink.configured && sink.delivered_seq !== undefined);
  return holding
    ? undefined
    : "With no sink set up, Settings can only lengthen it: set one up under Delivery below, " +
        "or give agention serve --audit-retention-days.";
}

export function AuditRetention({
  settings,
  sinks,
  recent,
  refresh,
}: {
  settings: AuditSettings;
  sinks: AuditSink[];
  // Whether this browser signed in recently enough to save.
  recent: boolean;
  refresh: () => Promise<unknown>;
}) {
  const id = useId();
  const save = useAction();
  const saveButton = useRef<HTMLButtonElement>(null);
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

  const send = async (body: AuditSettingsInput, said: string) => {
    setStatus("");
    const saved = await save.run((csrf) =>
      needingRecent(request<AuditSettings>("POST", "/audit/settings", { csrf, body }), refresh),
    );
    if (saved !== undefined) {
      setDraft({ text: String(saved.retention_days.value), over: settings });
      setProblem(undefined);
      setStatus(said);
      await refresh();
    }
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
    await send({ retention_days: number }, "Retention saved.");
  };

  const refused =
    save.failure instanceof ApiFailure && save.failure.field === "retention_days"
      ? describeFailure(save.failure)
      : undefined;
  const shownProblem = problem ?? refused;
  const signInReason = recent ? undefined : `${id}-recent`;
  const fieldId = `${id}-days`;
  const shortenNote = shortenRefusal(sinks);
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
                ...(shortenNote === undefined ? [] : [`${fieldId}-shorten`]),
                ...(shownProblem === undefined ? [] : [`${fieldId}-error`]),
              ].join(" ")}
              onChange={(event) => setDraft({ text: event.target.value })}
            />
            {shortenNote !== undefined && (
              <p className="hint" id={`${fieldId}-shorten`}>
                {shortenNote}
              </p>
            )}
            {shownProblem !== undefined && (
              <p id={`${fieldId}-error`} className="field-error">
                {shownProblem}
              </p>
            )}
          </div>
          <Failure failure={refused === undefined ? save.failure : undefined} />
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
                type="button"
                className="secondary"
                disabled={!recent || save.pending}
                aria-describedby={signInReason}
                onClick={() => void send({ retention_days: null }, "Default restored.")}
              >
                Use the default
              </button>
            )}
          </div>
          <RecentSignIn
            held={!recent}
            unlocks="change retention"
            reason={`${id}-recent`}
            refresh={refresh}
            control={saveButton}
          />
          <p className="hint" id={`${id}-applies`}>
            A shorter window removes what falls past it within 10 minutes.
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
