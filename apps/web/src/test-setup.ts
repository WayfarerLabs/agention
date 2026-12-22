// What every component test starts from.
import { configure } from "@testing-library/react";
import { beforeEach } from "vitest";
import { forgetHeldFolds, forgetHeldNotifications } from "./device.ts";
import { installLocks } from "./drafts/fake-locks.ts";
import { clearScreen } from "./test-screen.ts";

// Under machine load a component can take longer than Testing Library's
// default second to show what a test finds; a find still returns the moment
// its element shows.
configure({ asyncUtilTimeout: 5000 });

// jsdom has no media queries. Here none matches, as on a desktop with a mouse
// in the light scheme, unless a test stubs matchMedia with what it needs.
window.matchMedia = (query: string) =>
  ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }) as unknown as MediaQueryList;

// Each test starts with nothing kept in the browser's storage, nor held by
// the page in its place, with Web Locks no page holds yet, and with no
// Markdown parsed off the page yet, by parse workers that answer.
beforeEach(async () => {
  window.localStorage.clear();
  forgetHeldNotifications();
  forgetHeldFolds();
  installLocks();
  // Imported here, once the test file has loaded, so a test's mock of the
  // parser reaches the modules these import.
  const [{ forgetParses }, { installParseWorkers }] = await Promise.all([
    import("./markdown/parse.ts"),
    import("./markdown/fake-parse-worker.ts"),
  ]);
  forgetParses();
  installParseWorkers();
  clearScreen();
});
