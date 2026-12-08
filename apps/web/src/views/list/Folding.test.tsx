import type { ThreadSummary } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FakeApi,
  failure,
  message,
  participants,
  renderAt,
  stubWidth,
  threadAnswer,
  threadSummary,
  titleOf,
} from "../../test-support.tsx";
import { navigate } from "../../router.tsx";
import { showAll } from "../../test-screen.ts";
import { listReply } from "../../test-thread-list.ts";
import type { ListedThread } from "./listing.ts";

// The thread list, grouped, folded whole and moved through by key: its
// headers and rows are stops in the page's order (row-keys.ts).

let api: FakeApi;

// Every session's place is on screen, so each unfolded loads its threads.
beforeEach(() => {
  api = new FakeApi();
  showAll();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  expect(api.unhandled).toEqual([]);
});

const billing = { id: 4, name: "Billing" };

// Two sessions in the group Billing, and one in none: builder/main's two
// threads, one unread, builder/side's one, and reviewer/main's one, unread.
const inBilling = (thread: ThreadSummary): ListedThread => ({ ...thread, group: billing });
const threads: ListedThread[] = [
  inBilling(threadSummary({ id: 41, title: "Auth", unread: 1 })),
  inBilling(threadSummary({ id: 42, title: "Loose", unread: 0 })),
  inBilling(threadSummary({ session: "side", id: 45, title: "Side", unread: 0 })),
  threadSummary({ agent: "reviewer", id: 44, title: "Review", unread: 1 }),
];

// serve answers the list as the server does from the threads given, in the
// list's order.
function serve(listed: ListedThread[] = threads) {
  api.on("GET", "/threads", listReply(listed));
}

async function openList(address = "/?group=session_group") {
  serve();
  renderAt(address);
  await screen.findByRole("heading", { name: /Review/ });
}

// press presses a key where focus is, as the keyboard does, saying whether
// the page left it to the browser.
function press(key: string, init: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
}

// pressAll presses each key in turn.
const pressAll = (...keys: string[]) => keys.forEach((key) => press(key));

const header = (name: string) => screen.getByRole("button", { name });

// The head's pair of Fold all and Unfold all, and the one button turning
// between them, which jsdom, laying out nothing, shows together where a
// browser shows one or the other by the room the head leaves (styles.css,
// .fold-controls).
const foldPair = (name: string) =>
  within(document.querySelector<HTMLElement>(".fold-pair") as HTMLElement).getByRole("button", {
    name,
  });
const foldToggle = () =>
  within(document.querySelector<HTMLElement>(".fold-one") as HTMLElement).getByRole("button");
const expanded = (name: string) => header(name).getAttribute("aria-expanded") === "true";
const rowLink = (title: string) =>
  screen.getByRole<HTMLAnchorElement>("link", { name: new RegExp(`^#\\d+ ${title}`) });

// at names what holds focus: a header by its button's name, a row by its
// thread's title.
function at(): string | undefined {
  const focus = document.activeElement;
  const head = focus?.closest(".fold-head")?.querySelector(".fold-toggle");
  if (head !== null && head !== undefined) {
    return head.getAttribute("aria-label") ?? undefined;
  }
  const title = focus?.closest(".thread-row")?.querySelector("h2, h3, h4, h5");
  return title === null || title === undefined ? undefined : titleOf(title);
}

// stops names every header and row the keys stop at, from the first, by
// moving to the last.
function stops(): string[] {
  (document.activeElement as HTMLElement | null)?.blur();
  const seen: string[] = [];
  press("j");
  while (at() !== undefined && at() !== seen.at(-1)) {
    seen.push(at() ?? "");
    press("j");
  }
  return seen;
}

const everything = [
  "Group Billing",
  "Agent builder Session main",
  "Auth",
  "Loose",
  "Agent builder Session side",
  "Side",
  "No group",
  "Agent reviewer Session main",
  "Review",
];

describe("moving through the list grouped", () => {
  it("stops at every header and row in the page's order, by j and k and by Down and Up", async () => {
    await openList();
    expect(stops()).toEqual(everything);
    pressAll("k", "k");
    expect(at()).toBe("No group");
    press("ArrowUp");
    expect(at()).toBe("Side");
    press("ArrowDown");
    expect(at()).toBe("No group");
  });

  it("takes focus anywhere on a header's bar for that header, and on a row's checkbox for that row", async () => {
    await openList();
    within(header("Agent builder Session side").closest(".fold-head") as HTMLElement)
      .getByRole("link", { name: "Threads of Agent builder Session side" })
      .focus();
    press("j");
    expect(at()).toBe("Side");
    within(rowLink("Loose").closest(".thread-row") as HTMLElement)
      .getByRole("checkbox")
      .focus();
    press("j");
    expect(at()).toBe("Agent builder Session side");
  });

  it("unfolds with l and Right, then moves to the first thing under, and does nothing on a row", async () => {
    await openList();
    header("Group Billing").focus();
    press("h");
    expect(expanded("Group Billing")).toBe(false);
    press("l");
    expect(expanded("Group Billing")).toBe(true);
    expect(at()).toBe("Group Billing");
    press("ArrowRight");
    expect(at()).toBe("Agent builder Session main");
    press("l");
    expect(at()).toBe("Auth");
    press("l");
    press("ArrowRight");
    expect(at()).toBe("Auth");
    expect(window.location.pathname).toBe("/");
  });

  it("puts focus owed back on the list once a session's first page fails", async () => {
    api.on("GET", "/threads", async (call) => {
      const params = call.url.searchParams;
      if (params.get("group") === "topic" && params.get("session") === "builder/main") {
        return failure("internal", "internal error");
      }
      return listReply(threads)(call);
    });
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { name: /Review/ });
    const group = screen.getByRole<HTMLSelectElement>("combobox", { name: "Group" });
    group.focus();
    fireEvent.change(group, { target: { value: "topic" } });
    await waitFor(() => expect(window.location.search).toBe("?group=topic"));
    await waitFor(() => expect(at()).toBe("Agent builder Session main"));
  });

  it("leaves focus on an unfolded header with l while its session's threads load", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    api.on("GET", "/threads", async (call) => {
      if (call.url.searchParams.getAll("session").includes("builder/side")) {
        await held;
      }
      return listReply(threads)(call);
    });
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { name: /Review/ });
    header("Agent builder Session side").focus();
    press("l");
    expect(at()).toBe("Agent builder Session side");
    release();
    await screen.findByRole("heading", { name: /Side/ });
    press("l");
    expect(at()).toBe("Side");
  });

  it("folds with h and Left, then moves to the header above, from a row to its header, and at the top does nothing", async () => {
    await openList();
    rowLink("Loose").focus();
    press("ArrowLeft");
    expect(at()).toBe("Agent builder Session main");
    expect(expanded("Agent builder Session main")).toBe(true);
    press("h");
    expect(expanded("Agent builder Session main")).toBe(false);
    press("ArrowLeft");
    expect(at()).toBe("Group Billing");
    press("h");
    expect(expanded("Group Billing")).toBe(false);
    press("h");
    expect(at()).toBe("Group Billing");
    expect(stops()).toEqual(["Group Billing", "No group", "Agent reviewer Session main", "Review"]);
  });

  it("folds one level for a held h, acting once until pressed again, and moves j on as it repeats", async () => {
    await openList();
    rowLink("Loose").focus();
    press("h");
    expect(at()).toBe("Agent builder Session main");
    press("h", { repeat: true });
    press("ArrowLeft", { repeat: true });
    expect(expanded("Agent builder Session main")).toBe(true);
    press("j");
    press("j", { repeat: true });
    expect(at()).toBe("Loose");
  });

  it("leaves Shift with an arrow to the browser on a header or a row", async () => {
    await openList();
    rowLink("Loose").focus();
    for (const key of ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"]) {
      expect(press(key, { shiftKey: true })).toBe(true);
      expect(at()).toBe("Loose");
    }
    header("Group Billing").focus();
    press("ArrowLeft", { shiftKey: true });
    expect(expanded("Group Billing")).toBe(true);
  });

  it("folds or unfolds a header with o, as its button does", async () => {
    await openList();
    header("No group").focus();
    press("o");
    expect(expanded("No group")).toBe(false);
    press("o");
    expect(expanded("No group")).toBe(true);
    expect(at()).toBe("No group");
  });

  it("folds or unfolds the header holding focus, or a row's header, with z then a", async () => {
    await openList();
    rowLink("Side").focus();
    pressAll("z", "a");
    expect(at()).toBe("Agent builder Session side");
    expect(expanded("Agent builder Session side")).toBe(false);
    pressAll("z", "a");
    expect(expanded("Agent builder Session side")).toBe(true);
    // From blank space, nothing holds focus, so nothing folds.
    (document.activeElement as HTMLElement).blur();
    pressAll("z", "a");
    expect(expanded("Agent builder Session side")).toBe(true);
  });

  it("seeks with n and N from a header's place", async () => {
    await openList();
    header("Agent builder Session side").focus();
    press("n");
    expect(at()).toBe("Review");
    header("Agent builder Session side").focus();
    press("N", { shiftKey: true });
    expect(at()).toBe("Auth");
  });
});

describe("returning to the list from its head", () => {
  it("puts focus back on the header that had it after a pick of the order redraws the list", async () => {
    await openList();
    const before = header("No group");
    before.focus();
    const sort = screen.getByRole<HTMLSelectElement>("combobox", { name: "Sort" });
    sort.focus();
    fireEvent.change(sort, { target: { value: "latest" } });
    await waitFor(() => expect(window.location.search).toBe("?sort=latest&group=session_group"));
    await waitFor(() => expect(document.activeElement).toBe(header("No group")));
    // The list was drawn afresh: the header is another element.
    expect(header("No group")).not.toBe(before);
    expect(at()).toBe("No group");
  });

  it("puts focus back on a session's header after a pick of the grouping that shows it too", async () => {
    // Grouped by session and by topic, with no topics, the list shows the
    // same session headers, whose folds are kept under each grouping's key.
    await openList("/?group=session");
    const before = header("Agent builder Session side");
    before.focus();
    const group = screen.getByRole<HTMLSelectElement>("combobox", { name: "Group" });
    group.focus();
    fireEvent.change(group, { target: { value: "topic" } });
    await waitFor(() => expect(window.location.search).toBe("?group=topic"));
    await waitFor(() => expect(document.activeElement).toBe(header("Agent builder Session side")));
    expect(header("Agent builder Session side")).not.toBe(before);
  });

  it("puts focus back on the row that had it on Escape, once its session's first page shows", async () => {
    // Grouped by topic, each session's first page waits until released.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    api.on("GET", "/threads", async (call) => {
      const params = call.url.searchParams;
      if (params.get("group") === "topic" && params.has("session")) {
        await held;
      }
      return listReply(threads)(call);
    });
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { name: /Review/ });
    rowLink("Loose").focus();
    // The arrows browsing the closed pick list choose as they go, owing the
    // list nothing.
    const group = screen.getByRole<HTMLSelectElement>("combobox", { name: "Group" });
    group.focus();
    fireEvent.keyDown(group, { key: "ArrowDown" });
    fireEvent.change(group, { target: { value: "topic" } });
    await waitFor(() => expect(window.location.search).toBe("?group=topic"));
    await screen.findByRole("button", { name: "Agent builder Session main" });
    fireEvent.keyUp(group, { key: "ArrowDown" });
    expect(document.activeElement).toBe(group);
    // Escape while the sessions load leaves focus on the pick list until
    // the row that had it shows.
    press("Escape");
    expect(document.activeElement).toBe(group);
    release();
    await waitFor(() => expect(at()).toBe("Loose"));
  });
});

describe("folding the list whole", () => {
  it("folds every header with Fold all and z then m, and unfolds them with Unfold all and z then r", async () => {
    await openList();
    rowLink("Loose").focus();
    pressAll("z", "m");
    // Focus moves to the top-level header that held it.
    expect(at()).toBe("Group Billing");
    expect(stops()).toEqual(["Group Billing", "No group"]);
    // Unfolding one shows the headers under it folded.
    header("Group Billing").focus();
    press("l");
    expect(stops()).toEqual([
      "Group Billing",
      "Agent builder Session main",
      "Agent builder Session side",
      "No group",
    ]);
    pressAll("z", "r");
    // Each session unfolded loads its threads.
    await waitFor(() => expect(stops()).toEqual(everything));
    // The controls do the same, and a click that leaves focus on a row,
    // as a browser may, moves it to the top-level header too.
    rowLink("Review").focus();
    fireEvent.click(foldPair("Fold all"));
    expect(at()).toBe("No group");
    expect(stops()).toEqual(["Group Billing", "No group"]);
    fireEvent.click(foldPair("Unfold all"));
    await waitFor(() => expect(stops()).toEqual(everything));
  });

  it("turns its one button to Unfold all once every header is folded, and back to Fold all once one is unfolded, keeping focus", async () => {
    await openList();
    // The one button, whichever it shows.
    const button = foldToggle;
    const toggle = button();
    expect(toggle.getAttribute("aria-label")).toBe("Fold all");
    toggle.focus();
    fireEvent.click(toggle);
    expect(stops()).toEqual(["Group Billing", "No group"]);
    expect(button()).toBe(toggle);
    expect(toggle.getAttribute("aria-label")).toBe("Unfold all");
    expect(toggle.getAttribute("title")).toBe("Unfold all");
    // Unfolding a header turns it back, and folding that header again by
    // hand leaves every header folded once more.
    header("Group Billing").focus();
    press("l");
    expect(toggle.getAttribute("aria-label")).toBe("Fold all");
    press("h");
    expect(toggle.getAttribute("aria-label")).toBe("Unfold all");
    toggle.focus();
    fireEvent.click(toggle);
    await waitFor(() => expect(stops()).toEqual(everything));
    expect(toggle.getAttribute("aria-label")).toBe("Fold all");
    // z then m and z then r turn it too.
    pressAll("z", "m");
    expect(toggle.getAttribute("aria-label")).toBe("Unfold all");
    pressAll("z", "r");
    expect(toggle.getAttribute("aria-label")).toBe("Fold all");
  });

  it("turns its one button to Unfold all once every header is folded by hand", async () => {
    await openList();
    const button = foldToggle;
    // Inner headers first, while their outer ones show them.
    for (const name of [
      "Agent builder Session main",
      "Agent builder Session side",
      "Agent reviewer Session main",
      "Group Billing",
    ]) {
      fireEvent.click(header(name));
      expect(button().getAttribute("aria-label")).toBe("Fold all");
    }
    fireEvent.click(header("No group"));
    expect(button().getAttribute("aria-label")).toBe("Unfold all");
    fireEvent.click(button());
    await waitFor(() => expect(stops()).toEqual(everything));
  });

  it("counts a folded session's topics though it has not loaded, so reopened it still offers Fold all", async () => {
    const onTopics = [
      threadSummary({ id: 41, title: "Auth", topic: "auth" }),
      threadSummary({ id: 42, title: "Loose" }),
      threadSummary({ agent: "reviewer", id: 44, title: "Review" }),
    ];
    serve(onTopics);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: /Review/ });
    // Each session folded by hand leaves builder/main's topics unfolded.
    fireEvent.click(header("Agent builder Session main"));
    fireEvent.click(header("Agent reviewer Session main"));
    expect(foldToggle().getAttribute("aria-label")).toBe("Fold all");
    // Opened again, builder/main loads nothing, and its topics still count.
    cleanup();
    api = new FakeApi();
    serve(onTopics);
    renderAt("/?group=topic");
    await screen.findByRole("button", { name: "Agent builder Session main" });
    expect(expanded("Agent builder Session main")).toBe(false);
    expect(foldToggle().getAttribute("aria-label")).toBe("Fold all");
  });

  it("counts only the headers the list holds, so one unfolded and then filtered out leaves Unfold all", async () => {
    api.on("GET", "/threads", (call) => {
      const agents = call.url.searchParams.getAll("agent");
      return listReply(
        threads.filter((thread) => agents.length === 0 || agents.includes(thread.agent)),
      )(call);
    });
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { name: /Review/ });
    const button = foldToggle;
    fireEvent.click(button());
    fireEvent.click(header("No group"));
    expect(button().getAttribute("aria-label")).toBe("Fold all");
    act(() => navigate("/?agent=builder&group=session_group", { replace: true }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "No group" })).toBeNull());
    await screen.findByRole("button", { name: "Agent builder Session main" });
    expect(button().getAttribute("aria-label")).toBe("Unfold all");
  });

  it("keeps each grouping's folds apart, and shows no Fold all ungrouped", async () => {
    await openList();
    fireEvent.click(foldPair("Fold all"));
    expect(
      JSON.parse(window.localStorage.getItem("agention.collapsed-groups.session_group") ?? ""),
    ).toEqual({ all: "folded", except: [] });
    cleanup();
    serve();
    renderAt("/?group=session");
    await screen.findByRole("heading", { name: /Review/ });
    expect(expanded("Agent reviewer Session main")).toBe(true);
    cleanup();
    serve();
    renderAt("/");
    await screen.findByRole("heading", { name: /Review/ });
    expect(screen.queryByRole("button", { name: "Fold all" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unfold all" })).toBeNull();
  });

  it("shows a header that arrives after Fold all folded", async () => {
    serve(threads.slice(0, 3));
    renderAt("/?group=session");
    await screen.findByRole("heading", { name: /Side/ });
    fireEvent.click(foldPair("Fold all"));
    // A session gets a thread, and the list refreshes as the page regains
    // focus.
    serve();
    fireEvent(window, new Event("focus"));
    await screen.findByRole("button", { name: "Agent reviewer Session main" });
    expect(expanded("Agent reviewer Session main")).toBe(false);
    expect(screen.queryByRole("heading", { name: /Review/ })).toBeNull();
  });

  it("folds the headers that arrive after Fold all pressed while the list loads, where the browser refuses to keep it", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is full.", "QuotaExceededError");
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    api.on("GET", "/threads", async (call) => {
      await held;
      return listReply(threads)(call);
    });
    renderAt("/?group=session");
    await screen.findAllByRole("button", { name: "Fold all" });
    fireEvent.click(foldPair("Fold all"));
    release();
    await screen.findByRole("button", { name: "Agent reviewer Session main" });
    expect(expanded("Agent reviewer Session main")).toBe(false);
    expect(expanded("Agent builder Session main")).toBe(false);
  });

  it("moves focus to a header as a click on it folds away the row holding focus", async () => {
    await openList();
    rowLink("Loose").focus();
    // As a browser that does not move focus to a button clicked.
    fireEvent.click(header("Agent builder Session main"));
    expect(at()).toBe("Agent builder Session main");
    expect(document.activeElement).toBe(header("Agent builder Session main"));
  });
});

describe("side by side", () => {
  beforeEach(() => {
    stubWidth();
  });

  async function openThread(title: string) {
    for (const thread of threads) {
      api.on("GET", `/t/${thread.id}`, {
        body: threadAnswer(thread, [message(1, { text: `In ${thread.title}` })]),
      });
      api.on("POST", `/t/${thread.id}/read`, { body: { participants: participants(1, 1) } });
    }
    await openList();
    fireEvent.click(rowLink(title));
    const pane = screen.getByRole("region", { name: "Thread" });
    await waitFor(() =>
      expect(titleOf(within(pane).getByRole("heading", { level: 1 }))).toBe(title),
    );
    return pane;
  }

  it("leaves the arrows and h to the thread beside the list, while j and z then m reach across", async () => {
    const pane = await openThread("Loose");
    pane.focus();
    for (const key of ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"]) {
      expect(press(key)).toBe(true);
      expect(document.activeElement).toBe(pane);
    }
    press("h");
    pressAll("z", "a");
    expect(expanded("Agent builder Session main")).toBe(true);
    expect(document.activeElement).toBe(pane);
    // j moves on from the open thread's row.
    press("j");
    expect(at()).toBe("Agent builder Session side");
    pane.focus();
    pressAll("z", "m");
    expect(expanded("Group Billing")).toBe(false);
    expect(document.activeElement).toBe(pane);
    pressAll("z", "r");
    expect(expanded("Group Billing")).toBe(true);
  });

  it("acts with x, I, and U on a header on no thread, never the one open beside the list, I and U marking the threads selected", async () => {
    await openThread("Loose");
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    const sent = () => api.callsTo("POST", "/threads/actions");
    header("Agent builder Session side").focus();
    pressAll("x", "I", "U");
    expect(document.querySelectorAll(".thread-row.selected")).toHaveLength(0);
    expect(sent()).toEqual([]);
    expect(at()).toBe("Agent builder Session side");
    // With a thread selected, x on a header still selects nothing, and I
    // marks the selection read, as from anywhere in the list.
    rowLink("Side").focus();
    press("x");
    header("Agent builder Session side").focus();
    press("x");
    expect(document.querySelectorAll(".thread-row.selected")).toHaveLength(1);
    press("I");
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.body).toMatchObject({ action: "read", threads: [{ thread_id: 45 }] });
  });

  it("leaves the arrows to a select", async () => {
    await openThread("Loose");
    const sort = screen.getByRole("combobox", { name: "Sort" });
    sort.focus();
    expect(press("ArrowDown")).toBe(true);
    expect(document.activeElement).toBe(sort);
  });

  it("acts with U and j from the list's blank space on the open thread's row, as before", async () => {
    await openThread("Auth");
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    const list = screen.getByRole("region", { name: "Thread list" });
    list.focus();
    press("U");
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(1));
    expect(api.callsTo("POST", "/threads/actions")[0]?.body).toMatchObject({
      action: "unread",
      threads: [{ thread_id: 41 }],
    });
    list.focus();
    press("j");
    expect(at()).toBe("Loose");
  });
});
