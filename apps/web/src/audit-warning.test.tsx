import type { AuditSettings } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissedKey } from "./audit-warning.tsx";
import { FakeApi, noAuditWarning, renderAt } from "./test-support.tsx";

// The warning above every signed-in view of events no sink holds about to be
// removed, and its dismissal, kept in this browser under the window it was
// dismissed under.

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
  expect(api.unhandled).toEqual([]);
});

const warned = (days: number, deletesAt = "2099-01-01T00:00:00.000Z"): AuditSettings => ({
  ...noAuditWarning,
  retention_days: { value: days, source: "option" },
  oldest_event_at: "2026-01-01T00:00:00.000Z",
  warning: { deletes_at: deletesAt },
});

// The warning stands at the top of the page's content, before the view.
const warning = () => document.querySelector("main > .notices > .audit-warning");

// settled lets the answers the page asked for arrive and render.
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

async function shown(): Promise<HTMLElement> {
  await waitFor(() => expect(warning()).not.toBeNull());
  return warning() as HTMLElement;
}

describe("the audit warning", () => {
  it("stands above the view, in its flow, with a link to set up a sink", async () => {
    api.on("GET", "/audit/settings", { body: warned(3) });
    renderAt("/");
    const notice = await shown();
    expect(notice.parentElement?.nextElementSibling).not.toBeNull();
    // A landmark of its own, named by what it says, and no live region.
    expect(screen.getAllByRole("complementary")).toContain(notice);
    const label = document.getElementById(notice.getAttribute("aria-labelledby") ?? "");
    expect(label !== null && notice.contains(label)).toBe(true);
    expect(notice.closest("[aria-live], [role=status], [role=alert]")).toBeNull();
    expect(notice.querySelector("[aria-live], [role=status], [role=alert]")).toBeNull();
    expect(within(notice).getByRole("link", { name: "Set up a sink" }).getAttribute("href")).toBe(
      "/settings/audit-log",
    );
    expect(document.activeElement).not.toBe(within(notice).getByRole("button"));
  });

  it("says the server is removing events once their due time has passed", async () => {
    api.on("GET", "/audit/settings", { body: warned(3, "2000-01-01T00:00:00.000Z") });
    renderAt("/");
    expect((await shown()).querySelector("time")).toBeNull();
  });

  it("stands for nothing while no warning does", async () => {
    renderAt("/");
    await screen.findByRole("navigation", { name: "Views" });
    await waitFor(() => expect(api.callsTo("GET", "/audit/settings")).not.toHaveLength(0));
    await settled();
    expect(warning()).toBeNull();
    expect(screen.getByRole("navigation", { name: "Views" })).toBeDefined();
  });

  it("is dismissed in this browser under its window, and shows again under another", async () => {
    let settings = warned(3);
    api.on("GET", "/audit/settings", () => ({ body: settings }));
    renderAt("/");
    fireEvent.click(within(await shown()).getByRole("button", { name: "Dismiss" }));
    expect(warning()).toBeNull();
    expect(window.localStorage.getItem(dismissedKey)).toBe("3");
    cleanup();

    renderAt("/");
    await waitFor(() => expect(api.callsTo("GET", "/audit/settings")).toHaveLength(2));
    await settled();
    expect(warning()).toBeNull();
    cleanup();

    settings = warned(2);
    renderAt("/");
    await shown();
  });

  it("gives focus back on Dismiss, to where it came from, else to the page's content", async () => {
    api.on("GET", "/audit/settings", { body: warned(3) });
    renderAt("/");
    const notice = await shown();
    const before = screen.getByRole("link", { name: /^Threads/ });
    before.focus();
    const dismiss = within(notice).getByRole("button", { name: "Dismiss" });
    fireEvent.focus(dismiss, { relatedTarget: before });
    dismiss.focus();
    fireEvent.click(dismiss);
    expect(document.activeElement).toBe(before);
    cleanup();
    window.localStorage.clear();

    renderAt("/");
    const again = await shown();
    const button = within(again).getByRole("button", { name: "Dismiss" });
    button.focus();
    fireEvent.click(button);
    expect(document.activeElement).toBe(document.getElementById("main"));
  });

  it("shows where this browser's storage is refused, and dismisses for the page", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    api.on("GET", "/audit/settings", { body: warned(3) });
    renderAt("/");
    fireEvent.click(within(await shown()).getByRole("button", { name: "Dismiss" }));
    expect(warning()).toBeNull();
    cleanup();
    renderAt("/");
    await shown();
  });
});
