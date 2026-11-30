import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
