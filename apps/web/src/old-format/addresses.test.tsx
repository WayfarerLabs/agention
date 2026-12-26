import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listenForOpenThread } from "../push/open-thread.ts";
import { safeReturnPath } from "../router.tsx";
import { matchRoute } from "../routes.ts";
import {
  FakeApi,
  failure,
  message,
  renderAt,
  threadAnswer,
  threadSummary,
  titled,
} from "../test-support.tsx";

// Old addresses, /s/<agent>/<session>/threads/<n>, and the old message an
// older service worker posts, which agention#218 removes with this directory.

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
});

describe("an old address", () => {
  it.each([
    [
      "/s/builder/main/threads/12",
      { name: "thread", sessionThread: { agent: "builder", session: "main", thread: 12 } },
    ],
    ["/s/Builder/main/threads/12", { name: "not-found" }],
    ["/s/builder/main/threads/0", { name: "not-found" }],
    ["/s/builder/main/threads/12/", { name: "not-found" }],
    ["/s/builder/main/threads/99999999999999999", { name: "not-found" }],
  ])("reads %s", (path, route) => {
    expect(matchRoute(path)).toEqual(route);
  });

  it("is a path to return to after sign-in", () => {
    expect(safeReturnPath("/s/builder/main/threads/3?x=1")).toBe("/s/builder/main/threads/3?x=1");
  });

  it("replaces an old address with the thread's own, keeping the list it returns to", async () => {
    const thread = threadSummary({ id: 43, unread: 0, last_seq: 1 });
    api
      .on("GET", "/s/builder/main/threads/3/id", { body: { id: 43 } })
      .on("GET", "/t/43", { body: threadAnswer(thread, [message(1)]) });
    const before = window.history.length;
    renderAt("/s/builder/main/threads/3", { from: "/?unread=true" });
    await screen.findByRole("heading", { level: 1, name: titled(thread.title) });
    expect(window.location.pathname).toBe("/t/43");
    expect(window.history.length).toBe(before);
    expect(window.history.state).toEqual({ from: "/?unread=true&sort=priority" });
    expect(screen.getByRole("link", { name: "Back to threads" }).getAttribute("href")).toBe(
      "/?unread=true&sort=priority",
    );
  });

  it("shows an old address the operator has no thread for as the thread page shows a thread not found", async () => {
    api
      .on("GET", "/s/builder/main/threads/3/id", failure("not_found", "not found"))
      .on("GET", "/t/43", failure("not_found", "not found"));
    renderAt("/t/43");
    const unknown = (await screen.findByRole("alert")).textContent;
    cleanup();
    renderAt("/s/builder/main/threads/3");
    expect((await screen.findByRole("alert")).textContent).toBe(unknown);
    expect(window.location.pathname).toBe("/s/builder/main/threads/3");
  });
});

// The page hears an older service worker name a thread to open by its
// session and its number within it.
describe("the old message to open a thread", () => {
  let hear: (event: MessageEvent) => void = () => {};

  beforeEach(() => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        addEventListener: (_: string, listener: (event: MessageEvent) => void) => {
          hear = listener;
        },
        startMessages: () => undefined,
      },
    });
    window.history.replaceState(null, "", "/");
    listenForOpenThread();
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  const post = (data: unknown) => hear(new MessageEvent("message", { data }));

  it("opens the thread at its old address, which the shell looks up", () => {
    post({ type: "open-thread", agent: "builder", session: "main", thread: 3 });
    expect(window.location.pathname).toBe("/s/builder/main/threads/3");
  });

  it("opens it returning to the list on screen", () => {
    window.history.replaceState(null, "", "/?unread=true");
    post({ type: "open-thread", agent: "builder", session: "main", thread: 3 });
    expect(window.history.state).toEqual({ from: "/?unread=true&sort=priority" });
  });

  it.each([
    ["a bad name", { type: "open-thread", agent: "a/b", session: "main", thread: 3 }],
    ["thread 0", { type: "open-thread", agent: "builder", session: "main", thread: 0 }],
    ["another type", { type: "close", agent: "builder", session: "main", thread: 3 }],
  ])("ignores a message of %s", (_, data) => {
    post(data);
    expect(window.location.pathname).toBe("/");
  });
});
