// Reading a thread means seeing it: the page reads only what the operator had
// on screen while acting on the page, and Mark read reads what it shows.
import type { ThreadDraft } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  message,
  noGroupsOrTags,
  participants,
  sessionSummary,
  threadSummary,
} from "../../test-support.tsx";
import { endOf, rootMargin, see, show, showMessages } from "../../test-screen.ts";
import { seenAfter } from "./seen.ts";
import { markUnreadName, path, range, type State, ThreadPageTest } from "./thread-test-support.tsx";

let page: ThreadPageTest;

beforeEach(() => {
  page = new ThreadPageTest();
});

afterEach(() => {
  cleanup();
  expect(page.api.unhandled).toEqual([]);
});

const log = (last: number, unread: number): State => ({
  thread: threadSummary({ last_seq: last, unread }),
  messages: range(1, last).map((seq) => message(seq, { text: `Message ${seq}` })),
});

const pause = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("reading a thread", () => {
  it("reads nothing on screen until the operator acts on the page while it is there", async () => {
    await page.open(log(2, 2));
    show(endOf(1), endOf(2));
    await pause();
    expect(page.reads()).toEqual([]);
    see(1, 2);
    await waitFor(() => expect(page.reads()).toEqual([2]));
  });

  it("reads nothing while a modal dialog lies over the page, whatever the operator does in it", async () => {
    await page.open(log(2, 2));
    page.api.on("GET", "/sessions", {
      body: {
        agents: [{ agent: "builder", tags: [], sessions: [sessionSummary()], truncated: false }],
      },
    });
    page.api.on("GET", "/groups-and-tags", { body: noGroupsOrTags });
    fireEvent.click(screen.getByRole("button", { name: "New thread on a session" }));
    const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
    see(1, 2);
    await pause();
    expect(page.reads()).toEqual([]);
    // The press that closes it is in it too, so the messages beneath wait
    // for the operator to act on the page.
    fireEvent(picker, new Event("pointerdown", { bubbles: true }));
    act(() => (picker as HTMLDialogElement).close());
    await act(() => new Promise((resolve) => setTimeout(resolve, seenAfter + 300)));
    expect(page.reads()).toEqual([]);
    // Closed, the page reads again as the operator acts on it.
    see(1, 2);
    await waitFor(() => expect(page.reads()).toEqual([2]));
  });

  it("reads through the run of messages seen, stopping at one never on screen", async () => {
    await page.open(log(4, 4));
    see(1, 2, 4);
    await waitFor(() => expect(page.reads()).toEqual([2]));
  });

  it("reads, as it goes, what the key that leaves the page made seen", async () => {
    await page.open(log(2, 2));
    showMessages(1, 2);
    // A second on, the operator leaves for the list by key; the page goes
    // before it renders what that key made seen.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + seenAfter);
    try {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "u" });
    } finally {
      clock.mockRestore();
    }
    await screen.findByRole("heading", { level: 1, name: "Threads" });
    await waitFor(() => expect(page.reads()).toEqual([2]));
  });

  it("never reads again what it saw read, once marked unread elsewhere", async () => {
    const state = await page.open(log(3, 0));
    see(1, 2, 3);
    await pause();
    expect(page.reads()).toEqual([]);
    // Another tab marks the thread unread from message 2.
    state.thread = { ...state.thread, unread: 2 };
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.getByRole("button", { name: "Mark read" })).toBeTruthy());
    await pause();
    expect(page.reads()).toEqual([]);
  });

  it("never reads messages that wait after the draft's point", async () => {
    page.api.keepDraft("t.41", {
      text: "Half a reply",
      detail: "",
      details_open: false,
      settles: false,
      basis: 1,
      files: [],
      pull_requests: [],
      branches: [],
      waiting: [],
    } satisfies ThreadDraft);
    await page.open(log(3, 3));
    expect(document.querySelector('[data-seen-end="2"]')).toBeNull();
    see(1);
    await waitFor(() => expect(page.reads()).toEqual([1]));
    fireEvent.click(await screen.findByRole("button", { name: "Show 2 new messages" }));
    await waitFor(() => expect(document.querySelector('[data-seen-end="3"]')).not.toBeNull());
    // Shown, they read only once seen.
    await pause();
    expect(page.reads()).toEqual([1]);
    see(2, 3);
    await waitFor(() => expect(page.reads()).toEqual([1, 3]));
  });

  it("ends a replaced message after its folded line, and gives folded archived messages no end", async () => {
    await page.open({
      thread: threadSummary({ last_seq: 3, unread: 1 }),
      messages: [
        message(1),
        message(2, { live: false, replaced_by: 3 }),
        message(3, { replaces: 2 }),
      ],
      archived: 1,
    });
    expect(document.querySelector('[data-seen-end="1"]')).toBeNull();
    const replaced = document.getElementById("message-2");
    expect(replaced?.nextElementSibling).toBe(endOf(2));
  });

  it("leaves out of the screen the thread's bar while it floats over the messages", async () => {
    await page.open(log(1, 0));
    const bar = screen.getByRole("region", { name: "Thread actions" });
    Object.defineProperty(bar, "offsetHeight", { configurable: true, value: 48 });
    bar.style.position = "sticky";
    fireEvent.focusIn(document.body);
    await waitFor(() => expect(rootMargin()).toBe("-0px 0px -48px 0px"));
    // Resting in its place, as while a text field has focus, it hides nothing.
    bar.style.position = "static";
    fireEvent.focusOut(document.body);
    await waitFor(() => expect(rootMargin()).toBe("-0px 0px -0px 0px"));
  });

  it("leaves out of the screen the notice a closed new-thread sheet leaves over the messages", async () => {
    await page.open(log(1, 0));
    page.api.on("GET", "/sessions", {
      body: {
        agents: [{ agent: "builder", tags: [], sessions: [sessionSummary()], truncated: false }],
      },
    });
    page.api.on("GET", "/groups-and-tags", { body: noGroupsOrTags });
    page.api.keepDraft("s.builder/main", {
      title: "The plan",
      text: "",
      detail: "",
      files: [],
      pull_requests: [],
      branches: [],
    });
    fireEvent.click(screen.getByRole("button", { name: "New thread on a session" }));
    const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
    fireEvent.click((await within(picker).findAllByRole("option"))[0] as HTMLElement);
    const sheet = await screen.findByRole("dialog", { name: "New thread" });
    await waitFor(() =>
      expect(within(sheet).getByLabelText<HTMLInputElement>("Title").value).toBe("The plan"),
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    const notice = await waitFor(() => {
      const shown = document.querySelector<HTMLElement>(".kept-draft");
      expect(shown).not.toBeNull();
      return shown!;
    });
    // From the notice's top to the foot of the screen is out of it.
    notice.getBoundingClientRect = () =>
      new DOMRect(0, document.documentElement.clientHeight - 90, 300, 60);
    fireEvent.focusIn(document.body);
    await waitFor(() => expect(rootMargin()).toBe("-0px 0px -90px 0px"));
    // A bar beneath it growing lifts it, which the root's style says.
    notice.getBoundingClientRect = () =>
      new DOMRect(0, document.documentElement.clientHeight - 130, 300, 60);
    document.documentElement.style.setProperty("--list-bar-height", "40px");
    await waitFor(() => expect(rootMargin()).toBe("-0px 0px -130px 0px"));
    document.documentElement.style.removeProperty("--list-bar-height");
    // Gone, it hides nothing.
    fireEvent.click(within(notice).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(rootMargin()).toBe("-0px 0px -0px 0px"));
  });

  it("leaves out of the screen the banner while it stays at the top", async () => {
    await page.open(log(1, 0));
    const banner = document.querySelector<HTMLElement>("header.banner")!;
    Object.defineProperty(banner, "offsetHeight", { configurable: true, value: 45 });
    banner.style.position = "sticky";
    fireEvent.focusIn(document.body);
    await waitFor(() => expect(rootMargin()).toBe("-45px 0px -0px 0px"));
    // Scrolling away with the page, as on a short screen, it hides nothing.
    banner.style.position = "static";
    fireEvent.focusOut(document.body);
    await waitFor(() => expect(rootMargin()).toBe("-0px 0px -0px 0px"));
  });
});

describe("Mark read", () => {
  const head = () => screen.getByRole("heading", { level: 1 }).closest("header") as HTMLElement;
  const markRead = () => within(head()).queryByRole("button", { name: "Mark read" });

  it("reads the thread through the newest message shown, and goes once nothing shown is unread", async () => {
    await page.open(log(3, 2));
    expect(page.reads()).toEqual([]);
    fireEvent.click(markRead() as HTMLElement);
    await waitFor(() => expect(page.reads()).toEqual([3]));
    await waitFor(() => expect(markRead()).toBeNull());
  });

  it("lands before a Mark unread from here chosen while it is under way", async () => {
    await page.open(log(3, 2));
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("POST", `${path}/read`, async () => {
      await held;
      return { body: { participants: participants(3, 3) } };
    });
    page.api.on("POST", `${path}/unread`, { body: { participants: participants(3, 1) } });
    const unreadCalls = () => page.api.callsTo("POST", `${path}/unread`).map((call) => call.body);
    fireEvent.click(markRead() as HTMLElement);
    await waitFor(() => expect(page.reads()).toEqual([3]));
    fireEvent.click(screen.getByRole("button", { name: "Options for message 2" }));
    fireEvent.click(screen.getByRole("button", { name: markUnreadName }));
    await pause();
    expect(unreadCalls()).toEqual([]);
    release();
    await waitFor(() => expect(unreadCalls()).toEqual([{ from: 2 }]));
  });

  it("reads through the point while messages wait after it, with I as with its button", async () => {
    page.api.keepDraft("t.41", {
      text: "Half a reply",
      detail: "",
      details_open: false,
      settles: false,
      basis: 2,
      files: [],
      pull_requests: [],
      branches: [],
      waiting: [],
    } satisfies ThreadDraft);
    await page.open(log(4, 4));
    await screen.findByRole("button", { name: "Show 2 new messages" });
    head().querySelector("h1")?.focus();
    fireEvent.keyDown(document.body, { key: "I", shiftKey: true });
    await waitFor(() =>
      expect(page.api.callsTo("POST", `${path}/read`).map((call) => call.body)).toEqual([
        { through: 2 },
      ]),
    );
  });
});
