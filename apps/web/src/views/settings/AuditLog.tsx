import {
  type AuditEvent,
  type AuditEventList,
  type AuditEventsQuery,
  type AuditSettings,
  type AuditSink,
  type AuditSinkList,
  aboutTheEvents,
  auditEventsQuery,
  auditSinkKind,
  refusedSinkFix,
} from "@wayfarerlabs/agention-api";
import { type KeyboardEvent, type ReactNode, useCallback, useId } from "react";
import { request } from "../../api.ts";
import { loadAuditSettings, WarningWords } from "../../audit-warning.tsx";
import { Loadable, MoreButton, Tags } from "../../components.tsx";
import { type Page, usePages, useResource } from "../../data.ts";
import { plural, Time } from "../../format.tsx";
import { useFieldShortcuts } from "../../keyboard.tsx";
import { ExternalLink } from "../../markdown/Markdown.tsx";
import { Link, navigate, useLocation } from "../../router.tsx";
import { AuditEventTable } from "./AuditEvents.tsx";
import { AuditRetention } from "./AuditRetention.tsx";
import { guideAt, SinkSetup } from "./AuditSinkSetup.tsx";
import { useRecentSignIn } from "./RecentSignIn.tsx";
import type { SectionProps } from "./sections.ts";

// Settings' audit log: a convenience over the recent events the database
// keeps, which says first where to look for anything older, and warns while
// events no sink holds are about to be removed, then the retention windows,
// then how each kind of sink is delivering or how to set it up, then the
// events, newest first, a page at a time. The operator narrows the events to
// one credential or one action from an event that has it, and to failures
// alone; the filters live in the address, under the API's own names, so a
// narrowed log can be linked to, as an API key's entry does for its own
// events.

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

type Loaded = { sinks: AuditSink[]; settings: AuditSettings | undefined };

// AuditLogSection is Settings' audit log section.
export function AuditLogSection({ focusHeading }: SectionProps) {
  const location = useLocation();
  const filters = filtersOf(location.searchParams);
  const fieldKeys = useFieldShortcuts("Settings", { leaveSettingsField: focusHeading });
  return (
    <>
      <p>
        Every change made to Agention but your drafts, read marks, acknowledgments, and agents' test
        messages, every sign-in, and every change to a passkey, an API key, or an agent&apos;s
        registration, with the credential that made it and where it came from. Reading it is not
        recorded.
      </p>
      {/* Loaded afresh for each set of filters. */}
      <AuditLog key={auditLogHref(filters)} filters={filters} fieldKeys={fieldKeys} />
    </>
  );
}

export const sinkNames: Record<AuditSink["kind"], string> = {
  stdout: "Standard output",
  file: "Files",
  otlp: "OpenTelemetry (OTLP)",
};

// Where each sink delivers the log, as the record's note names it.
export const sinkPlaces: Record<AuditSink["kind"], string> = {
  stdout: "the server's standard output",
  file: "the daily files in the audit directory",
  otlp: "your OTLP destination",
};

const operatorGuide = guideAt("#audit-log");

const allOf = new Intl.ListFormat("en", { type: "conjunction" });

// AuditLog shows where to look for older events, the retention windows, the
// sinks' delivery, and the events under the filters, all loaded, and
// refreshed, together: each load of the list's first page reads the sinks and
// the settings beside it. fieldKeys is the section's key handler for its text
// fields, whose Escape leaves for its heading (useFieldShortcuts).
function AuditLog({
  filters,
  fieldKeys,
}: {
  filters: AuditFilters;
  fieldKeys: (event: KeyboardEvent) => void;
}) {
  const log = usePages<AuditEvent, Loaded>(async (before, signal) => {
    const [page, sinks, settings] = await Promise.all([
      loadAuditEvents(filters, pageSize, before, signal),
      before === undefined ? loadSinks(signal) : undefined,
      before === undefined ? loadAuditSettings(signal) : undefined,
    ]);
    const last = page.events.at(-1);
    return {
      rows: page.events,
      next: page.events.length === pageSize && last !== undefined ? String(last.seq) : undefined,
      sinks: sinks?.sinks ?? [],
      settings,
    } satisfies Page<AuditEvent> & Loaded;
  });
  const recent = useRecentSignIn();
  const { refresh: refreshLog } = log;
  const { refresh: refreshRecent } = recent;
  const refresh = useCallback(
    () => Promise.all([refreshLog(), refreshRecent()]),
    [refreshLog, refreshRecent],
  );
  return (
    <Loadable data={log.data} failure={log.failure} retry={log.refresh}>
      {({ settings, ...data }) => (
        <>
          <RecordNote sinks={data.sinks} settings={settings} />
          {settings !== undefined && (
            <Loadable data={recent.data} failure={recent.failure} retry={refreshRecent}>
              {(signedInRecently) => (
                <AuditRetention
                  settings={settings}
                  recent={signedInRecently}
                  refresh={refresh}
                  fieldKeys={fieldKeys}
                />
              )}
            </Loadable>
          )}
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

// RecordNote says what this page shows, only the recent events the database
// keeps, as its window in effect names them, and where to look for anything
// older: the copies delivered to each sink this server delivers to, or, with
// none, nowhere else, and while it stands, the warning of events no sink holds
// about to be removed, which the notice above every view may have been
// dismissed from. A copy holds only what its destination accepted, an OTLP
// partial success rejecting events for good, and only for as long as the
// destination keeps it, so it promises neither completeness nor retention and
// leaves the details to the guide.
function RecordNote({
  sinks,
  settings,
}: {
  sinks: AuditSink[];
  settings: AuditSettings | undefined;
}) {
  const places = sinks.filter((sink) => sink.configured).map((sink) => sinkPlaces[sink.kind]);
  const guide = (
    <ExternalLink url={operatorGuide} text="the operator guide">
      the operator guide
    </ExternalLink>
  );
  const days = settings?.retention_days.value;
  const warning = settings?.warning ?? null;
  const kept =
    days === undefined
      ? "as many as the database keeps"
      : days === 0
        ? "every event, kept forever"
        : `the events of the last ${plural(days, "day")}`;
  return (
    <div className={warning === null ? "notice" : "notice warning"}>
      {settings !== undefined && warning !== null && (
        <p>
          <WarningWords settings={settings} warning={warning} />
        </p>
      )}
      <p>
        This page shows only what the database keeps: {kept}.{" "}
        {places.length === 0 ? (
          <>
            No sink delivers the log anywhere else; the Audit log section of {guide} says how to set
            one up.
          </>
        ) : (
          <>
            For anything older, and for evidence, consult what was delivered to{" "}
            {allOf.format(places)}, which holds only what was accepted and is still kept there; the
            Audit log section of {guide} says what can leave gaps.
          </>
        )}
      </p>
    </div>
  );
}

// AuditSinks shows each kind of sink: how one configured, or whose cursor the
// database keeps, delivers the log, and how to set up one that is not.
function AuditSinks({ sinks }: { sinks: AuditSink[] }) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>Delivery</h3>
      <ul className="audit-sinks">
        {auditSinkKind.options.map((kind) => {
          const sink = sinks.find((each) => each.kind === kind);
          return (
            <li key={kind} className="audit-sink">
              <h4>{sinkNames[kind]}</h4>
              {sink === undefined ? <SinkSetup kind={kind} /> : <SinkState sink={sink} />}
            </li>
          );
        })}
      </ul>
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
          {aboutTheEvents(sink.error_status) && (
            <>
              {" "}
              If it refused a single event for that event's own content or size,{" "}
              <code>agention audit skip-event</code> moves the sink past it; then restart.
            </>
          )}
        </p>
      )}
      {!sink.configured && (
        <p className="hint">
          No longer configured, yet it keeps its place, which holds back retention. To let go of it,
          run <code>agention audit forget-sink {sink.kind}</code>, with the server running or not.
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
        <AuditEventTable
          events={events}
          labelledBy={`${id}-heading`}
          narrowing={{
            onCredential:
              credential === undefined
                ? (event) =>
                    narrow({
                      credential_kind: event.credential.kind,
                      credential_id: event.credential.id,
                    })
                : undefined,
            onAction:
              filters.action === undefined
                ? (event) => narrow({ action: event.action })
                : undefined,
          }}
        />
      )}
      {more}
    </section>
  );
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

const recentCount = 10;

// RecentActivity is an API key's own newest events, loaded only once shown,
// named by the heading labelledBy names, with a link to all of them in the
// audit log.
export function RecentActivity({ keyId, labelledBy }: { keyId: number; labelledBy: string }) {
  const filters: AuditFilters = { credential_kind: "api_key", credential_id: String(keyId) };
  const events = useResource((signal) => loadAuditEvents(filters, recentCount, undefined, signal));
  return (
    <Loadable data={events.data} failure={events.failure} retry={events.refresh}>
      {(data) => (
        <>
          {data.events.length === 0 ? (
            <p className="muted">No activity recorded.</p>
          ) : (
            <AuditEventTable events={data.events} labelledBy={labelledBy} showCredential={false} />
          )}
          <p>
            <Link to={auditLogHref(filters)}>All of its activity in the audit log</Link>
          </p>
        </>
      )}
    </Loadable>
  );
}
