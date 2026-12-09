import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { navigate } from "../router.tsx";
import { rememberTabs } from "../tabs.ts";
import { listenForOpenThread } from "./open-thread.ts";

// The page hears the service worker name a thread to open by its number.
describe("listenForOpenThread", () => {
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

  it("opens a thread the worker names by its number", () => {
    post({ type: "open-thread", thread_id: 41 });
    expect(window.location.pathname).toBe("/t/41");
  });

  it("opens it returning to the list on screen", () => {
    window.history.replaceState(null, "", "/?agent=builder&group=session");
    post({ type: "open-thread", thread_id: 41 });
    expect(window.history.state).toEqual({ from: "/?agent=builder&group=session" });
  });

  it("opens it, from another tab, returning to the list the Threads tab was left on", () => {
    const forget = rememberTabs();
    try {
      navigate("/?agent=builder&group=session");
      navigate("/settings");
      post({ type: "open-thread", thread_id: 41 });
      expect(window.location.pathname).toBe("/t/41");
      expect(window.history.state).toEqual({ from: "/?agent=builder&group=session" });
    } finally {
      forget();
    }
  });

  it.each([
    ["another type", { type: "close", thread_id: 41 }],
    ["no thread", { type: "open-thread" }],
    ["a thread number that is not one", { type: "open-thread", thread_id: 1.5 }],
    ["text", "open-thread"],
  ])("ignores a message of %s", (_, data) => {
    post(data);
    expect(window.location.pathname).toBe("/");
  });
});
