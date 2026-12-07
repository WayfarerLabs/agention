import {
  type AuditEvent,
  type AuditEventList,
  type AuditEventsQuery,
  type AuditSink,
  type AuditSinkList,
  auditEventsQuery,
  refusedSinkFix,
} from "@wayfarerlabs/agention-api";
import { type ReactNode, useId, useState } from "react";
import { request } from "../../api.ts";
import { Loadable, MoreButton, Tags } from "../../components.tsx";
import { type Page, usePages, useResource } from "../../data.ts";
import { Time } from "../../format.tsx";
import { Link, navigate, useLocation } from "../../router.tsx";
import type { SectionProps } from "./sections.ts";

// Settings' audit log: how each sink is delivering, then the events, newest
// first, a page at a time. The operator narrows the events to one credential
// or one action from an event that has it, and to failures alone; the
// filters live in the address, under the API's own names, so a narrowed log
// can be linked to, as an API key's entry does for its own events.

const pageSize = 50;

// The events the log is narrowed to, as the API's query names them.
type AuditFilters = Pick<
  AuditEventsQuery,
  "credential_kind" | "credential_id" | "action" | "outcome"
>;

const filterNames = ["credential_kind", "credential_id", "action", "outcome"] as const;

// filtersOf reads the filters from the address, through the API's own query
// schema: an address whose filters it refuses is read as none.
export function filtersOf(search: URLSearchParams): AuditFilters {
  const given = Object.fromEntries(
    filterNames.flatMap((name) => {
      const value = search.get(name);
      return value === null ? [] : [[name, value]];
    }),
  );
  const parsed = auditEventsQuery.safeParse(given);
  if (!parsed.success) {
    return {};
  }
  return Object.fromEntries(
    filterNames.flatMap((name) =>
      parsed.data[name] === undefined ? [] : [[name, parsed.data[name]]],
    ),
  ) as AuditFilters;
}

// searchOf writes the filters as the API's query names them.
function searchOf(filters: AuditFilters): URLSearchParams {
  const search = new URLSearchParams();
  for (const name of filterNames) {
    const value = filters[name];
    if (value !== undefined) {
      search.set(name, value);
    }
  }
  return search;
}

// auditLogHref is the audit log's address narrowed to the filters given.
export function auditLogHref(filters: AuditFilters): string {
  const query = searchOf(filters).toString();
  return query === "" ? "/settings/audit-log" : `/settings/audit-log?${query}`;
}

function loadAuditEvents(
  filters: AuditFilters,
  limit: number,
  before?: string,
  signal?: AbortSignal,
): Promise<AuditEventList> {
  const search = searchOf(filters);
  search.set("limit", String(limit));
  if (before !== undefined) {
    search.set("before", before);
  }
  return request<AuditEventList>("GET", `/audit/events?${search.toString()}`, {
    ...(signal === undefined ? {} : { signal }),
  });
}

const loadSinks = (signal: AbortSignal) =>
  request<AuditSinkList>("GET", "/audit/sinks", { signal });

// AuditLogSection is Settings' audit log section.
export function AuditLogSection(_: SectionProps) {
  const location = useLocation();
  const filters = filtersOf(location.searchParams);
  return (
    <>
      <p>
        Every change made to Agention but your drafts, every sign-in, and every change to a passkey,
        an API key, or an agent&apos;s registration, with the credential that made it and where it
        came from. Reading it is not recorded.
      </p>
      {/* Loaded afresh for each set of filters. */}
      <AuditLog key={auditLogHref(filters)} filters={filters} />
    </>
  );
}

const sinkNames: Record<AuditSink["kind"], string> = {
  stdout: "Standard output",
  file: "Files",
  otlp: "OpenTelemetry (OTLP)",
};

// AuditLog shows the sinks' delivery and the events under the filters, both
// loaded, and refreshed, together: each load of the list's first page reads
// the sinks beside it.
function AuditLog({ filters }: { filters: AuditFilters }) {
  const log = usePages<AuditEvent, { sinks: AuditSink[] }>(async (before, signal) => {
    const [page, sinks] = await Promise.all([
      loadAuditEvents(filters, pageSize, before, signal),
      before === undefined ? loadSinks(signal) : undefined,
    ]);
    const last = page.events.at(-1);
    return {
      rows: page.events,
      next: page.events.length === pageSize && last !== undefined ? String(last.seq) : undefined,
      sinks: sinks?.sinks ?? [],
    } satisfies Page<AuditEvent> & { sinks: AuditSink[] };
  });
  return (
    <Loadable data={log.data} failure={log.failure} retry={log.refresh}>
      {(data) => (
        <>
          <AuditSinks sinks={data.sinks} />
          <AuditEvents
            filters={filters}
            events={data.rows}
            more={<MoreButton next={data.next} loading={log.loading} more={log.more} />}
          />
        </>
      )}
    </Loadable>
  );
}

// AuditSinks shows how each sink delivers the log, or that none does.
function AuditSinks({ sinks }: { sinks: AuditSink[] }) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>Delivery</h3>
      {sinks.length === 0 ? (
        <p className="muted">
          No sink is configured, so the log is kept in Agention&apos;s database alone.
        </p>
      ) : (
        <ul className="audit-sinks">
          {sinks.map((sink) => (
            <li key={sink.kind} className="audit-sink">
              <h4>{sinkNames[sink.kind]}</h4>
              <SinkState sink={sink} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SinkState({ sink }: { sink: AuditSink }) {
  if (sink.delivered_seq === undefined) {
    return (
      <p className="where">
        Stopped: its place in the log was forgotten while the server ran. The next start delivers it
        again.
      </p>
    );
  }
  const why =
    sink.error_code ?? (sink.error_status === undefined ? undefined : `HTTP ${sink.error_status}`);
  const code = why === undefined ? null : <>: {why}</>;
  // A destination that refused a delivery for good paused the sink, which
  // sends nothing more until the server's next start; one no longer
  // configured keeps the refusal as its last failure, and no start resumes it.
  const paused = sink.configured && sink.error_class === "refused";
  return (
    <>
      <p className="where">
        {sink.behind === 0 || sink.behind === undefined ? (
          "Up to date"
        ) : (
          <>
            {sink.behind} {sink.behind === 1 ? "event" : "events"} behind
            {sink.oldest_undelivered !== undefined && (
              <>
                , the oldest recorded <Time value={sink.oldest_undelivered} />
              </>
            )}
          </>
        )}
        {sink.delivered_at !== undefined && (
          <>
            {" · "}last delivered <Time value={sink.delivered_at} />
          </>
        )}
      </p>
      {sink.failing_since !== undefined && (
        <Tags
          tags={[
            // A sink no longer configured is tried no more: what it kept is
            // the failure it last had, not one going on.
            sink.configured
              ? {
                  label: (
                    <>
                      {paused ? "Paused since " : "Failing since "}
                      <Time value={sink.failing_since} />
                      {code}
                    </>
                  ),
                  tone: "danger",
                }
              : {
                  label: (
                    <>
                      Last failure, failing since <Time value={sink.failing_since} />
                      {code}
                    </>
                  ),
                  tone: "warning",
                },
          ]}
        />
      )}
      {paused && sink.error_status !== undefined && (
        <p className="hint">
          Its destination refused a delivery for good, so it sends nothing more until the server
          restarts. To resume it, {refusedSinkFix(sink.error_status)}.
        </p>
      )}
      {!sink.configured && (
        <p className="hint">
          No longer configured, yet it keeps its place, which holds back retention. To let go of it,
          stop the server and run <code>agention audit forget-sink {sink.kind}</code>.
        </p>
      )}
    </>
  );
}

// AuditEvents shows the events under the filters, newest first, with the
// filters in force, each removable, and the switch for failures alone.
function AuditEvents({
  filters,
  events,
  more,
}: {
  filters: AuditFilters;
  events: AuditEvent[];
  more: ReactNode;
}) {
  const id = useId();
  // narrow goes to the log with the change made to the filters, undefined
  // removing one.
  const narrow = (change: Partial<Record<keyof AuditFilters, string | undefined>>) =>
    navigate(auditLogHref({ ...filters, ...change } as AuditFilters), { replace: true });
  const credential = filters.credential_kind;
  return (
    <section aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>Events</h3>
      <label className="check">
        <input
          type="checkbox"
          checked={filters.outcome === "failure"}
          onChange={(event) => narrow({ outcome: event.target.checked ? "failure" : undefined })}
        />
        Failures only
      </label>
      {(credential !== undefined || filters.action !== undefined) && (
        <ul className="tags audit-filters" aria-label="Filters">
          {credential !== undefined && (
            <li>
              <button
                type="button"
                className="secondary"
                onClick={() => narrow({ credential_kind: undefined, credential_id: undefined })}
              >
                Only {credentialFilterLabel(credential, filters.credential_id)}: show all
              </button>
            </li>
          )}
          {filters.action !== undefined && (
            <li>
              <button
                type="button"
                className="secondary"
                onClick={() => narrow({ action: undefined })}
              >
                Only <code>{filters.action}</code>: show all
              </button>
            </li>
          )}
        </ul>
      )}
      {events.length === 0 ? (
        <p className="muted">No events.</p>
      ) : (
        <ul className="audit-events">
          {events.map((event) => (
            <li key={event.seq}>
              <AuditEventItem
                event={event}
                onCredential={
                  credential === undefined
                    ? () =>
                        narrow({
                          credential_kind: event.credential.kind,
                          credential_id: event.credential.id,
                        })
                    : undefined
                }
                onAction={
                  filters.action === undefined ? () => narrow({ action: event.action }) : undefined
                }
              />
            </li>
          ))}
        </ul>
      )}
      {more}
    </section>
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

// credentialLabel names the credential an event was made with, by the names
// the event holds as they were when it was recorded.
function credentialLabel(event: AuditEvent): string {
  const credential = field(event.event, "unmapped", "credential");
  switch (event.credential.kind) {
    case "browser_session": {
      const passkey = text(field(credential, "passkey", "name"));
      return passkey === undefined ? "A browser" : `A browser, by passkey ${passkey}`;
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

function credentialFilterLabel(
  kind: NonNullable<AuditFilters["credential_kind"]>,
  id: string | undefined,
): string {
  switch (kind) {
    case "browser_session":
      return `browser session ${id ?? ""}`;
    case "api_key":
      return `API key ${id ?? ""}`;
    case "registration":
      return `registration ${id ?? ""}`;
    case "cli":
      return "the command line";
    case "none":
      return "no credential";
  }
}

// AuditEventItem is one event: its action, whether it failed, its credential
// and when, and, opened, where it came from and the event itself, with the
// ways to narrow the log to its credential or its action where offered.
function AuditEventItem({
  event,
  showCredential = true,
  onCredential,
  onAction,
}: {
  event: AuditEvent;
  // Whether the event names its credential, which a list of one credential's
  // events leaves to its heading.
  showCredential?: boolean;
  onCredential?: (() => void) | undefined;
  onAction?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const count = field(event.event, "count");
  const address =
    text(field(event.event, "src_endpoint", "ip")) ??
    text(field(event.event, "src_endpoint", "hostname"));
  const userAgent = text(field(event.event, "http_request", "user_agent"));
  const path = text(field(event.event, "http_request", "url", "path"));
  return (
    <article className="audit-event" aria-label={`${event.action}, event ${event.seq}`}>
      <p className="audit-event-head">
        <code>{event.action}</code>
        {event.outcome === "failure" && (
          <Tags
            tags={[
              {
                label:
                  typeof count === "number" && count > 1
                    ? `Failed ${count} times${event.open ? ", still counting" : ""}`
                    : `Failed${event.open ? ", still counting" : ""}`,
                tone: "danger",
              },
            ]}
          />
        )}
      </p>
      <p className="where">
        {showCredential && <>{credentialLabel(event)} · </>}
        <Time value={event.time} />
      </p>
      <details onToggle={(toggled) => setOpen(toggled.currentTarget.open)}>
        <summary>Details</summary>
        {open && (
          <>
            <dl className="audit-event-facts">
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
                  <button type="button" className="secondary" onClick={onCredential}>
                    Only this credential
                  </button>
                )}
                {onAction !== undefined && (
                  <button type="button" className="secondary" onClick={onAction}>
                    Only this action
                  </button>
                )}
              </div>
            )}
            <pre className="audit-event-json">{JSON.stringify(event.event, null, 2)}</pre>
          </>
        )}
      </details>
    </article>
  );
}

const recentCount = 10;

// RecentActivity is an API key's own newest events, loaded only once shown,
// with a link to all of them in the audit log.
export function RecentActivity({ keyId }: { keyId: number }) {
  const filters: AuditFilters = { credential_kind: "api_key", credential_id: String(keyId) };
  const events = useResource((signal) => loadAuditEvents(filters, recentCount, undefined, signal));
  return (
    <Loadable data={events.data} failure={events.failure} retry={events.refresh}>
      {(data) => (
        <>
          {data.events.length === 0 ? (
            <p className="muted">No activity recorded.</p>
          ) : (
            <ul className="audit-events">
              {data.events.map((event) => (
                <li key={event.seq}>
                  <AuditEventItem event={event} showCredential={false} />
                </li>
              ))}
            </ul>
          )}
          <p>
            <Link to={auditLogHref(filters)}>All of its activity in the audit log</Link>
          </p>
        </>
      )}
    </Loadable>
  );
}
