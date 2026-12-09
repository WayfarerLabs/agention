import { type AuditEvent, type AuditSinkList, refusedSinkFix } from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Call, FakeApi, renderAt } from "../../test-support.tsx";
import { auditLogHref, filtersOf, sinkPlaces } from "./AuditLog.tsx";

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
});

const time = "2026-10-27T12:00:00.000Z";

function auditEvent(seq: number, overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    seq,
    time,
    action: "createGroup",
    outcome: "success",
    credential: { kind: "api_key", id: "7" },
    open: false,
    event: {
      metadata: { sequence: seq, event_code: "createGroup" },
      src_endpoint: { ip: "192.0.2.4" },
      http_request: { user_agent: "curl/8", url: { path: "/api/groups" } },
      unmapped: { credential: { kind: "api_key", id: "7", name: "deploy" } },
    },
    ...overrides,
  };
}

const noSinks: AuditSinkList = { sinks: [] };

// serve answers the sinks and, for each request for events, the events given
// for its query, recording each query asked.
function serve(events: (query: URLSearchParams) => AuditEvent[], sinks = noSinks) {
  const queries: URLSearchParams[] = [];
  api.on("GET", "/audit/sinks", { body: sinks });
  api.on("GET", "/audit/events", (call: Call) => {
    queries.push(call.url.searchParams);
    return { body: { events: events(call.url.searchParams) } };
  });
  return queries;
}

const section = () => screen.getByRole("region", { name: "Audit log" });
const eventsRegion = () => within(section()).getByRole("region", { name: "Events" });
const table = () => within(eventsRegion()).getByRole("table", { name: "Events" });
// The events' rows, newest first, each found by its header, the action's
// cell, which holds the row's disclosure button.
const eventRows = () =>
  within(table())
    .queryAllByRole("rowheader")
    .map((header) => header.closest("tr") as HTMLTableRowElement);
const eventRow = (index: number) => {
  const row = eventRows()[index];
  if (row === undefined) {
    throw new Error(`no event row ${index}`);
  }
  return row;
};
const toggle = (row: HTMLElement) => within(row).getByRole("button");
// The row an event's opens beneath it, which its button controls.
const detailOf = (row: HTMLElement) => {
  const id = toggle(row).getAttribute("aria-controls");
  const detail = id === null ? null : document.getElementById(id);
  if (detail === null) {
    throw new Error("the row is not open");
  }
  return detail;
};

async function open(path = "/settings/audit-log") {
  renderAt(path);
  await within(await screen.findByRole("region", { name: "Audit log" })).findByRole("region", {
    name: "Events",
  });
}

describe("the audit log in Settings", () => {
  it("says no sink delivers the log, or how each does", async () => {
    serve(() => []);
    await open();
    await within(section()).findByText(/no sink is configured/i);
    cleanup();

    serve(() => [], {
      sinks: [
        {
          kind: "file",
          configured: false,
          delivered_seq: 5,
          behind: 4,
          oldest_undelivered: time,
          delivered_at: time,
          failing_since: time,
          error_code: "ENOSPC",
        },
        { kind: "stdout", configured: true, delivered_seq: 9, behind: 0, delivered_at: time },
      ],
    });
    await open();
    const files = (await within(section()).findByRole("heading", { name: "Files" })).closest("li");
    expect(files?.textContent).toMatch(/4 events behind/);
    // No longer configured, its failure is the last it had, not one going on.
    expect(files?.querySelector(".tags .danger")).toBeNull();
    expect(files?.querySelector(".tags .warning")?.textContent).toMatch(/^Last failure.*ENOSPC$/);
    expect(files?.textContent).toMatch(/agention audit forget-sink file/);
    const stdout = within(section())
      .getByRole("heading", { name: "Standard output" })
      .closest("li");
    expect(stdout?.textContent).toMatch(/Up to date/);
  });

  it.each([
    [401, false],
    [413, true],
  ])(
    "shows a sink an HTTP %i paused, with what to correct, and skip-event to run first: %s",
    async (status, skip) => {
      serve(() => [], {
        sinks: [
          {
            kind: "otlp",
            configured: true,
            delivered_seq: 5,
            behind: 2,
            oldest_undelivered: time,
            failing_since: time,
            error_class: "refused",
            error_status: status,
          },
        ],
      });
      await open();
      const otlp = (
        await within(section()).findByRole("heading", { name: "OpenTelemetry (OTLP)" })
      ).closest("li");
      expect(otlp?.querySelector(".tags .danger")?.textContent).toContain(String(status));
      const hint = otlp?.querySelector(".hint");
      expect(hint?.textContent).toContain(refusedSinkFix(status));
      expect(hint?.querySelector("code")?.textContent).toBe(
        skip ? "agention audit skip-event" : undefined,
      );
    },
  );

  it("gives a refused sink no longer configured no advice to resume it", async () => {
    serve(() => [], {
      sinks: [
        {
          kind: "otlp",
          configured: false,
          delivered_seq: 5,
          behind: 2,
          failing_since: time,
          error_class: "refused",
          error_status: 401,
        },
      ],
    });
    await open();
    const otlp = (
      await within(section()).findByRole("heading", { name: "OpenTelemetry (OTLP)" })
    ).closest("li");
    expect(otlp?.querySelector(".tags .warning")?.textContent).toContain("401");
    const hints = [...(otlp?.querySelectorAll(".hint") ?? [])].map((hint) => hint.textContent);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain("forget-sink otlp");
  });

  it("shows a sink failing in a way that may pass as failing, with its status", async () => {
    serve(() => [], {
      sinks: [
        {
          kind: "otlp",
          configured: true,
          delivered_seq: 5,
          behind: 2,
          failing_since: time,
          error_class: "retryable",
          error_status: 503,
        },
      ],
    });
    await open();
    const otlp = (
      await within(section()).findByRole("heading", { name: "OpenTelemetry (OTLP)" })
    ).closest("li");
    expect(otlp?.querySelector(".tags .danger")?.textContent).toContain("503");
    expect(otlp?.querySelector(".hint")).toBeNull();
  });

  it("says first where to look for older events, naming only the sinks configured", async () => {
    serve(() => [], {
      sinks: [
        { kind: "file", configured: true, delivered_seq: 0, behind: 0 },
        { kind: "otlp", configured: false, delivered_seq: 0, behind: 0 },
      ],
    });
    await open();
    const note = section().querySelector(".notice");
    if (note === null) {
      throw new Error("no note");
    }
    expect(note.textContent).toContain(sinkPlaces.file);
    expect(note.textContent).not.toContain(sinkPlaces.otlp);
    // It comes before the sinks' delivery and the events, and points at the
    // operator guide.
    const delivery = within(section()).getByRole("region", { name: "Delivery" });
    expect(note.compareDocumentPosition(delivery) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(note as HTMLElement).getByRole("link")).toBeDefined();
  });

  it("names no place the log is delivered to with no sink configured, a forgotten one's cursor aside", async () => {
    for (const sinks of [
      noSinks,
      { sinks: [{ kind: "stdout" as const, configured: false, delivered_seq: 0, behind: 0 }] },
    ]) {
      serve(() => [], sinks);
      await open();
      const note = section().querySelector(".notice");
      for (const place of Object.values(sinkPlaces)) {
        expect(note?.textContent).not.toContain(place);
      }
      expect(within(note as HTMLElement).getByRole("link")).toBeDefined();
      cleanup();
    }
  });

  it("lays the events out as a table, a row to each, newest first, with their credential", async () => {
    serve(() => [
      auditEvent(2),
      auditEvent(1, {
        action: "signIn",
        outcome: "failure",
        open: true,
        credential: { kind: "none" },
        event: { count: 3, unmapped: { credential: { kind: "none" } } },
      }),
    ]);
    await open();
    await within(eventsRegion()).findByRole("table", { name: "Events" });
    expect(within(table()).getAllByRole("columnheader")).toHaveLength(4);
    expect(eventRows().map((row) => within(row).getByRole("rowheader").textContent)).toEqual([
      "createGroup",
      "signIn",
    ]);
    // Each row has a cell under each column, its time machine-readable.
    for (const row of eventRows()) {
      expect(row.cells).toHaveLength(4);
      expect(row.querySelector("time")?.getAttribute("datetime")).toBe(time);
    }
    expect(eventRow(0).cells[3]?.textContent).toContain("deploy");
    // A failure is flagged, with its count; a success is not.
    expect(eventRow(1).querySelector(".flag.danger")?.textContent).toContain("3");
    expect(eventRow(0).querySelector(".flag.danger")).toBeNull();
  });

  it("opens an event's row onto its details and the event, and closes it again", async () => {
    serve(() => [auditEvent(2), auditEvent(1)]);
    await open();
    await within(eventsRegion()).findByRole("table", { name: "Events" });
    const row = eventRow(0);
    expect(toggle(row).getAttribute("aria-expanded")).toBe("false");
    expect(toggle(row).hasAttribute("aria-controls")).toBe(false);
    expect(within(table()).getAllByRole("row")).toHaveLength(3);

    fireEvent.click(toggle(row));
    expect(toggle(row).getAttribute("aria-expanded")).toBe("true");
    const detail = detailOf(row);
    // The detail is the row right beneath the event's, across every column.
    expect(row.nextElementSibling).toBe(detail);
    expect(detail.querySelector("td")?.colSpan).toBe(4);
    expect(within(detail).getByText("192.0.2.4")).toBeDefined();
    expect(within(detail).getByText("curl/8")).toBeDefined();
    expect(detail.querySelector("pre")?.textContent).toMatch(/"name": "deploy"/);
    // It names the credential too, for where the table is too narrow for
    // the credential's column.
    expect(detail.querySelector("dd.audit-credential-fact")?.textContent).toContain("deploy");
    // Only the row opened opens.
    expect(toggle(eventRow(1)).getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle(row));
    expect(toggle(row).getAttribute("aria-expanded")).toBe("false");
    expect(within(table()).getAllByRole("row")).toHaveLength(3);
  });

  it("narrows to an event's credential and action, to failures, and back", async () => {
    const queries = serve(() => [auditEvent(2)]);
    await open();
    await within(eventsRegion()).findByRole("table", { name: "Events" });
    fireEvent.click(toggle(eventRow(0)));
    fireEvent.click(
      within(detailOf(eventRow(0))).getByRole("button", { name: "Only this credential" }),
    );
    await waitFor(() => expect(queries.at(-1)?.get("credential_id")).toBe("7"));
    expect(window.location.search).toBe("?credential_kind=api_key&credential_id=7");
    expect(queries.at(-1)?.get("credential_kind")).toBe("api_key");

    await within(eventsRegion()).findByRole("table", { name: "Events" });
    fireEvent.click(toggle(eventRow(0)));
    // Narrowed to its credential, the row offers no narrowing to it again.
    const detail = detailOf(eventRow(0));
    expect(within(detail).queryByRole("button", { name: "Only this credential" })).toBeNull();
    fireEvent.click(within(detail).getByRole("button", { name: "Only this action" }));
    await waitFor(() => expect(queries.at(-1)?.get("action")).toBe("createGroup"));

    fireEvent.click(within(eventsRegion()).getByRole("checkbox", { name: "Failures only" }));
    await waitFor(() => expect(queries.at(-1)?.get("outcome")).toBe("failure"));
    expect(queries.at(-1)?.get("credential_id")).toBe("7");

    fireEvent.click(within(eventsRegion()).getByRole("button", { name: /^Only API key 7/ }));
    await waitFor(() => expect(queries.at(-1)?.has("credential_kind")).toBe(false));
    expect([queries.at(-1)?.get("action"), queries.at(-1)?.get("outcome")]).toEqual([
      "createGroup",
      "failure",
    ]);
  });

  it("reads its filters from the address under the API's names, and none from a malformed one", async () => {
    const queries = serve(() => []);
    await open("/settings/audit-log?credential_kind=cli&action=forgetSink&outcome=failure");
    await waitFor(() => expect(queries).toHaveLength(1));
    expect(Object.fromEntries(queries[0] ?? [])).toEqual({
      credential_kind: "cli",
      action: "forgetSink",
      outcome: "failure",
      limit: "50",
    });
    // The API's own schema refuses each of these, so the address narrows
    // nothing, its well-formed filters included.
    for (const search of [
      "credential_kind=api_key&action=signIn",
      "credential_kind=cli&credential_id=1",
      "credential_id=1",
      "credential_kind=x",
      "action=a-b&outcome=failure",
      "outcome=sometimes",
    ]) {
      expect([search, filtersOf(new URLSearchParams(search))]).toEqual([search, {}]);
    }
    // What the address holds beside the filters is not one.
    expect(filtersOf(new URLSearchParams("action=signIn&before=4&limit=2"))).toEqual({
      action: "signIn",
    });
    expect(auditLogHref({ credential_kind: "api_key", credential_id: "7" })).toBe(
      "/settings/audit-log?credential_kind=api_key&credential_id=7",
    );
  });

  it("shows older events a page at a time, before the last shown", async () => {
    const queries = serve((query) => {
      const before = Number(query.get("before") ?? 76);
      const from = before - 1;
      const to = Math.max(1, before - 50);
      const events: AuditEvent[] = [];
      for (let seq = from; seq >= to; seq--) {
        events.push(auditEvent(seq));
      }
      return events;
    });
    await open();
    await within(eventsRegion()).findByRole("table", { name: "Events" });
    expect(eventRows()).toHaveLength(50);
    fireEvent.click(within(eventsRegion()).getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(eventRows()).toHaveLength(75));
    expect(queries.map((query) => query.get("before"))).toContain("26");
    expect(within(eventsRegion()).queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
