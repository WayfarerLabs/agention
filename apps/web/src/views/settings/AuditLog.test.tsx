import {
  type AuditEvent,
  type AuditSettings,
  type AuditSinkList,
  auditSinkKind,
  auditSinkSetup,
  refusedSinkFix,
} from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type Call,
  type Reply,
  failure,
  FakeApi,
  installPasskeys,
  noAuditWarning,
  renderAt,
  signedIn,
  signInAgainFor,
} from "../../test-support.tsx";
import { auditLogHref, filtersOf, sinkNames, sinkPlaces } from "./AuditLog.tsx";

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
  api.on("GET", "/passkeys", { body: { passkeys: [], recent: true } });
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
  it("says how to set up each kind of sink not set up, or how each delivers", async () => {
    serve(() => []);
    await open();
    const delivery = within(section()).getByRole("region", { name: "Delivery" });
    for (const kind of auditSinkKind.options) {
      const item = within(delivery).getByRole("heading", { name: sinkNames[kind] }).closest("li");
      const command = item?.querySelector("details pre.command");
      expect([kind, command?.textContent]).toEqual([kind, auditSinkSetup[kind]]);
    }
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
    "shows a sink an HTTP %i paused, with what to correct, and skip-event: %s",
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

describe("the audit log's retention in Settings", () => {
  const retention = () => within(section()).getByRole("region", { name: "Retention" });
  const field = (name: RegExp) => within(retention()).queryByRole("textbox", { name });
  const days = /days the database keeps/i;
  const files = /renamed audit files kept/i;

  async function openWith(settings: AuditSettings, sinks = noSinks, recent = true) {
    serve(() => [], sinks);
    api.on("GET", "/audit/settings", { body: settings });
    api.on("GET", "/passkeys", { body: { passkeys: [], recent } });
    await open();
    await within(section()).findByRole("region", { name: "Retention" });
  }

  // describedBy reads the text of what an element's aria-describedby names.
  const describedBy = (element: HTMLElement) =>
    (element.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");

  // The files' keep, which Settings shows and never changes.
  const keep = () => retention().querySelector(".audit-keep") as HTMLElement;

  it("shows the window an option sets as set there, with no field to change it", async () => {
    await openWith({ ...noAuditWarning, retention_days: { value: 30, source: "option" } });
    expect(field(days)).toBeNull();
    expect(within(retention()).queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("offers the default only for a window saved here", async () => {
    await openWith({ ...noAuditWarning, retention_days: { value: 400, source: "settings" } });
    expect((field(days) as HTMLInputElement).value).toBe("400");
    expect(within(retention()).getAllByRole("button", { name: "Use the default" })).toHaveLength(1);
    cleanup();
    await openWith(noAuditWarning);
    expect(within(retention()).queryByRole("button", { name: "Use the default" })).toBeNull();
  });

  it("moves focus to Save once a default restored with no question takes its own button away", async () => {
    await openWith({ ...noAuditWarning, retention_days: { value: 10, source: "settings" } });
    api.on("POST", "/audit/settings", { body: noAuditWarning });
    api.on("GET", "/audit/settings", { body: noAuditWarning });
    const restore = within(retention()).getByRole("button", { name: "Use the default" });
    restore.focus();
    fireEvent.click(restore);
    await waitFor(() =>
      expect(within(retention()).queryByRole("button", { name: "Use the default" })).toBeNull(),
    );
    expect(document.activeElement).toBe(within(retention()).getByRole("button", { name: "Save" }));
  });

  it("shows the files' keep with no field, whether the option or the default sets it", async () => {
    for (const keepDays of [
      { value: 0, source: "default" as const },
      { value: 7, source: "option" as const },
    ]) {
      await openWith({ ...noAuditWarning, keep_days: keepDays });
      expect(field(files)).toBeNull();
      expect(keep().querySelector("input")).toBeNull();
      cleanup();
    }
  });

  it("saves the window, and shows the server's refusal at its field", async () => {
    await openWith(noAuditWarning);
    api.on(
      "POST",
      "/audit/settings",
      failure("invalid_input", "is set by agention serve's --audit-retention-days", {
        field: "retention_days",
      }),
    );
    fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
    fireEvent.click(within(retention()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(field(days)?.getAttribute("aria-invalid")).toBe("true"));
    expect(api.callsTo("POST", "/audit/settings").map((call) => call.body)).toEqual([
      { retention_days: 10 },
    ]);
    expect(describedBy(field(days) as HTMLElement)).toMatch(/--audit-retention-days/);
  });

  describe("a shortening no sink holds", () => {
    const shortened: AuditSettings = {
      ...noAuditWarning,
      retention_days: { value: 10, source: "settings" },
    };
    const count = 12;

    // The server refuses a shortening until it is confirmed, counting what it
    // would remove, and saves it once confirmed.
    function serveSave() {
      api.on("POST", "/audit/settings", (call: Call) =>
        (call.body as { confirm_removal?: boolean }).confirm_removal === true
          ? { body: shortened }
          : failure("invalid_input", "would remove events", {
              field: "confirm_removal",
              would_remove: count,
            }),
      );
    }

    const question = () => within(retention()).queryByRole("group");
    const button = (name: string) => within(retention()).getByRole("button", { name });
    const sent = () => api.callsTo("POST", "/audit/settings").map((call) => call.body);

    async function ask(save = "Save") {
      fireEvent.click(button(save));
      await waitFor(() => expect(question()).not.toBeNull());
    }

    it("asks first, naming what the server counted, and saves once confirmed, focus moving into the question and back", async () => {
      await openWith(noAuditWarning);
      serveSave();
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      expect(question()?.textContent).toContain(String(count));
      expect(document.activeElement).toBe(button("Shorten retention"));
      expect(field(days)?.getAttribute("aria-invalid")).not.toBe("true");
      fireEvent.click(button("Shorten retention"));
      await waitFor(() => expect(question()).toBeNull());
      expect(sent()).toEqual([
        { retention_days: 10 },
        { retention_days: 10, confirm_removal: true },
      ]);
      expect(document.activeElement).toBe(button("Save"));
      expect(within(retention()).getByRole("status").textContent).not.toBe("");
    });

    it.each([
      ["Cancel", () => fireEvent.click(button("Cancel"))],
      ["Escape", () => fireEvent.keyDown(document.activeElement as Element, { key: "Escape" })],
    ])("sends nothing more on %s, focus returning to Save", async (_, cancel) => {
      await openWith(noAuditWarning);
      serveSave();
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      cancel();
      await waitFor(() => expect(question()).toBeNull());
      expect(document.activeElement).toBe(button("Save"));
      expect(sent()).toEqual([{ retention_days: 10 }]);
      expect(within(retention()).queryByRole("status")).toBeNull();
    });

    it("asks before restoring a shorter default, focus going to Save, which stays once its own button goes", async () => {
      await openWith({ ...noAuditWarning, retention_days: { value: 400, source: "settings" } });
      serveSave();
      await ask("Use the default");
      // Once saved, the settings read show the default in effect, which takes
      // Use the default away; the read is held until the question has gone.
      let release = () => {};
      const reading = new Promise<void>((resolve) => (release = resolve));
      api.on("GET", "/audit/settings", async () => {
        await reading;
        return { body: noAuditWarning };
      });
      fireEvent.click(button("Shorten retention"));
      await waitFor(() => expect(question()).toBeNull());
      expect(sent()).toEqual([
        { retention_days: null },
        { retention_days: null, confirm_removal: true },
      ]);
      expect(document.activeElement).toBe(button("Save"));
      release();
      await waitFor(() =>
        expect(within(retention()).queryByRole("button", { name: "Use the default" })).toBeNull(),
      );
      expect(document.activeElement).toBe(button("Save"));
    });

    it("returns focus to Use the default when restoring it is cancelled", async () => {
      await openWith({ ...noAuditWarning, retention_days: { value: 400, source: "settings" } });
      serveSave();
      await ask("Use the default");
      fireEvent.click(button("Cancel"));
      await waitFor(() => expect(question()).toBeNull());
      expect(document.activeElement).toBe(button("Use the default"));
      expect(sent()).toEqual([{ retention_days: null }]);
    });

    it("holds Cancel, Escape, typing, and Enter while the confirmed save is in flight", async () => {
      await openWith(noAuditWarning);
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      api.on("POST", "/audit/settings", async (call: Call) => {
        if ((call.body as { confirm_removal?: boolean }).confirm_removal !== true) {
          return failure("invalid_input", "would remove events", {
            field: "confirm_removal",
            would_remove: count,
          });
        }
        await held;
        return { body: shortened };
      });
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      fireEvent.submit(field(days) as HTMLElement);
      fireEvent.click(button("Shorten retention"));
      await waitFor(() => expect(sent()).toHaveLength(2));
      fireEvent.click(button("Cancel"));
      fireEvent.keyDown(button("Cancel"), { key: "Escape" });
      expect((field(days) as HTMLInputElement).readOnly).toBe(true);
      fireEvent.submit(field(days) as HTMLElement);
      expect(question()).not.toBeNull();
      release();
      await waitFor(() => expect(question()).toBeNull());
      expect(sent()).toEqual([
        { retention_days: 10 },
        { retention_days: 10, confirm_removal: true },
      ]);
      expect(document.activeElement).toBe(button("Save"));
    });

    // serveConfirmed refuses a shortening until it is confirmed, as serveSave
    // does, and answers the confirmed save with reply.
    function serveConfirmed(reply: () => Reply | Promise<Reply>) {
      api.on("POST", "/audit/settings", (call: Call) =>
        (call.body as { confirm_removal?: boolean }).confirm_removal === true
          ? reply()
          : failure("invalid_input", "would remove events", {
              field: "confirm_removal",
              would_remove: count,
            }),
      );
    }

    it("closes the question as soon as the confirmed save lands, before the settings are read again", async () => {
      await openWith(noAuditWarning);
      serveSave();
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      let release = () => {};
      const reading = new Promise<void>((resolve) => (release = resolve));
      api.on("GET", "/audit/settings", async () => {
        await reading;
        return { body: shortened };
      });
      const reads = api.callsTo("GET", "/audit/settings").length;
      fireEvent.click(button("Shorten retention"));
      // Still reading the settings again, the question is gone.
      await waitFor(() => expect(question()).toBeNull());
      expect(api.callsTo("GET", "/audit/settings").length).toBeGreaterThan(reads);
      expect(document.activeElement).toBe(button("Save"));
      release();
      await waitFor(() => expect(within(retention()).queryByRole("status")).not.toBeNull());
    });

    it("keeps the question open over a confirmed save that fails, saying why", async () => {
      await openWith(noAuditWarning);
      serveConfirmed(() => failure("internal", "the server is busy"));
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      fireEvent.click(button("Shorten retention"));
      await waitFor(() => expect(within(retention()).queryByRole("alert")).not.toBeNull());
      expect(question()).not.toBeNull();
      expect(sent()).toEqual([
        { retention_days: 10 },
        { retention_days: 10, confirm_removal: true },
      ]);
    });

    it("closes the question once a confirmed save finds the sign-in too old, focus going to the offer to sign in again", async () => {
      installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
      await openWith(noAuditWarning);
      serveConfirmed(() => failure("not_allowed", "this needs a recent sign-in"));
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      api.on("GET", "/passkeys", { body: { passkeys: [], recent: false } });
      fireEvent.click(button("Shorten retention"));
      await waitFor(() => expect(question()).toBeNull());
      expect(button("Save")).toHaveProperty("disabled", true);
      expect(document.activeElement).toBe(signInAgainFor(button("Save")));
    });

    it("closes the question once the sign-in is no longer recent, and focuses Save once signed in again", async () => {
      installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
      await openWith(noAuditWarning);
      serveSave();
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      api.on("GET", "/passkeys", { body: { passkeys: [], recent: false } });
      fireEvent.focus(window);
      await waitFor(() => expect(question()).toBeNull());
      expect(button("Save")).toHaveProperty("disabled", true);
      const offer = signInAgainFor(button("Save"));
      expect(document.activeElement).toBe(offer);
      api
        .on("POST", "/auth/signin/begin", { body: { options: { challenge: "xyz" } } })
        .on("POST", "/auth/signin/finish", { body: signedIn })
        .on("GET", "/passkeys", { body: { passkeys: [], recent: true } });
      fireEvent.click(offer as HTMLElement);
      await waitFor(() => expect(button("Save")).toHaveProperty("disabled", false));
      expect(document.activeElement).toBe(button("Save"));
      expect(sent()).toEqual([{ retention_days: 10 }]);
    });

    it("waits for a confirmed save in flight before closing the question for a sign-in no longer recent", async () => {
      installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
      await openWith(noAuditWarning);
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      serveConfirmed(async () => {
        await held;
        return { body: shortened };
      });
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      fireEvent.click(button("Shorten retention"));
      await waitFor(() => expect(sent()).toHaveLength(2));
      api.on("GET", "/passkeys", { body: { passkeys: [], recent: false } });
      const reads = api.callsTo("GET", "/passkeys").length;
      fireEvent.focus(window);
      // The offer to sign in again shows once the read finds the sign-in old.
      await waitFor(() => expect(retention().querySelector(".recent-sign-in")).not.toBeNull());
      expect(api.callsTo("GET", "/passkeys").length).toBeGreaterThan(reads);
      expect(question()).not.toBeNull();
      release();
      await waitFor(() => expect(question()).toBeNull());
      expect(within(retention()).getByRole("status").textContent).not.toBe("");
    });

    it("leaves focus where the operator put it while the confirmed save was in flight", async () => {
      await openWith(noAuditWarning);
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      serveConfirmed(async () => {
        await held;
        return { body: shortened };
      });
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      fireEvent.click(button("Shorten retention"));
      await waitFor(() => expect(sent()).toHaveLength(2));
      (field(days) as HTMLElement).focus();
      release();
      await waitFor(() => expect(question()).toBeNull());
      expect(document.activeElement).toBe(field(days));
    });

    it("clears what it said of the field once Use the default sends", async () => {
      await openWith({ ...noAuditWarning, retention_days: { value: 400, source: "settings" } });
      serveSave();
      fireEvent.change(field(days) as HTMLElement, { target: { value: "abc" } });
      fireEvent.click(button("Save"));
      await waitFor(() => expect(field(days)?.getAttribute("aria-invalid")).toBe("true"));
      await ask("Use the default");
      expect(field(days)?.getAttribute("aria-invalid")).not.toBe("true");
    });

    it("drops the question once the operator types another window", async () => {
      await openWith(noAuditWarning);
      serveSave();
      fireEvent.change(field(days) as HTMLElement, { target: { value: "10" } });
      await ask();
      fireEvent.change(field(days) as HTMLElement, { target: { value: "20" } });
      expect(question()).toBeNull();
      expect(sent()).toEqual([{ retention_days: 10 }]);
    });
  });

  it("leaves the field for the section's heading with Escape, keeping what was typed and saving nothing", async () => {
    await openWith(noAuditWarning);
    const input = field(days) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "10" } });
    input.focus();
    expect(fireEvent.keyDown(input, { key: "Escape" })).toBe(false);
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 2, name: "Audit log" }),
    );
    expect(input.value).toBe("10");
    expect(api.callsTo("POST", "/audit/settings")).toEqual([]);
  });

  it.each(["", "abc", "1.5", "36501"])(
    "sends nothing for %j, and says why at the field",
    async (typed) => {
      await openWith({ ...noAuditWarning, retention_days: { value: 400, source: "settings" } });
      fireEvent.change(field(days) as HTMLElement, { target: { value: typed } });
      fireEvent.click(within(retention()).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(field(days)?.getAttribute("aria-invalid")).toBe("true"));
      expect(api.callsTo("POST", "/audit/settings")).toEqual([]);
    },
  );

  it("follows the window as it changes, until the operator types in its field", async () => {
    let settings: AuditSettings = noAuditWarning;
    serve(() => []);
    api.on("GET", "/audit/settings", () => ({ body: settings }));
    await open();
    await within(section()).findByRole("region", { name: "Retention" });
    expect((field(days) as HTMLInputElement).value).toBe("30");
    settings = { ...noAuditWarning, retention_days: { value: 400, source: "settings" } };
    fireEvent.focus(window);
    await waitFor(() => expect((field(days) as HTMLInputElement).value).toBe("400"));
    fireEvent.change(field(days) as HTMLElement, { target: { value: "500" } });
    settings = { ...noAuditWarning, retention_days: { value: 600, source: "settings" } };
    fireEvent.focus(window);
    await waitFor(() =>
      expect(within(retention()).getByRole("button", { name: "Use the default" })).toBeDefined(),
    );
    await waitFor(() => expect(api.callsTo("GET", "/audit/settings").length).toBeGreaterThan(2));
    expect((field(days) as HTMLInputElement).value).toBe("500");
  });

  it("shows what a save took until newer settings land, clearing what it said of the field", async () => {
    const saved: AuditSettings = {
      ...noAuditWarning,
      retention_days: { value: 400, source: "settings" },
    };
    let answer: Reply = { body: saved };
    serve(() => []);
    api.on("GET", "/audit/settings", () => answer);
    api.on("POST", "/audit/settings", { body: noAuditWarning });
    await open();
    await within(section()).findByRole("region", { name: "Retention" });
    fireEvent.change(field(days) as HTMLElement, { target: { value: "abc" } });
    fireEvent.click(within(retention()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(field(days)?.getAttribute("aria-invalid")).toBe("true"));
    // The settings read after the save fails, so the field keeps what the save took.
    answer = failure("internal", "the server is busy");
    fireEvent.click(within(retention()).getByRole("button", { name: "Use the default" }));
    await waitFor(() => expect(api.callsTo("GET", "/audit/settings").length).toBeGreaterThan(1));
    expect((field(days) as HTMLInputElement).value).toBe("30");
    expect(field(days)?.getAttribute("aria-invalid")).not.toBe("true");
    // Once newer settings land, the field follows them again.
    answer = { body: { ...noAuditWarning, retention_days: { value: 500, source: "settings" } } };
    fireEvent.focus(window);
    await waitFor(() => expect((field(days) as HTMLInputElement).value).toBe("500"));
  });

  it("says why Retention cannot show when the sign-in check fails, and tries again", async () => {
    serve(() => []);
    api.on("GET", "/audit/settings", { body: noAuditWarning });
    let answer: Reply = failure("internal", "the server is busy");
    api.on("GET", "/passkeys", () => answer);
    await open();
    const again = await within(section()).findByRole("button", { name: "Try again" });
    expect(within(section()).queryByRole("region", { name: "Retention" })).toBeNull();
    answer = { body: { passkeys: [], recent: true } };
    fireEvent.click(again);
    await within(section()).findByRole("region", { name: "Retention" });
  });

  it("holds Save back without a recent sign-in, offering to sign in again", async () => {
    installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
    await openWith(noAuditWarning, noSinks, false);
    const save = within(retention()).getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    expect(signInAgainFor(save)).toBeDefined();
  });

  it("names the database's window in the record's note, and the warning while it stands", async () => {
    await openWith({
      ...noAuditWarning,
      retention_days: { value: 3, source: "option" },
      warning: { deletes_at: "2099-01-01T00:00:00.000Z" },
    });
    const note = section().querySelector(".notice") as HTMLElement;
    expect(note.classList.contains("warning")).toBe(true);
    expect(note.querySelector("time")?.getAttribute("datetime")).toBe("2099-01-01T00:00:00.000Z");
    cleanup();
    await openWith(noAuditWarning);
    expect((section().querySelector(".notice") as HTMLElement).classList.contains("warning")).toBe(
      false,
    );
  });
});
