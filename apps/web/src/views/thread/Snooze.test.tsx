import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { failure, message, participants } from "../../test-support.tsx";
import { path, range, shownMessages, type State, ThreadPageTest } from "./thread-test-support.tsx";

// The thread page's Snooze: what it states as seen, and its refusal as stale
// for messages the operator has not seen, which the page then shows.

let page: ThreadPageTest;

beforeEach(() => {
  page = new ThreadPageTest();
});

afterEach(() => {
  cleanup();
  expect(page.api.unhandled).toEqual([]);
});

// serveSnooze answers the page's snoozes as the server does: one that has not
// seen the latest message is stale, with the messages it missed.
function serveSnooze(state: State): void {
  page.api.on("POST", `${path}/snooze`, (call) => {
    const { seen_through: seen } = call.body as { seen_through: number };
    if (seen < state.thread.last_seq) {
      return failure("stale", "other messages landed after the latest one you saw", {
        missed: state.messages.filter((each) => each.seq > seen),
      });
    }
    return { body: { participants: participants(state.thread.last_seq, seen) } };
  });
}

const snoozes = () =>
  page.api
    .callsTo("POST", `${path}/snooze`)
    .map((call) => (call.body as { seen_through: number }).seen_through);

// arrive lands a message from the agent, which the page loads on its next
// refresh, as regaining focus asks.
function arrive(state: State, seq: number, refresh: boolean): void {
  state.thread = { ...state.thread, last_seq: seq, unread: state.thread.unread + 1 };
  state.messages = [...state.messages, message(seq, { text: `Message ${seq}` })];
  if (refresh) {
    fireEvent.focus(window);
  }
}

const sheet = () => screen.getByRole("dialog", { name: "Snooze until" });
const openSheet = () => {
  fireEvent.click(screen.getByRole("button", { name: /^Snooze, then / }));
  return sheet();
};

describe("Snooze", () => {
  it("is refused for a message that arrived unseen, which the page then shows, saying why", async () => {
    const state = await page.openWith(
      range(1, 3).map((seq) => message(seq, { text: `Message ${seq}` })),
    );
    serveSnooze(state);
    arrive(state, 4, false);
    fireEvent.click(within(openSheet()).getByRole("button", { name: /^Tomorrow morning/ }));
    await waitFor(() => expect(snoozes()).toEqual([3]));
    await waitFor(() => expect(shownMessages()).toEqual([1, 2, 3, 4]));
    await waitFor(() =>
      expect(
        screen
          .queryAllByRole("alert")
          .some((alert) => alert.textContent?.startsWith("Snoozing this thread failed")),
      ).toBe(true),
    );
  });

  it("states the newest message shown as its sheet opened, not one loaded beneath it", async () => {
    const state = await page.openWith(
      range(1, 3).map((seq) => message(seq, { text: `Message ${seq}` })),
    );
    serveSnooze(state);
    const opened = openSheet();
    arrive(state, 4, true);
    await waitFor(() => expect(shownMessages()).toEqual([1, 2, 3, 4]));
    fireEvent.click(within(opened).getByRole("button", { name: /^Tomorrow morning/ }));
    await waitFor(() => expect(snoozes()).toEqual([3]));
  });

  it("ended from the head hands its focus to the thread's heading", async () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const state = await page.openWith(
      range(1, 2).map((seq) => message(seq, { text: `Message ${seq}` })),
      { snoozed_until: until },
    );
    page.api.on("POST", `${path}/unsnooze`, () => {
      const { snoozed_until: _, ...rest } = state.thread;
      state.thread = rest;
      return { body: { participants: participants(2, 2) } };
    });
    const unsnooze = screen.getByRole("button", { name: "Unsnooze" });
    unsnooze.focus();
    fireEvent.click(unsnooze);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Unsnooze" })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });
});
