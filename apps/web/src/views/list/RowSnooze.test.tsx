import type { ThreadSummary } from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeApi, noCounts, participants, renderAt, threadSummary } from "../../test-support.tsx";
import { listReply } from "../../test-thread-list.ts";

// A row's Unsnooze, under a list that keeps the row once its snooze ends, as
// the drafts filter does: focus Unsnooze held goes to the row's link.

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
});

describe("a row's Unsnooze", () => {
  it("hands its focus to the row's link where the row stays", async () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    let thread: ThreadSummary = threadSummary({ id: 1, title: "Drafted", snoozed_until: until });
    api.on("GET", "/threads", (call) => listReply([thread])(call));
    api.on("GET", "/threads/counts", { body: noCounts });
    api.on("POST", "/t/1/unsnooze", () => {
      const { snoozed_until: _, ...rest } = thread;
      thread = rest;
      return { body: { participants: participants(1, 1) } };
    });
    renderAt("/?draft=only");
    const unsnooze = await screen.findByRole("button", { name: "Unsnooze" });
    unsnooze.focus();
    fireEvent.click(unsnooze);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Unsnooze" })).toBeNull());
    const row = screen.getByRole("heading", { name: /Drafted/ }).closest("li");
    await waitFor(() => expect(document.activeElement).toBe(row?.querySelector("a.thread-link")));
  });
});
