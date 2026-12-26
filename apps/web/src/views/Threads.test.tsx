import type { ThreadGroups, ThreadSummary } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changeLanded } from "../api.ts";
import { leaveNotice } from "../notice.ts";
import { navigate } from "../router.tsx";
import {
  failure,
  FakeApi,
  message,
  participants,
  renderAt,
  stubWidth,
  threadAnswer,
  threadSummary,
  titleOf,
} from "../test-support.tsx";
import { hide, show, showAll } from "../test-screen.ts";
import { listReply } from "../test-thread-list.ts";
import { searchPause } from "./list/search.tsx";
import { finishedChoice } from "./thread/finishing.ts";
import { archiveAllName, textBox, written } from "./thread/thread-test-support.tsx";

// The Threads tab at a desktop's width, where the list and the thread open
// stand side by side, and across the breakpoint.

let api: FakeApi;
// Takes the page across the breakpoint, as a window resized does.
let resize: (toWide: boolean) => void;

beforeEach(() => {
  api = new FakeApi();
  resize = stubWidth();
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
});

// Threads 41 to 43, as though other sessions' threads came first.
const rows: [ThreadSummary, ThreadSummary, ThreadSummary] = [
  threadSummary({ id: 41, title: "First", unread: 0 }),
  threadSummary({ id: 42, title: "Second", unread: 0 }),
  threadSummary({ id: 43, title: "Third", unread: 1 }),
];

const threadPath = (id: number) => `/t/${id}`;

// serve answers the list with rows, and each of their threads with one
// message.
function serve(threads: ThreadSummary[] = rows) {
  api.on("GET", "/threads", { body: { threads, total: threads.length } });
  for (const thread of threads) {
    api.on("GET", threadPath(thread.id), {
      body: threadAnswer(thread, [message(1, { text: `In ${thread.title}` })]),
    });
    api.on("POST", `${threadPath(thread.id)}/read`, {
      body: { participants: participants(1, 1) },
    });
  }
}

const listPane = () => screen.getByRole("region", { name: "Thread list" });
const threadPane = () => screen.getByRole("region", { name: "Thread" });
const rowLink = (title: string) =>
  within(listPane()).getByRole<HTMLAnchorElement>("link", { name: new RegExp(`^#\\d+ ${title}`) });
const threadHeading = () => within(threadPane()).getByRole("heading", { level: 1 });
// Whether the thread's pane holds its word on opening one, with none open.
const noThread = () => threadPane().querySelector(".empty") !== null;

// The list's loads.
const listLoads = () => api.callsTo("GET", "/threads");

// press presses a key where focus is, as the keyboard does.
function press(key: string): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
}

// holdThread holds the answer to a thread's page until released, as a slow
// connection does.
function holdThread(thread: ThreadSummary): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  api.on("GET", threadPath(thread.id), async () => {
    await held;
    return { body: threadAnswer(thread, [message(1, { text: `In ${thread.title}` })]) };
  });
  return () => release();
}

async function openList() {
  serve();
  renderAt("/");
  const list = await screen.findByRole("region", { name: "Thread list" });
  await within(list).findByRole("heading", { level: 2, name: /First/ });
}

async function openFromList(title: string) {
  fireEvent.click(rowLink(title));
  await waitFor(() => expect(titleOf(threadHeading())).toBe(title));
}

describe("side by side", () => {
  it("shows the list beside a word on opening a thread, and the thread beside it once one opens", async () => {
    await openList();
    expect(noThread()).toBe(true);
    await openFromList("Second");
    expect(window.location.pathname).toBe(threadPath(42));
    expect(within(listPane()).getAllByRole("heading", { level: 2 })).toHaveLength(3);
    expect(document.title).toMatch(/^#42 Second · /);
  });

  it("keeps the list mounted while threads open beside it, loading it no more than it follows", async () => {
    await openList();
    const list = listPane().querySelector("ul.threads");
    const sort = within(listPane()).getByRole("combobox", { name: "Sort" });
    const loads = listLoads().length;
    // Both are read, so opening them changes nothing the list follows.
    await openFromList("First");
    await openFromList("Second");
    expect(listPane().querySelector("ul.threads")).toBe(list);
    expect(within(listPane()).getByRole("combobox", { name: "Sort" })).toBe(sort);
    expect(listLoads()).toHaveLength(loads);
  });

  it("opens the thread below beside the list, which stays mounted, its row current, focus on the thread's heading", async () => {
    await openList();
    const list = listPane().querySelector("ul.threads");
    await openFromList("First");
    api.on("GET", `${threadPath(41)}/neighbors`, { body: { below: rows[1] } });
    fireEvent.click(within(threadPane()).getByRole("button", { name: "Thread below" }));
    await waitFor(() => expect(titleOf(threadHeading())).toBe("Second"));
    expect(window.location.pathname).toBe(threadPath(42));
    expect(listPane().querySelector("ul.threads")).toBe(list);
    expect(rowLink("Second").getAttribute("aria-current")).toBe("page");
    expect(rowLink("First").getAttribute("aria-current")).toBeNull();
    // As on opening a thread from the list.
    expect(document.activeElement).toBe(threadHeading());
  });

  it("brings the row of the thread opened beside it into view, loading the list's next page for it, focus staying on the thread", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      serve();
      api.on("GET", "/threads", (call) =>
        call.url.searchParams.get("cursor") === "more"
          ? { body: { threads: [rows[2]], total: 3 } }
          : { body: { threads: [rows[0], rows[1]], total: 3, next: "more" } },
      );
      renderAt("/");
      const list = await screen.findByRole("region", { name: "Thread list" });
      await within(list).findByRole("heading", { level: 2, name: /Second/ });
      await openFromList("Second");
      expect(within(listPane()).queryByRole("link", { name: /Third/ })).toBeNull();
      api.on("GET", `${threadPath(42)}/neighbors`, { body: { below: rows[2] } });
      fireEvent.click(within(threadPane()).getByRole("button", { name: "Thread below" }));
      await waitFor(() => expect(titleOf(threadHeading())).toBe("Third"));
      await waitFor(() => expect(scrolled).toContain(rowLink("Third").closest("li")));
      expect(document.activeElement).toBe(threadHeading());
      // A thread opened from elsewhere, which the list was not found to
      // hold, loads nothing more.
      const elsewhere = threadSummary({ id: 99, title: "Elsewhere", unread: 0 });
      api.on("GET", threadPath(99), { body: threadAnswer(elsewhere, [message(1)]) });
      api.on("POST", `${threadPath(99)}/read`, { body: { participants: participants(1, 1) } });
      const loads = listLoads().length;
      scrolled.length = 0;
      act(() => navigate(threadPath(99)));
      await waitFor(() => expect(titleOf(threadHeading())).toBe("Elsewhere"));
      expect(listLoads()).toHaveLength(loads);
      expect(scrolled).toEqual([]);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("loads the session of a thread opened beside a grouped list to bring its row into view", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      const side = threadSummary({ id: 44, title: "Aside", session: "side", unread: 0 });
      const threads = [rows[0], rows[1], side];
      serve(threads);
      api.on("GET", "/threads", listReply(threads));
      renderAt("/?group=session");
      const list = await screen.findByRole("region", { name: "Thread list" });
      // Only builder/main's place is near the screen, so only it loads.
      await waitFor(() =>
        expect(list.querySelector('.session-threads[data-session="builder/main"]')).not.toBeNull(),
      );
      show(list.querySelector('.session-threads[data-session="builder/main"]') as Element);
      await within(list).findByRole("heading", { level: 3, name: /Second/ });
      await openFromList("Second");
      const sideLoads = () =>
        listLoads().filter((call) => call.url.searchParams.get("session") === "builder/side");
      expect(sideLoads()).toEqual([]);
      api.on("GET", `${threadPath(42)}/neighbors`, { body: { below: side } });
      fireEvent.click(within(threadPane()).getByRole("button", { name: "Thread below" }));
      await waitFor(() => expect(titleOf(threadHeading())).toBe("Aside"));
      await waitFor(() => expect(sideLoads()).toHaveLength(1));
      await waitFor(() => expect(scrolled).toContain(rowLink("Aside").closest("li")));
      expect(document.activeElement).toBe(threadHeading());
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("stops following once loading the list's next page fails, leaving its Try again to the operator", async () => {
    serve();
    let more = 0;
    api.on("GET", "/threads", (call) => {
      if (call.url.searchParams.get("cursor") === "more") {
        more += 1;
        return failure("internal", "the list broke");
      }
      return { body: { threads: [rows[0], rows[1]], total: 3, next: "more" } };
    });
    renderAt("/");
    const list = await screen.findByRole("region", { name: "Thread list" });
    await within(list).findByRole("heading", { level: 2, name: /Second/ });
    await openFromList("Second");
    api.on("GET", `${threadPath(42)}/neighbors`, { body: { below: rows[2] } });
    fireEvent.click(within(threadPane()).getByRole("button", { name: "Thread below" }));
    await waitFor(() => expect(titleOf(threadHeading())).toBe("Third"));
    await waitFor(() => expect(more).toBe(1));
    for (let tick = 0; tick < 5; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(more).toBe(1);
  });

  it("loads again a session that missed a reload far from the screen, to bring a thread new in it into view", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      const older = threadSummary({ id: 44, title: "Aside", session: "side", unread: 0 });
      const newer = threadSummary({ id: 45, title: "Arrived", session: "side", unread: 0 });
      const threads = [rows[0], rows[1], older];
      serve([...threads, newer]);
      api.on("GET", "/threads", listReply(threads));
      renderAt("/?group=session");
      const list = await screen.findByRole("region", { name: "Thread list" });
      const place = (session: string) =>
        list.querySelector(`.session-threads[data-session="builder/${session}"]`) as Element;
      await waitFor(() => expect(place("side")).not.toBeNull());
      show(place("main"), place("side"));
      await within(list).findByRole("heading", { level: 3, name: /Aside/ });
      await openFromList("Second");
      // builder/side goes far from the screen, and a thread arrives in it,
      // which the list's next load marks it as having missed.
      hide(place("side"));
      threads.push(newer);
      const sideLoads = () =>
        listLoads().filter((call) => call.url.searchParams.get("session") === "builder/side");
      const before = sideLoads().length;
      const loads = listLoads().length;
      act(() => window.dispatchEvent(new Event(changeLanded)));
      await waitFor(() => expect(listLoads().length).toBeGreaterThan(loads));
      expect(sideLoads()).toHaveLength(before);
      api.on("GET", `${threadPath(42)}/neighbors`, { body: { below: newer } });
      fireEvent.click(within(threadPane()).getByRole("button", { name: "Thread below" }));
      await waitFor(() => expect(titleOf(threadHeading())).toBe("Arrived"));
      await waitFor(() => expect(sideLoads()).toHaveLength(before + 1));
      await waitFor(() => expect(scrolled).toContain(rowLink("Arrived").closest("li")));
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("has one level-one heading, the list's while no thread is open and the thread's while one is", async () => {
    await openList();
    expect(
      screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent),
    ).toEqual(["Threads"]);
    await openFromList("Second");
    expect(screen.getAllByRole("heading", { level: 1 })).toEqual([threadHeading()]);
  });

  it("marks the open thread's row current, and only it", async () => {
    await openList();
    await openFromList("Second");
    expect(rowLink("Second").getAttribute("aria-current")).toBe("page");
    expect(rowLink("First").getAttribute("aria-current")).toBeNull();
    await openFromList("First");
    expect(rowLink("First").getAttribute("aria-current")).toBe("page");
    expect(rowLink("Second").getAttribute("aria-current")).toBeNull();
  });

  it("marks the open thread's row current at a message's address too", async () => {
    serve();
    renderAt(`${threadPath(42)}.1`);
    await waitFor(() => expect(threadHeading().textContent).toMatch(/Second/));
    await waitFor(() => expect(rowLink("Second").getAttribute("aria-current")).toBe("page"));
    expect(rowLink("First").getAttribute("aria-current")).toBeNull();
  });

  it("moves focus to the thread's heading on opening it, the list first in the page", async () => {
    await openList();
    await openFromList("Second");
    expect(document.activeElement).toBe(threadHeading());
    expect(
      listPane().compareDocumentPosition(threadPane()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("lands on the thread's pane while the thread loads, and on its heading once it shows", async () => {
    await openList();
    const release = holdThread(rows[1]);
    fireEvent.click(rowLink("Second"));
    await waitFor(() => expect(window.location.pathname).toBe(threadPath(42)));
    expect(document.activeElement).toBe(threadPane());
    release();
    await waitFor(() => expect(titleOf(threadHeading())).toBe("Second"));
    expect(document.activeElement).toBe(threadHeading());
  });

  it("leaves focus where the operator put it while the thread loaded", async () => {
    await openList();
    const release = holdThread(rows[1]);
    fireEvent.click(rowLink("Second"));
    await waitFor(() => expect(document.activeElement).toBe(threadPane()));
    rowLink("Third").focus();
    release();
    await waitFor(() => expect(titleOf(threadHeading())).toBe("Second"));
    expect(document.activeElement).toBe(rowLink("Third"));
  });

  it("lands on the thread's heading once a load that failed is tried again from its pane", async () => {
    await openList();
    api.on("GET", threadPath(42), failure("internal", "the thread broke"));
    fireEvent.click(rowLink("Second"));
    const again = await within(threadPane()).findByRole("button", { name: "Try again" });
    again.focus();
    api.on("GET", threadPath(42), {
      body: threadAnswer(rows[1], [message(1, { text: "In Second" })]),
    });
    fireEvent.click(again);
    await waitFor(() => expect(titleOf(threadHeading())).toBe("Second"));
    expect(document.activeElement).toBe(threadHeading());
  });

  it("returns to the list with u, Escape and Back, focus on the row of the thread left", async () => {
    await openList();
    await openFromList("Second");
    press("u");
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(document.activeElement).toBe(rowLink("Second"));
    expect(noThread()).toBe(true);

    await openFromList("Third");
    press("Escape");
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(document.activeElement).toBe(rowLink("Third"));

    await openFromList("First");
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(document.activeElement).toBe(rowLink("First"));
  });

  it("returns to the list on the row of the thread left, not the first, once Ctrl+Enter sends", async () => {
    await openList();
    await openFromList("Third");
    api.on("POST", `${threadPath(43)}/messages`, written(2));
    fireEvent.change(textBox(), { target: { value: "Seen." } });
    fireEvent.keyDown(textBox(), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(document.activeElement).toBe(rowLink("Third"));
  });

  it("goes back from one thread to the one before, each at its own address", async () => {
    await openList();
    await openFromList("First");
    await openFromList("Second");
    window.history.back();
    await waitFor(() => expect(titleOf(threadHeading())).toBe("First"));
    expect(window.location.pathname).toBe(threadPath(41));
    expect(document.activeElement).toBe(threadHeading());
  });

  it("moves through the list with j and k from the open thread's row, opening nothing", async () => {
    await openList();
    await openFromList("Second");
    press("j");
    expect(document.activeElement).toBe(rowLink("Third"));
    press("k");
    press("k");
    expect(document.activeElement).toBe(rowLink("First"));
    expect(window.location.pathname).toBe(threadPath(42));
    press("o");
    await waitFor(() => expect(titleOf(threadHeading())).toBe("First"));
  });

  it("opens with o only the row holding focus, and nothing from the thread, leaving focus where it is", async () => {
    await openList();
    await openFromList("Second");
    const archiveAll = within(threadPane()).getByRole("button", { name: archiveAllName });
    archiveAll.focus();
    press("o");
    expect(document.activeElement).toBe(archiveAll);
    expect(window.location.pathname).toBe(threadPath(42));
    // From anywhere in a row, its checkbox too, o opens that row's thread.
    within(listPane())
      .getByRole("checkbox", { name: /^#43 Third/ })
      .focus();
    press("o");
    await waitFor(() => expect(titleOf(threadHeading())).toBe("Third"));
  });

  it("moves focus to the thread's heading on opening the thread already open, by o or by its row", async () => {
    await openList();
    await openFromList("Second");
    rowLink("Second").focus();
    press("o");
    expect(document.activeElement).toBe(threadHeading());
    rowLink("Second").focus();
    fireEvent.click(rowLink("Second"));
    expect(document.activeElement).toBe(threadHeading());
    expect(window.location.pathname).toBe(threadPath(42));
  });

  it("holds back the thread's own keys while focus is in the list", async () => {
    await openList();
    await openFromList("First");
    rowLink("Second").focus();
    press("e");
    press("u");
    expect(api.callsTo("POST", "/threads/actions")).toEqual([]);
    expect(window.location.pathname).toBe(threadPath(41));
    expect(document.activeElement).toBe(rowLink("Second"));
  });

  it("gives n to the pane that holds focus, the list's next thread needing you or the thread's, and else the thread's", async () => {
    await openList();
    await openFromList("First");
    // In the thread, n jumps within it, which has nothing unread.
    press("n");
    expect(document.activeElement).toBe(threadHeading());
    // In the list, it moves to the next row that needs the operator.
    rowLink("First").focus();
    press("n");
    expect(document.activeElement).toBe(rowLink("Third"));
    // In neither, as in the banner, the thread takes it.
    screen.getByRole("link", { name: "Agention" }).focus();
    press("n");
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Agention" }));
  });

  it("gives U to the pane that holds focus, marking unread the list's row or the thread", async () => {
    await openList();
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    api.on("POST", `${threadPath(41)}/unread`, {
      body: { participants: participants(1, 0) },
    });
    await openFromList("First");
    // In the list, the row's thread, through the list's actions.
    rowLink("Second").focus();
    press("U");
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(1));
    expect(api.callsTo("POST", "/threads/actions")[0]?.body).toEqual({
      action: "unread",
      threads: [{ thread_id: 42, through: rows[1].last_seq }],
    });
    expect(api.callsTo("POST", `${threadPath(41)}/unread`)).toEqual([]);
    // In the thread, the thread open, as Mark unread from here does.
    threadHeading().focus();
    press("U");
    await waitFor(() =>
      expect(api.callsTo("POST", `${threadPath(41)}/unread`).map((call) => call.body)).toEqual([
        { from: 1 },
      ]),
    );
    expect(api.callsTo("POST", "/threads/actions")).toHaveLength(1);
  });

  it("moves focus to the row in its place, or the last, once I takes a row out of a filtered list beside a thread", async () => {
    let listed: ThreadSummary[] = [...rows];
    serve();
    api.on("GET", "/threads", () => ({ body: { threads: listed, total: listed.length } }));
    api.on("POST", "/threads/actions", (call) => {
      const { threads: marked } = call.body as { threads: { thread_id: number }[] };
      listed = listed.filter((each) => !marked.some((one) => one.thread_id === each.id));
      return { body: { acted: [], declined: [], kept: [] } };
    });
    renderAt("/?unread=true");
    const list = await screen.findByRole("region", { name: "Thread list" });
    await within(list).findByRole("heading", { level: 2, name: /First/ });
    await openFromList("First");
    const gone = (title: string) =>
      within(listPane()).queryByRole("link", { name: new RegExp(`^#\\d+ ${title}`) }) === null;
    rowLink("Second").focus();
    press("I");
    await waitFor(() => expect(gone("Second")).toBe(true));
    await waitFor(() => expect(document.activeElement).toBe(rowLink("Third")));
    press("I");
    await waitFor(() => expect(gone("Third")).toBe(true));
    await waitFor(() => expect(document.activeElement).toBe(rowLink("First")));
  });

  it("moves focus to the row in its place though the list loads afresh, without the row, before the mark is done", async () => {
    let listed: ThreadSummary[] = [...rows];
    // What each load of the list waits for before it answers, in turn.
    const waits: Promise<void>[] = [];
    serve();
    api.on("GET", "/threads", async () => {
      await waits.shift();
      return { body: { threads: listed, total: listed.length } };
    });
    api.on("POST", "/threads/actions", (call) => {
      const { threads: marked } = call.body as { threads: { thread_id: number }[] };
      listed = listed.filter((each) => !marked.some((one) => one.thread_id === each.id));
      return { body: { acted: [], declined: [], kept: [] } };
    });
    renderAt("/?unread=true");
    const list = await screen.findByRole("region", { name: "Thread list" });
    await within(list).findByRole("heading", { level: 2, name: /First/ });
    await openFromList("First");
    // The load that the change landing starts answers at once, and the one
    // the mark waits for only once released.
    let release = () => {};
    waits.push(Promise.resolve(), new Promise<void>((resolve) => (release = resolve)));
    const loads = listLoads().length;
    rowLink("Second").focus();
    press("I");
    await waitFor(() => expect(listLoads().length).toBe(loads + 2));
    await waitFor(() =>
      expect(within(listPane()).queryByRole("link", { name: /^#\d+ Second/ })).toBeNull(),
    );
    expect(document.activeElement).not.toBe(threadHeading());
    release();
    await waitFor(() => expect(document.activeElement).toBe(rowLink("Third")));
  });

  it("marks the open thread read with I from the thread, as its own page does, leaving focus there", async () => {
    await openList();
    await openFromList("Third");
    threadHeading().focus();
    press("I");
    await waitFor(() =>
      expect(api.callsTo("POST", "/t/43/read").map((call) => call.body)).toEqual([{ through: 1 }]),
    );
    expect(api.callsTo("POST", "/threads/actions")).toEqual([]);
    await act(() => Promise.resolve());
    expect(document.activeElement).toBe(threadHeading());
  });

  it("narrows the list beside the thread by a grouped header's link, keeping the thread open", async () => {
    serve();
    const groups: ThreadGroups = {
      sessions: [
        {
          agent: "builder",
          session: "main",
          rollup: { threads: 3, unread: 1, blocked: false, archived: false },
          presence: { quiet: false },
          topics: [{ rollup: { threads: 3, unread: 1, blocked: false, archived: false } }],
        },
      ],
      truncated: false,
    };
    api.on("GET", "/threads", listReply(rows, { groups }));
    showAll();
    renderAt("/?group=session");
    const list = await screen.findByRole("region", { name: "Thread list" });
    await within(list).findByRole("heading", { level: 3, name: /First/ });
    fireEvent.click(rowLink("First"));
    await waitFor(() => expect(titleOf(threadHeading())).toBe("First"));
    const unread = within(listPane()).getByRole<HTMLAnchorElement>("link", {
      name: /^1 unread thread of /,
    });
    expect(unread.getAttribute("href")).toBe("/?unread=true&session=builder/main&group=session");
    fireEvent.click(unread);
    await waitFor(() =>
      expect(window.history.state).toEqual({
        from: "/?unread=true&session=builder/main&group=session",
      }),
    );
    expect(window.location.pathname).toBe(threadPath(41));
    expect(titleOf(threadHeading())).toBe("First");
    await waitFor(() => expect(listLoads().at(-1)?.url.searchParams.get("unread")).toBe("true"));
  });

  it("keeps the thread open when the list beside it changes, and returns to the list as changed", async () => {
    await openList();
    await openFromList("Second");
    fireEvent.change(within(listPane()).getByRole("combobox", { name: "Sort" }), {
      target: { value: "latest" },
    });
    await waitFor(() => expect(listLoads().at(-1)?.url.searchParams.get("sort")).toBe("latest"));
    expect(window.location.pathname).toBe(threadPath(42));
    expect(titleOf(threadHeading())).toBe("Second");
    press("u");
    await waitFor(() => expect(window.location.search).toBe("?sort=latest"));
    expect(window.location.pathname).toBe("/");
  });

  it("says on arrival what a thread that went back after sending sent, and is quiet once a thread opens", async () => {
    await openList();
    await openFromList("Second");
    // As the composer does on going back after sending.
    leaveNotice("Message sent.");
    press("u");
    await waitFor(() =>
      expect(within(listPane()).getByRole("status").textContent).toBe("Message sent."),
    );
    await openFromList("First");
    expect(within(listPane()).getByRole("status").textContent).toBe("");
  });

  it("records in a row's link the list it was opened from, beside a thread too", async () => {
    serve();
    renderAt("/?sort=latest");
    await within(await screen.findByRole("region", { name: "Thread list" })).findByRole("heading", {
      level: 2,
      name: /First/,
    });
    await openFromList("First");
    expect(window.history.state).toEqual({ from: "/?sort=latest" });
    await openFromList("Second");
    expect(window.history.state).toEqual({ from: "/?sort=latest" });
  });

  it("loads again once on returning to the list from a thread, not on moving between threads", async () => {
    await openList();
    await openFromList("First");
    await openFromList("Second");
    const loads = listLoads().length;
    press("u");
    await waitFor(() => expect(listLoads()).toHaveLength(loads + 1));
    expect(window.location.pathname).toBe("/");
  });

  it("returns to the list as it stands once a change that leaves the thread lands", async () => {
    window.localStorage.setItem(finishedChoice, "list");
    await openList();
    await openFromList("First");
    let land = () => {};
    api.on(
      "POST",
      "/threads/actions",
      () =>
        new Promise((resolve) => {
          land = () => resolve({ body: { acted: [{ thread_id: 41 }], declined: [], kept: [] } });
        }),
    );
    fireEvent.click(within(threadPane()).getByRole("button", { name: archiveAllName }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(1));
    // The list beside changes while the archive waits.
    fireEvent.change(within(listPane()).getByRole("combobox", { name: "Sort" }), {
      target: { value: "latest" },
    });
    await waitFor(() => expect(window.history.state).toEqual({ from: "/?sort=latest" }));
    land();
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(window.location.search).toBe("?sort=latest");
    expect(document.title).toMatch(/^Threads · /);
  });

  it("loads again as a change lands, as the thread beside it is read", async () => {
    await openList();
    await openFromList("First");
    const loads = listLoads().length;
    window.dispatchEvent(new Event(changeLanded));
    await waitFor(() => expect(listLoads().length).toBe(loads + 1));
  });

  it("ends a bar's action grouped only once the list's sessions reload, though a change landing meanwhile supersedes its load", async () => {
    showAll();
    serve();
    const reply = listReply(rows);
    api.on("GET", "/threads", reply);
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    renderAt("/?group=session");
    await waitFor(() => expect(rowLink("First")).toBeTruthy());
    await openFromList("First");
    // From here each load of the session's threads waits until released, or
    // until a newer load stops it.
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    api.on("GET", "/threads", async (call) => {
      if (call.url.searchParams.has("session")) {
        await released;
      }
      return reply(call);
    });
    const sessionLoads = () =>
      listLoads().filter((call) => call.url.searchParams.has("session")).length;
    const before = sessionLoads();
    // The mark's change landing loads the list, and the mark loads it again.
    fireEvent.click(within(listPane()).getByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(sessionLoads()).toBe(before + 2));
    // Another change landing supersedes the mark's load, whose roll-ups
    // have answered, before its session has.
    window.dispatchEvent(new Event(changeLanded));
    await waitFor(() => expect(sessionLoads()).toBe(before + 3));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const status = within(listPane()).getByRole("status");
    expect(status.textContent).toBe("");
    release();
    await waitFor(() => expect(status.textContent).not.toBe(""));
  });

  it("keeps the list as set going back from thread to thread, neither changing nor remounting it", async () => {
    await openList();
    await openFromList("First");
    await openFromList("Second");
    fireEvent.change(within(listPane()).getByRole("combobox", { name: "Sort" }), {
      target: { value: "latest" },
    });
    await waitFor(() => expect(listLoads().at(-1)?.url.searchParams.get("sort")).toBe("latest"));
    const list = listPane().querySelector("ul.threads");
    const loads = listLoads().length;
    window.history.back();
    await waitFor(() => expect(titleOf(threadHeading())).toBe("First"));
    expect(
      within(listPane()).getByRole<HTMLSelectElement>("combobox", { name: "Sort" }).value,
    ).toBe("latest");
    expect(listPane().querySelector("ul.threads")).toBe(list);
    expect(listLoads()).toHaveLength(loads);
    // The entry gone back to returns to the list as set, as u does.
    expect(window.history.state).toMatchObject({ from: "/?sort=latest" });
    press("u");
    await waitFor(() => expect(window.location.search).toBe("?sort=latest"));
  });

  it("keeps the list as set going back onto the list's own entry, with no thread open", async () => {
    await openList();
    await openFromList("First");
    fireEvent.change(within(listPane()).getByRole("combobox", { name: "Sort" }), {
      target: { value: "latest" },
    });
    await waitFor(() => expect(listLoads().at(-1)?.url.searchParams.get("sort")).toBe("latest"));
    const list = listPane().querySelector("ul.threads");
    window.history.back();
    await waitFor(() => expect(noThread()).toBe(true));
    expect(window.location.pathname + window.location.search).toBe("/?sort=latest");
    expect(listPane().querySelector("ul.threads")).toBe(list);
  });

  it("gives focus to the page's heading when the row that has it goes with its list, as another list's address shows another", async () => {
    await openList();
    press("j");
    press("j");
    expect(document.activeElement).toBe(rowLink("Second"));
    act(() => navigate("/?sort=latest"));
    await waitFor(() => expect(rowLink("Second")).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Threads" }));
  });

  it("passes focus to the row in its place when the row that has it goes, as an archived thread's does", async () => {
    await openList();
    await openFromList("Second");
    press("u");
    await waitFor(() => expect(document.activeElement).toBe(rowLink("Second")));
    api.on("GET", "/threads", { body: { threads: [rows[0], rows[2]], total: 2 } });
    window.dispatchEvent(new Event(changeLanded));
    await waitFor(() =>
      expect(within(listPane()).queryByRole("link", { name: /Second/ })).toBeNull(),
    );
    expect(document.activeElement).toBe(rowLink("Third"));
  });
});

describe("across the breakpoint", () => {
  it("keeps the thread open as it is, its composer and focus, while the list comes and goes", async () => {
    await openList();
    await openFromList("Second");
    const box = textBox();
    fireEvent.change(box, { target: { value: "Half typed" } });
    box.focus();
    resize(false);
    expect(screen.queryByRole("region", { name: "Thread list" })).toBeNull();
    expect(textBox()).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(document.title).toMatch(/^#42 Second · /);
    resize(true);
    expect(textBox()).toBe(box);
    expect(box.value).toBe("Half typed");
    expect(document.activeElement).toBe(box);
    expect(await within(listPane()).findAllByRole("heading", { level: 2 })).toHaveLength(3);
    // The list come back leaves the page named after the thread.
    expect(document.title).toMatch(/^#42 Second · /);
  });

  it("moves focus to the thread when the list that held it goes", async () => {
    await openList();
    await openFromList("Second");
    listPane().focus();
    resize(false);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    expect(titleOf(screen.getByRole("heading", { level: 1 }))).toBe("Second");
  });

  it("moves focus to the thread's heading when its own pane held it and stops being one", async () => {
    await openList();
    await openFromList("Second");
    threadPane().focus();
    resize(false);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });
});

describe("one at a time, below a desktop's width", () => {
  it("mounts the list hidden behind a thread opened at its address, asking nothing for it until it shows", async () => {
    resize(false);
    serve();
    // The thread returns to a list filtered by a tag, whose name the list
    // reads from the operator's groups and tags.
    renderAt(threadPath(42), { from: "/?tag=release" });
    await waitFor(() => expect(titleOf(screen.getByRole("heading", { level: 1 }))).toBe("Second"));
    expect(listLoads()).toHaveLength(0);
    expect(api.callsTo("GET", "/saved-views")).toHaveLength(0);
    expect(api.callsTo("GET", "/groups-and-tags")).toHaveLength(0);
    press("u");
    await waitFor(() => expect(api.callsTo("GET", "/groups-and-tags").length).toBeGreaterThan(0));
    expect(listLoads().length).toBeGreaterThan(0);
    expect(api.callsTo("GET", "/saved-views").length).toBeGreaterThan(0);
  });

  it("shows the thread alone, the list hidden and still, and the list again on going back, focus on the row left", async () => {
    resize(false);
    serve();
    renderAt("/");
    await screen.findByRole("heading", { level: 2, name: /First/ });
    const second = screen.getByRole("link", { name: /^#42 Second/ });
    fireEvent.click(second);
    await waitFor(() => expect(titleOf(screen.getByRole("heading", { level: 1 }))).toBe("Second"));
    expect(screen.queryByRole("region", { name: "Thread list" })).toBeNull();
    expect(screen.queryByRole("heading", { level: 2, name: /First/ })).toBeNull();
    // Hidden, the list is still mounted, and neither it nor its saved views
    // refresh.
    expect(second.isConnected).toBe(true);
    expect(second.closest("[hidden]")).not.toBeNull();
    const loads = listLoads().length;
    const savedLoads = api.callsTo("GET", "/saved-views").length;
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(listLoads()).toHaveLength(loads);
    expect(api.callsTo("GET", "/saved-views")).toHaveLength(savedLoads);
    press("u");
    await waitFor(() => expect(document.activeElement).toBe(second));
    expect(second.closest("[hidden]")).toBeNull();
    // Shown again, the list loads again.
    await waitFor(() => expect(listLoads()).toHaveLength(loads + 1));
  });

  it("drops a search still being typed as a row opens its thread in the list's place, the thread going back to the list left", async () => {
    resize(false);
    serve();
    renderAt("/");
    await screen.findByRole("heading", { level: 2, name: /First/ });
    fireEvent.click(screen.getByRole("button", { name: /^Search/ }));
    const box = screen.getByRole<HTMLInputElement>("searchbox", { name: "Search threads" });
    fireEvent.change(box, { target: { value: "Second" } });
    fireEvent.click(screen.getByRole("link", { name: /^#42 Second/ }));
    await waitFor(() => expect(titleOf(screen.getByRole("heading", { level: 1 }))).toBe("Second"));
    const loads = listLoads().length;
    await act(() => new Promise((resolve) => setTimeout(resolve, searchPause + 100)));
    expect(window.history.state).toMatchObject({ from: "/?sort=priority" });
    expect(box.value).toBe("");
    press("u");
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(window.location.search).toBe("?sort=priority");
    expect(
      listLoads()
        .slice(loads)
        .map((call) => call.url.searchParams.get("search")),
    ).not.toContain("Second");
  });

  it("opens a thread alone, focus on the page's content while it loads and on its heading once it shows", async () => {
    resize(false);
    serve();
    renderAt("/");
    await screen.findByRole("heading", { level: 2, name: /First/ });
    const release = holdThread(rows[1]);
    fireEvent.click(screen.getByRole("link", { name: /^#42 Second/ }));
    await waitFor(() => expect(window.location.pathname).toBe(threadPath(42)));
    expect(document.activeElement).toBe(screen.getByRole("main"));
    release();
    await waitFor(() => expect(titleOf(screen.getByRole("heading", { level: 1 }))).toBe("Second"));
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("leaves focus where the operator put it while a thread alone loaded", async () => {
    resize(false);
    serve();
    renderAt("/");
    await screen.findByRole("heading", { level: 2, name: /First/ });
    const release = holdThread(rows[1]);
    fireEvent.click(screen.getByRole("link", { name: /^#42 Second/ }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
    const brand = screen.getByRole("link", { name: "Agention" });
    brand.focus();
    release();
    await waitFor(() => expect(titleOf(screen.getByRole("heading", { level: 1 }))).toBe("Second"));
    expect(document.activeElement).toBe(brand);
  });

  it("leaves focus on a list control chosen once the window widened while a thread loaded", async () => {
    resize(false);
    serve();
    renderAt("/");
    await screen.findByRole("heading", { level: 2, name: /First/ });
    const release = holdThread(rows[1]);
    fireEvent.click(screen.getByRole("link", { name: /^#42 Second/ }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
    resize(true);
    const row = await screen.findByRole("link", { name: /^#43 Third/ });
    row.focus();
    release();
    await waitFor(() => expect(titleOf(screen.getByRole("heading", { level: 1 }))).toBe("Second"));
    expect(document.activeElement).toBe(row);
  });

  it("opens the thread above alone, focus on its heading", async () => {
    resize(false);
    serve();
    renderAt(threadPath(42));
    await waitFor(() => expect(titleOf(screen.getByRole("heading", { level: 1 }))).toBe("Second"));
    api.on("GET", `${threadPath(42)}/neighbors`, { body: { above: rows[0], below: rows[2] } });
    fireEvent.click(screen.getByRole("button", { name: "Thread above" }));
    await waitFor(() => expect(titleOf(screen.getByRole("heading", { level: 1 }))).toBe("First"));
    expect(screen.queryByRole("region", { name: "Thread list" })).toBeNull();
    // As on opening a thread from the list.
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("passes focus to the row in its place when the row that has it goes, and to the last row past the end", async () => {
    resize(false);
    serve();
    renderAt("/");
    await screen.findByRole("heading", { level: 2, name: /First/ });
    press("j");
    press("j");
    const second = screen.getByRole("link", { name: /^#42 Second/ });
    expect(document.activeElement).toBe(second);
    api.on("GET", "/threads", { body: { threads: [rows[0], rows[2]], total: 2 } });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(second.isConnected).toBe(false));
    const third = screen.getByRole("link", { name: /^#43 Third/ });
    expect(document.activeElement).toBe(third);
    api.on("GET", "/threads", { body: { threads: [rows[0]], total: 1 } });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(third.isConnected).toBe(false));
    expect(document.activeElement).toBe(screen.getByRole("link", { name: /^#41 First/ }));
  });
});
