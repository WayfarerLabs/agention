import type { AuditEvent } from "@wayfarerlabs/agention-api";
import { useId, useState } from "react";
import { absoluteTime, BriefTime } from "../../format.tsx";
import { Icon } from "../../icons.tsx";

// The audit log's events as a table, one row to an event, newest first, as
// Settings' audit log and an API key's Recent activity show them. A row's
// action is its header and its disclosure button, which opens a row beneath
// it onto where the event came from, the ways to narrow the log from it, and
// the event itself. Where the table is narrow, as on a phone, the credential's
// column gives way and the opened row names the credential instead
// (styles.css, .audit-table).

// What narrows the log from an event's opened row, where offered: to its
// credential, or to its action.
interface Narrowing {
  onCredential?: ((event: AuditEvent) => void) | undefined;
  onAction?: ((event: AuditEvent) => void) | undefined;
}

// AuditEventTable lays the events out, named by the heading labelledBy names.
// A list of one credential's events, as a key's own, leaves the credential to
// that heading and shows no column of it.
export function AuditEventTable({
  events,
  labelledBy,
  showCredential = true,
  narrowing = {},
}: {
  events: AuditEvent[];
  labelledBy: string;
  showCredential?: boolean;
  narrowing?: Narrowing;
}) {
  return (
    <div className="audit-table">
      <table aria-labelledby={labelledBy}>
        <thead>
          <tr>
            <th scope="col" className="audit-time">
              Time
            </th>
            <th scope="col" className="audit-action">
              Action
            </th>
            <th scope="col" className="audit-outcome">
              Outcome
            </th>
            {showCredential && (
              <th scope="col" className="audit-credential">
                Credential
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <AuditEventRow
              key={event.seq}
              event={event}
              showCredential={showCredential}
              narrowing={narrowing}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

// AuditEventRow is one event's row and, while opened, the row of its detail
// beneath it, across every column.
function AuditEventRow({
  event,
  showCredential,
  narrowing,
}: {
  event: AuditEvent;
  showCredential: boolean;
  narrowing: Narrowing;
}) {
  const detail = useId();
  const [open, setOpen] = useState(false);
  const { onCredential, onAction } = narrowing;
  const count = field(event.event, "count");
  const address =
    text(field(event.event, "src_endpoint", "ip")) ??
    text(field(event.event, "src_endpoint", "hostname"));
  const userAgent = text(field(event.event, "http_request", "user_agent"));
  const path = text(field(event.event, "http_request", "url", "path"));
  return (
    <>
      <tr className="audit-row">
        <td className="audit-time">
          <BriefTime value={event.time} />
        </td>
        <th scope="row" className="audit-action">
          <button
            type="button"
            className="audit-toggle"
            aria-expanded={open}
            aria-controls={open ? detail : undefined}
            onClick={() => setOpen(!open)}
          >
            <Icon name="expand" />
            <code>{event.action}</code>
          </button>
        </th>
        <td className="audit-outcome">
          {event.outcome === "failure" ? (
            <span className="flag danger">
              {typeof count === "number" && count > 1 ? `Failed ${count} times` : "Failed"}
              {event.open && ", still counting"}
            </span>
          ) : (
            <span className="muted">Succeeded</span>
          )}
        </td>
        {showCredential && <td className="audit-credential">{credentialLabel(event)}</td>}
      </tr>
      {open && (
        <tr id={detail} className="audit-detail">
          <td colSpan={showCredential ? 4 : 3}>
            <dl className="audit-event-facts">
              {showCredential && (
                // The credential's column gives way where the table is
                // narrow, and this takes its place (styles.css).
                <>
                  <dt className="audit-credential-fact">Credential</dt>
                  <dd className="audit-credential-fact">{credentialLabel(event)}</dd>
                </>
              )}
              <dt>Time</dt>
              <dd>{absoluteTime(event.time)}</dd>
              <dt>Sequence</dt>
              <dd>{event.seq}</dd>
              {address !== undefined && (
                <>
                  <dt>From</dt>
                  <dd>{address}</dd>
                </>
              )}
              {path !== undefined && (
                <>
                  <dt>Path</dt>
                  <dd>
                    <code>{path}</code>
                  </dd>
                </>
              )}
              {userAgent !== undefined && (
                <>
                  <dt>Browser or program</dt>
                  <dd>{userAgent}</dd>
                </>
              )}
            </dl>
            {(onCredential !== undefined || onAction !== undefined) && (
              <div className="actions">
                {onCredential !== undefined && (
                  <button type="button" className="secondary" onClick={() => onCredential(event)}>
                    Only this credential
                  </button>
                )}
                {onAction !== undefined && (
                  <button type="button" className="secondary" onClick={() => onAction(event)}>
                    Only this action
                  </button>
                )}
              </div>
            )}
            <pre className="audit-event-json">{JSON.stringify(event.event, null, 2)}</pre>
          </td>
        </tr>
      )}
    </>
  );
}

// What an OCSF event says that the log shows, read defensively, since the
// event is a document of the server's, not a schema of the API's.
const field = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>(
    (at, key) =>
      at !== null && typeof at === "object" ? (at as Record<string, unknown>)[key] : undefined,
    value,
  );
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

// credentialLabel names the credential an event was made with, briefly, to
// fit its column, by the names the event holds as they were when it was
// recorded: a browser session, which narrowing to it narrows to, by the
// passkey that signed it in.
function credentialLabel(event: AuditEvent): string {
  const credential = field(event.event, "unmapped", "credential");
  switch (event.credential.kind) {
    case "browser_session": {
      const passkey = text(field(credential, "passkey", "name"));
      return passkey === undefined ? "Browser" : `Browser, passkey ${passkey}`;
    }
    case "api_key": {
      const name = text(field(credential, "name"));
      return name === undefined ? `API key ${event.credential.id ?? ""}` : `API key ${name}`;
    }
    case "registration": {
      const agent = text(field(credential, "agent"));
      const session = text(field(credential, "session"));
      return agent === undefined || session === undefined
        ? "An agent's new registration"
        : `Agent ${agent}/${session}`;
    }
    case "cli": {
      const user = text(field(credential, "os_user"));
      return user === undefined ? "The command line" : `The command line, as ${user}`;
    }
    case "none":
      return "No credential";
  }
}
