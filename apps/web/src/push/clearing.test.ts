import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeLanded } from "../api.ts";
import { refreshInterval } from "../data.ts";
import { FakeApi, failure, type Reply, threadSummary } from "../test-support.tsx";
import { clearWhileOpen } from "./clearing.ts";

// The session whose message settled a thread.
const settler = { kind: "session", agent: "builder", session: "main" } as const;

// A notification this device shows, as the registration lists it. Closing
// it closes whatever shows under its tag, as a browser may.
interface Shown {
  tag: string;
  data: unknown;
  close: ReturnType<typeof vi.fn>;
}

// The time a stubbed notification was shown: before or after anything the
// page asks during a test.
const before = () => Date.now() - 60_000;
const after = () => Date.now() + 60_000;

const setVisibility = (state: DocumentVisibilityState) =>
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });

describe("clearWhileOpen", () => {
  let api: FakeApi;
  let shown: Shown[];
  let listed: number;
  let stop: (() => void) | undefined;

  const notification = (data: unknown, tag = `tag-${shown.length}`): Shown => {
    const each: Shown = {
      tag,
      data,
      close: vi.fn(() => {
        shown = shown.filter((other) => other.tag !== tag);
      }),
    };
    shown.push(each);
    return each;
  };
  const ofThread = (id: number, at = before()) => notification({ thread_id: id, shown_at: at });
  // replace shows a notification of a thread now, in place of any under its
  // tag, as a push arriving does.
  const replace = (id: number, tag: string): Shown => {
    shown = shown.filter((other) => other.tag !== tag);
    return notification({ thread_id: id, shown_at: Date.now() }, tag);
  };
  const answer = (id: number, unread: number, extra = {}): Reply => ({
    body: { thread: threadSummary({ id, unread, ...extra }) },
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

  beforeEach(() => {
    api = new FakeApi();
    shown = [];
    listed = 0;
    stop = undefined;
    const registration = {
      getNotifications: () => {
        listed++;
        return Promise.resolve(shown);
      },
    };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { getRegistration: () => Promise.resolve(registration) },
    });
  });

  afterEach(() => {
    stop?.();
    vi.useRealTimers();
    setVisibility("visible");
    Reflect.deleteProperty(navigator, "serviceWorker");
    expect(api.unhandled).toEqual([]);
  });

  it("asks each shown thread's state once and closes those no longer needing the operator", async () => {
    const read = ofThread(1);
    const again = ofThread(1);
    const settledRead = ofThread(2);
    const unread = ofThread(4);
    const settledUnread = ofThread(5);
    const unknown = ofThread(6);
    api.on("GET", "/t/1", answer(1, 0));
    api.on("GET", "/t/2", answer(2, 0, { settled_by: settler }));
    api.on("GET", "/t/4", answer(4, 1));
    api.on("GET", "/t/5", answer(5, 1, { settled_by: settler }));
    api.on("GET", "/t/6", failure("internal", "internal error"));
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(settledUnread.close).toHaveBeenCalled());
    expect(read.close).toHaveBeenCalledOnce();
    expect(again.close).toHaveBeenCalledOnce();
    expect(settledRead.close).toHaveBeenCalledOnce();
    expect(settledUnread.close).toHaveBeenCalledOnce();
    expect(unread.close).not.toHaveBeenCalled();
    expect(unknown.close).not.toHaveBeenCalled();
    expect(api.callsTo("GET", "/t/1")).toHaveLength(1);
    expect(api.callsTo("GET", "/t/1")[0]?.path).toBe("/t/1?limit=1");
  });

  it("closes a snoozed thread's, but not its wake's, shown after the snoozed state was asked for", async () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const beforeSnooze = ofThread(1);
    const unreadBefore = ofThread(2);
    api.on("GET", "/t/1", answer(1, 1, { snoozed_until: until }));
    api.on("GET", "/t/2", answer(2, 1));
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(beforeSnooze.close).toHaveBeenCalled());
    expect(unreadBefore.close).not.toHaveBeenCalled();
    // The wake's notification shows after the state that still carried the
    // snooze was asked for, so that state leaves it, and the next, asked
    // for after the wake, carries no snooze.
    const wake = ofThread(1, after());
    window.dispatchEvent(new Event(changeLanded));
    await vi.waitFor(() => expect(api.callsTo("GET", "/t/1")).toHaveLength(2));
    await flush();
    expect(wake.close).not.toHaveBeenCalled();
    // Once the snooze has ended, a wake's notification shown before the
    // state was asked for stays while the thread is unread.
    const woken = ofThread(1);
    api.on("GET", "/t/1", answer(1, 1));
    window.dispatchEvent(new Event(changeLanded));
    await vi.waitFor(() => expect(api.callsTo("GET", "/t/1")).toHaveLength(3));
    await flush();
    expect([wake.close, woken.close].map((close) => close.mock.calls.length)).toEqual([0, 0]);
  });

  it("leaves a notification shown after the state was asked for", async () => {
    const shownSince = ofThread(1, after());
    const shownBefore = ofThread(2);
    api.on("GET", "/t/1", answer(1, 0));
    api.on("GET", "/t/2", answer(2, 0));
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(shownBefore.close).toHaveBeenCalled());
    expect(shownSince.close).not.toHaveBeenCalled();
  });

  it("leaves a push that replaced a listed notification while its state was asked for", async () => {
    ofThread(1);
    const other = ofThread(2);
    let replacement: Shown | undefined;
    api.on("GET", "/t/1", async () => {
      replacement = replace(1, "tag-0");
      // Time passes after the push, so a state asked for later would count it.
      await new Promise((resolve) => setTimeout(resolve, 5));
      return answer(1, 0);
    });
    api.on("GET", "/t/2", answer(2, 0));
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(other.close).toHaveBeenCalled());
    expect(replacement?.close).not.toHaveBeenCalled();
    expect(shown).toEqual([replacement]);
  });

  it("leaves one an older worker showed, keeping no time or naming its thread by its session alone, and asks nothing for it", async () => {
    const timeless = notification({ thread_id: 1 });
    const old = notification({ agent: "builder", session: "main", thread: 1 });
    const none = notification(undefined);
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(listed).toBe(1));
    await flush();
    expect(api.calls).toEqual([]);
    expect(timeless.close).not.toHaveBeenCalled();
    expect(old.close).not.toHaveBeenCalled();
    expect(none.close).not.toHaveBeenCalled();
  });

  it("leaves one an older worker showed while its thread's state was asked for, against that state", async () => {
    const earlier = ofThread(1);
    let arrived: Shown | undefined;
    api.on("GET", "/t/1", async () => {
      // An older worker, still active, shows a push of a new message.
      arrived = notification({ thread_id: 1 });
      await new Promise((resolve) => setTimeout(resolve, 5));
      return answer(1, 0);
    });
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(earlier.close).toHaveBeenCalled());
    expect(arrived?.close).not.toHaveBeenCalled();
    expect(shown).toEqual([arrived]);
  });

  it("asks nothing with no notification showing", async () => {
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(listed).toBe(1));
    await flush();
    expect(api.calls).toEqual([]);
  });

  it("does nothing in a browser without service workers", async () => {
    Reflect.deleteProperty(navigator, "serviceWorker");
    stop = clearWhileOpen();
    await flush();
    expect(api.calls).toEqual([]);
  });

  it("looks again on focus, after a change lands, and on becoming visible, until stopped", async () => {
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(listed).toBe(1));
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(listed).toBe(2));
    window.dispatchEvent(new Event(changeLanded));
    await vi.waitFor(() => expect(listed).toBe(3));
    setVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(listed).toBe(4));
    stop();
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event(changeLanded));
    await flush();
    expect(listed).toBe(4);
  });

  it("looks once more after a sweep that triggers arrived during, never two at once", async () => {
    ofThread(1);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let asking = 0;
    let most = 0;
    api.on("GET", "/t/1", async () => {
      asking++;
      most = Math.max(most, asking);
      await held;
      asking--;
      return answer(1, 1);
    });
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(api.callsTo("GET", "/t/1")).toHaveLength(1));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event(changeLanded));
    await flush();
    release();
    await vi.waitFor(() => expect(api.callsTo("GET", "/t/1")).toHaveLength(2));
    await flush();
    expect(api.callsTo("GET", "/t/1")).toHaveLength(2);
    expect(most).toBe(1);
  });

  it("looks again on the views' refresh interval while the page is visible", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    stop = clearWhileOpen();
    await vi.waitFor(() => expect(listed).toBe(1));
    vi.advanceTimersByTime(refreshInterval);
    await vi.waitFor(() => expect(listed).toBe(2));
    setVisibility("hidden");
    vi.advanceTimersByTime(refreshInterval);
    await flush();
    expect(listed).toBe(2);
  });
});
