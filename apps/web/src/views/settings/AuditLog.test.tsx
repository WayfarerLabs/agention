import { type AuditEvent, type AuditSinkList, refusedSinkFix } from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Call, FakeApi, renderAt } from "../../test-support.tsx";
import { auditLogHref, filtersOf } from "./AuditLog.tsx";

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
const eventArticle = (seq: number) =>
  within(section()).getByRole("article", { name: new RegExp(`event ${seq}$`) });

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

  it("shows a sink its destination refused as paused, with its status and what to correct", async () => {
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
          error_status: 401,
        },
      ],
    });
    await open();
    const otlp = (
      await within(section()).findByRole("heading", { name: "OpenTelemetry (OTLP)" })
    ).closest("li");
    expect(otlp?.querySelector(".tags .danger")?.textContent).toContain("401");
    expect(otlp?.querySelector(".hint")?.textContent).toContain(refusedSinkFix(401));
  });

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

  it("lists events newest first with their credential, and opens one onto its details", async () => {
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
    await within(eventsRegion()).findByRole("article", { name: "createGroup, event 2" });
    expect(eventArticle(2).textContent).toMatch(/API key deploy/);
    expect(eventArticle(1).querySelector(".tags .danger")?.textContent).toBe(
      "Failed 3 times, still counting",
    );
    expect(eventArticle(1).textContent).toMatch(/No credential/);
    fireEvent.click(within(eventArticle(2)).getByText("Details"));
    await within(eventArticle(2)).findByText("192.0.2.4");
    expect(within(eventArticle(2)).getByText("curl/8")).toBeDefined();
    expect(eventArticle(2).querySelector("pre")?.textContent).toMatch(/"name": "deploy"/);
  });

  it("narrows to an event's credential and action, to failures, and back", async () => {
    const queries = serve(() => [auditEvent(2)]);
    await open();
    await within(eventsRegion()).findByRole("article", { name: "createGroup, event 2" });
    fireEvent.click(within(eventArticle(2)).getByText("Details"));
    fireEvent.click(
      await within(eventArticle(2)).findByRole("button", { name: "Only this credential" }),
    );
    await waitFor(() => expect(queries.at(-1)?.get("credential_id")).toBe("7"));
    expect(window.location.search).toBe("?credential_kind=api_key&credential_id=7");
    expect(queries.at(-1)?.get("credential_kind")).toBe("api_key");

    await within(eventsRegion()).findByRole("article", { name: "createGroup, event 2" });
    fireEvent.click(within(eventArticle(2)).getByText("Details"));
    fireEvent.click(
      await within(eventArticle(2)).findByRole("button", { name: "Only this action" }),
    );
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
    await within(eventsRegion()).findByRole("article", { name: "createGroup, event 75" });
    fireEvent.click(within(eventsRegion()).getByRole("button", { name: "Show more" }));
    await within(eventsRegion()).findByRole("article", { name: "createGroup, event 1" });
    expect(queries.map((query) => query.get("before"))).toContain("26");
    expect(within(eventsRegion()).queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
