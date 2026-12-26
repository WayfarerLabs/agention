import type { ThreadActionResult, ThreadSummary } from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  csrf,
  FakeApi,
  failure,
  message,
  renderAt,
  settle,
  threadAnswer,
  threadSummary,
  titled,
} from "../../test-support.tsx";
import { longPress } from "./selection.tsx";

let api: FakeApi;
let threads: ThreadSummary[];
let total: number;
// The list's as_of, which each answer of the list carries.
let asOf: string;

// Threads 41 to 43, as though other sessions' threads came first.
const first = threadSummary({ id: 41, title: "Choose a database", last_seq: 3 });
const second = threadSummary({
  id: 42,
  title: "Pick a port",
  last_seq: 5,
  open_asks: {
    asks: [
      { number: 1, seq: 4 },
      { number: 2, seq: 5 },
    ],
    count: 2,
    blocking: false,
    overdue: false,
  },
  status: "open",
});
const third = threadSummary({ id: 43, title: "Ship it", unread: 0, last_seq: 2 });

const done: ThreadActionResult = { acted: [], declined: [], kept: [] };

beforeEach(() => {
  api = new FakeApi();
  threads = [first, second, third];
  total = 3;
  asOf = "as-of-1";
  api.on("GET", "/threads", () => ({ body: { threads, total, as_of: asOf } }));
  api.on("POST", "/threads/actions", { body: done });
  api.on("POST", "/threads/actions/matching", { body: done });
  // A thread a row opens.
  for (const thread of threads) {
    api.on("GET", `/t/${thread.id}`, {
      body: threadAnswer(thread, [message(1)]),
    });
  }
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
});

// onTouch makes the device's primary pointer a finger.
function onTouch() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    matches: query === "(pointer: coarse)",
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

// The link of the row headed by a title.
const shown = (title: string) =>
  screen.getByRole("heading", { name: titled(title) }).closest("a") as HTMLAnchorElement;
const checkbox = (title: string) =>
  screen.getByRole<HTMLInputElement>("checkbox", { name: titled(title) });
const rowCheckboxes = () =>
  screen
    .queryAllByRole<HTMLInputElement>("checkbox")
    .filter((box) => box.classList.contains("row-select"));
const selectAll = () =>
  screen.getByRole<HTMLInputElement>("checkbox", { name: /^\d+ threads?, select all$/ });
// The selection's actions in the bar at the list's foot, a group named by
// how many are selected.
const selected = () => screen.queryByRole("group", { name: / selected$/ });
const action = (name: string) =>
  within(screen.getByRole("group", { name: / selected$/ })).getByRole<HTMLButtonElement>("button", {
    name,
  });
const actionCalls = () => api.callsTo("POST", "/threads/actions");
// The button confirming an open question.
const confirmation = () =>
  within(document.querySelector(".bar-confirm") as HTMLElement).getAllByRole<HTMLButtonElement>(
    "button",
  )[0] as HTMLButtonElement;
const said = () => waitFor(() => expect(screen.getByRole("status").textContent).not.toBe(""));
const through = (thread: ThreadSummary) => ({ thread_id: thread.id, through: thread.last_seq });

// press holds a finger on an element for as long as a press takes, then
// lifts it.
async function press(element: Element) {
  fireEvent.pointerDown(element, { pointerType: "touch", isPrimary: true });
  await new Promise((resolve) => setTimeout(resolve, longPress + 50));
  fireEvent.pointerUp(element, { pointerType: "touch", isPrimary: true });
}

// withEntry shows the list with Ship it naming one pull request, and gives
// that pull request's entry on its row.
async function withEntry(): Promise<HTMLElement> {
  threads = [
    first,
    threadSummary({
      ...third,
      links: {
        pull_requests: 1,
        branches: 0,
        pull_request: { repo: "acme/agention", number: 135 },
      },
    }),
  ];
  total = 2;
  renderAt("/?unread=true");
  await screen.findByText("Ship it");
  return screen.getByRole("link", { name: "Threads naming acme/agention#135" });
}

describe("the bar at the list's foot", () => {
  const bar = () => screen.getByRole("region", { name: "List actions" });
  const names = (within_: HTMLElement) =>
    within(within_)
      .getAllByRole("button")
      .map((each) => each.getAttribute("aria-label") ?? each.textContent);

  it("acts on every thread loaded while none is selected, and on those selected while any are, the same bar staying", async () => {
    renderAt("/");
    await screen.findByText("Choose a database");
    const shownBar = bar();
    const loaded = within(shownBar).getByRole("group", { name: "Threads shown" });
    expect(names(loaded)).toEqual(["Archive all read", "Mark all read"]);
    // It is the last of the list's body, after its rows, so it never stands
    // over the last of them.
    const rows = document.querySelector("ul.threads");
    expect(rows?.compareDocumentPosition(shownBar)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(shownBar.parentElement?.lastElementChild).toBe(shownBar);
    // Selecting changes what it holds, and leaves focus where it was.
    checkbox("Pick a port").focus();
    fireEvent.click(checkbox("Pick a port"));
    expect(document.activeElement).toBe(checkbox("Pick a port"));
    expect(bar()).toBe(shownBar);
    expect(shownBar.contains(selected())).toBe(true);
    expect(within(shownBar).queryByRole("group", { name: "Threads shown" })).toBeNull();
    // Clear leads, then every action, Decline among them; each short label
    // is a part of its full name.
    expect(names(selected() as HTMLElement)).toEqual([
      "Clear selection",
      "Mark read",
      "Mark unread",
      "Mark read and archive",
      "Decline, mark read and archive",
    ]);
    for (const button of within(selected() as HTMLElement).getAllByRole("button")) {
      const label = button.querySelector(".bar-label")?.textContent?.toLowerCase() ?? "";
      expect(label).not.toBe("");
      expect(button.getAttribute("aria-label")?.toLowerCase()).toContain(label);
    }
    fireEvent.click(action("Clear selection"));
    expect(selected()).toBeNull();
    expect(bar()).toBe(shownBar);
    expect(within(shownBar).getByRole("group", { name: "Threads shown" })).toBeTruthy();
  });

  it("asks again, rather than acting, once a stale action is pinned afresh, and not past what one action takes", async () => {
    total = 500;
    let refusals = 0;
    api.on("POST", "/threads/actions/matching", () => {
      refusals += 1;
      // A thread came to match since the list was read, and then another.
      total += 1;
      asOf = `as-of-${refusals + 1}`;
      return failure("stale", "the filters keep more threads than expected", {
        field: "expected",
      });
    });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    // Pinned afresh to 501, more than one action takes: it neither acts nor
    // asks, and the bar leaves only Clear.
    await screen.findByRole("group", { name: "501 selected" });
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(refusals).toBe(1);
    const disabled = within(selected() as HTMLElement)
      .getAllByRole<HTMLButtonElement>("button")
      .map((each) => each.disabled);
    expect(disabled).toEqual([false, true, true, true, true]);
    // The header checkbox, checked, still clears it.
    expect(selectAll().checked).toBe(true);
    expect(selectAll().getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(selectAll());
    expect(selected()).toBeNull();
    expect(selectAll().getAttribute("aria-disabled")).toBe("true");
  });
});

describe("focus and the bar's one action", () => {
  const listBar = () => screen.getByRole("region", { name: "List actions" });
  const bulk = (name: string) => within(listBar()).getByRole<HTMLButtonElement>("button", { name });
  // holdAll holds the answers to actions on named threads until released.
  function holdAll() {
    let release = () => {};
    api.on(
      "POST",
      "/threads/actions",
      () => new Promise((resolve) => (release = () => resolve({ body: done }))),
    );
    return () => release();
  }

  it("returns focus to the action pressed once, and leaves it where it is moved after", async () => {
    // A read thread holding no ask, which the list keeps showing, so Archive
    // all read can act again once it is done.
    threads = [first, third];
    renderAt("/");
    await screen.findByText("Ship it");
    bulk("Archive all read").focus();
    fireEvent.click(bulk("Archive all read"));
    await said();
    await waitFor(() => expect(bulk("Archive all read").disabled).toBe(false));
    expect(document.activeElement).toBe(bulk("Archive all read"));
    // Moved within the bar, or off everything, focus stays as the list
    // refreshes.
    for (const moveTo of [
      () => bulk("Mark all read").focus(),
      () => bulk("Mark all read").blur(),
    ]) {
      moveTo();
      const before = document.activeElement;
      const loads = api.callsTo("GET", "/threads").length;
      fireEvent.focus(window);
      await waitFor(() => expect(api.callsTo("GET", "/threads").length).toBeGreaterThan(loads));
      await screen.findByText("Ship it");
      expect(document.activeElement).toBe(before);
    }
  });

  it("on a touch screen, moves focus that an action left to Select all without scrolling", async () => {
    onTouch();
    api.on("POST", "/threads/actions", () => {
      threads = threads.map((thread) => ({ ...thread, unread: 0 }));
      return { body: done };
    });
    renderAt("/");
    await screen.findByText("Ship it");
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    bulk("Mark all read").focus();
    fireEvent.click(bulk("Mark all read"));
    await waitFor(() => expect(bulk("Mark all read").disabled).toBe(true));
    const selectAll = screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ });
    await waitFor(() => expect(document.activeElement).toBe(selectAll));
    const onSelectAll = focus.mock.contexts.flatMap((context, index) =>
      context === selectAll ? [focus.mock.calls[index]] : [],
    );
    expect(onSelectAll).toEqual([[{ preventScroll: true }]]);
  });

  it("returns focus to the action that failed while the selection stays, asked first or not", async () => {
    api.on("POST", "/threads/actions", { status: 502, text: "<h1>Bad gateway</h1>" });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Pick a port") }));
    action("Mark read").focus();
    fireEvent.click(action("Mark read"));
    // As a browser does once the button pressed is disabled.
    action("Mark read").blur();
    await within(listBar()).findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(action("Mark read")));
    const decline = "Decline, mark read and archive";
    fireEvent.click(action(decline));
    fireEvent.click(screen.getByRole("button", { name: decline }));
    await waitFor(() => expect(action(decline).disabled).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(action(decline)));
  });

  it("leaves focus where the operator put it while an action was under way", async () => {
    const release = holdAll();
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Ship it") }));
    action("Mark read").focus();
    fireEvent.click(action("Mark read"));
    shown("Choose a database").focus();
    release();
    await said();
    await waitFor(() => expect(selected()).toBeNull());
    expect(document.activeElement).toBe(shown("Choose a database"));
  });

  // holdLists holds the answers to the list's loads while held, until
  // released.
  function holdLists() {
    let held = false;
    const waiting: (() => void)[] = [];
    const answer = () => ({ body: { threads, total, as_of: asOf } });
    api.on("GET", "/threads", () =>
      held ? new Promise((resolve) => waiting.push(() => resolve(answer()))) : answer(),
    );
    return {
      hold: () => {
        held = true;
      },
      release: () => {
        held = false;
        for (const each of waiting.splice(0)) {
          each();
        }
      },
    };
  }

  it("moves focus to the page's heading when an action empties the list", async () => {
    threads = [third];
    api.on("POST", "/threads/actions", () => {
      threads = [];
      return { body: done };
    });
    renderAt("/");
    await screen.findByText("Ship it");
    bulk("Archive all read").focus();
    fireEvent.click(bulk("Archive all read"));
    // As a browser does once the button pressed is disabled.
    bulk("Archive all read").blur();
    await screen.findByText("No threads to show.");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })),
    );
  });

  it("keeps both buttons disabled until the list has loaded afresh after the action", async () => {
    const lists = holdLists();
    api.on("POST", "/threads/actions", () => {
      lists.hold();
      return { body: done };
    });
    renderAt("/");
    await screen.findByText("Ship it");
    const loads = api.callsTo("GET", "/threads").length;
    fireEvent.click(bulk("Mark all read"));
    await waitFor(() => expect(api.callsTo("GET", "/threads").length).toBeGreaterThan(loads));
    expect([bulk("Archive all read").disabled, bulk("Mark all read").disabled]).toEqual([
      true,
      true,
    ]);
    lists.release();
    await waitFor(() => expect(bulk("Mark all read").disabled).toBe(false));
  });

  it("keeps the selection and its actions held until the list has loaded afresh after one", async () => {
    const lists = holdLists();
    api.on("POST", "/threads/actions", () => {
      lists.hold();
      threads = [first, second];
      return { body: { ...done, acted: [through(third)] } };
    });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Ship it") }));
    const loads = api.callsTo("GET", "/threads").length;
    fireEvent.click(action("Mark read and archive"));
    await waitFor(() => expect(api.callsTo("GET", "/threads").length).toBeGreaterThan(loads));
    expect(selected()).not.toBeNull();
    expect(action("Mark read and archive").disabled).toBe(true);
    lists.release();
    // Then the selection clears over the list as it now stands.
    await waitFor(() => expect(selected()).toBeNull());
    expect(screen.queryByText("Ship it")).toBeNull();
    expect(bulk("Mark all read").disabled).toBe(false);
  });

  it("leaves focus on a row it was moved to during the action, though the row then goes", async () => {
    const release = holdAll();
    renderAt("/");
    await screen.findByText("Ship it");
    bulk("Archive all read").focus();
    fireEvent.click(bulk("Archive all read"));
    shown("Ship it").focus();
    threads = [first, second];
    release();
    await waitFor(() => expect(screen.queryByText("Ship it")).toBeNull());
    await waitFor(() => expect(bulk("Archive all read").disabled).toBe(true));
    expect(document.activeElement).not.toBe(bulk("Archive all read"));
    expect(document.activeElement).not.toBe(bulk("Mark all read"));
  });

  it("leaves focus elsewhere in the list where it was moved during the action", async () => {
    const release = holdAll();
    renderAt("/");
    await screen.findByText("Ship it");
    bulk("Mark all read").focus();
    fireEvent.click(bulk("Mark all read"));
    const filters = screen.getByRole("button", { name: /^Filters/ });
    filters.focus();
    release();
    await said();
    await waitFor(() => expect(bulk("Mark all read").disabled).toBe(false));
    expect(document.activeElement).toBe(filters);
  });

  it("names the action that failed, and shows a failure that lands after the bar changed state", async () => {
    let fail = () => {};
    api.on(
      "POST",
      "/threads/actions",
      () =>
        new Promise(
          (resolve) => (fail = () => resolve({ status: 502, text: "<h1>Bad gateway</h1>" })),
        ),
    );
    renderAt("/");
    await screen.findByText("Ship it");
    const name = bulk("Mark all read").textContent ?? "";
    fireEvent.click(bulk("Mark all read"));
    fireEvent.click(checkbox("Ship it"));
    fail();
    // It shows above the selection's actions, naming the action of the
    // other state.
    const alert = await within(listBar()).findByRole("alert");
    expect(alert.textContent).toContain(name);
    expect(selected()).not.toBeNull();
    // It stays as the bar changes state again, until another action starts.
    fireEvent.click(action("Clear selection"));
    expect(within(listBar()).getByRole("alert")).toBe(alert);
    fireEvent.click(bulk("Mark all read"));
    await waitFor(() => expect(within(listBar()).queryByRole("alert")).toBeNull());
    fail();
    await within(listBar()).findByRole("alert");
  });

  it.each(["shown", "selected"])(
    "loads the list afresh after an action on the threads %s fails, since the server may have acted",
    async (state) => {
      api.on("POST", "/threads/actions", () => {
        threads = [first, second];
        return { status: 502, text: "<h1>Bad gateway</h1>" };
      });
      renderAt("/");
      await screen.findByText("Ship it");
      if (state === "shown") {
        fireEvent.click(bulk("Mark all read"));
      } else {
        fireEvent.click(checkbox("Ship it"));
        fireEvent.click(action("Mark read"));
      }
      await within(listBar()).findByRole("alert");
      await waitFor(() => expect(screen.queryByText("Ship it")).toBeNull());
    },
  );

  it("starts no action in one state while one started in the other is under way", async () => {
    const release = holdAll();
    renderAt("/");
    await screen.findByText("Ship it");
    fireEvent.click(bulk("Mark all read"));
    fireEvent.click(checkbox("Ship it"));
    for (const each of within(selected() as HTMLElement).getAllByRole<HTMLButtonElement>(
      "button",
    )) {
      expect(each.disabled).toBe(each.getAttribute("aria-label") !== "Clear selection");
    }
    release();
    await said();
    await waitFor(() => expect(action("Mark read").disabled).toBe(false));
    const releaseAgain = holdAll();
    fireEvent.click(action("Mark read"));
    fireEvent.click(action("Clear selection"));
    expect(bulk("Mark all read").disabled).toBe(true);
    expect(bulk("Archive all read").disabled).toBe(true);
    releaseAgain();
    await said();
  });
});

describe("selecting with a mouse", () => {
  it("gives each row a checkbox named by its heading, and shows the selection's actions once one is checked", async () => {
    renderAt("/");
    await screen.findByText("Choose a database");
    expect(rowCheckboxes()).toHaveLength(3);
    expect(selected()).toBeNull();
    fireEvent.click(checkbox("Pick a port"));
    expect(checkbox("Pick a port").checked).toBe(true);
    expect(selected()).not.toBeNull();
    // The bar at the list's foot acting on every thread loaded gives way to
    // the selection's actions, in its place.
    expect(screen.queryByRole("group", { name: "Threads shown" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive all read" })).toBeNull();
    // A row's link still opens its thread.
    fireEvent.click(shown("Choose a database"));
    expect(window.location.pathname).toBe("/t/41");
  });

  it("marks the threads selected read through the latest message each showed", async () => {
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Choose a database") }));
    fireEvent.click(checkbox("Ship it"));
    action("Mark read").focus();
    fireEvent.click(action("Mark read"));
    await said();
    expect(actionCalls()).toHaveLength(1);
    expect(actionCalls()[0]?.headers["x-csrf-token"]).toBe(csrf);
    expect(actionCalls()[0]?.body).toEqual({
      action: "read",
      threads: [through(first), through(third)],
    });
    // Done, the selection clears, and focus the action left in the bar
    // moves to the header checkbox.
    await waitFor(() => expect(selected()).toBeNull());
    expect(checkbox("Choose a database").checked).toBe(false);
    expect(document.activeElement).toBe(selectAll());
  });

  it.each([
    ["Mark unread", "unread"],
    ["Mark read and archive", "read_and_archive"],
  ])("%s acts at once", async (name, chosen) => {
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Ship it") }));
    fireEvent.click(action(name));
    await said();
    expect(actionCalls()[0]?.body).toEqual({ action: chosen, threads: [through(third)] });
  });

  it("declines only once confirmed, and offers declining only while a thread selected has an open ask", async () => {
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Ship it") }));
    const decline = "Decline, mark read and archive";
    // Without an ask open in what is selected it stays in its place,
    // disabled.
    expect(action(decline).disabled).toBe(true);
    fireEvent.click(checkbox("Pick a port"));
    expect(action(decline).disabled).toBe(false);
    fireEvent.click(action(decline));
    // It asks first, and Cancel sends nothing, returning focus to the action.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(actionCalls()).toHaveLength(0);
    expect(document.activeElement).toBe(action(decline));
    fireEvent.click(action(decline));
    fireEvent.click(screen.getByRole("button", { name: decline }));
    await said();
    expect(actionCalls()[0]?.body).toEqual({
      action: "decline_read_and_archive",
      threads: [through(second), through(third)],
    });
  });

  it("selects the whole list from the header checkbox, and acts on every thread that matches while it holds threads not loaded", async () => {
    total = 40;
    renderAt("/?agent=builder&unread=true");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    expect(selectAll().checked).toBe(true);
    expect(rowCheckboxes().every((box) => box.checked)).toBe(true);
    expect(screen.getByRole("group", { name: "40 selected" })).toBeTruthy();
    // Acting on all of them asks first, then sends the list's filters.
    fireEvent.click(action("Mark read"));
    expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await said();
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toEqual({
      action: "read",
      filters: expect.objectContaining({ agent: ["builder"], unread: true }),
      as_of: "as-of-1",
      expected: 40,
    });
    expect(actionCalls()).toHaveLength(0);
  });

  it("keeps the header checkbox to the selection: mixed while some are selected, selecting all from mixed or empty, and clearing from checked", async () => {
    renderAt("/");
    await screen.findByText("Choose a database");
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([false, false]);
    fireEvent.click(checkbox("Ship it"));
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([false, true]);
    fireEvent.click(selectAll());
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([true, false]);
    expect(rowCheckboxes().every((box) => box.checked)).toBe(true);
    fireEvent.click(selectAll());
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([false, false]);
    expect(selected()).toBeNull();
    // Every thread picked one by one checks it too.
    for (const title of ["Choose a database", "Pick a port", "Ship it"]) {
      fireEvent.click(checkbox(title));
    }
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([true, false]);
    // Unselecting every thread of the whole list leaves nothing selected.
    fireEvent.click(selectAll());
    fireEvent.click(selectAll());
    for (const title of ["Choose a database", "Pick a port", "Ship it"]) {
      fireEvent.click(checkbox(title));
    }
    expect(selected()).toBeNull();
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([false, false]);
  });

  it("acts on the whole list through every thread that matches, asking first, though every thread is loaded", async () => {
    renderAt("/");
    await screen.findByText("Choose a database");
    fireEvent.click(selectAll());
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    fireEvent.click(checkbox("Pick a port"));
    fireEvent.click(action("Mark read"));
    expect(api.callsTo("POST", "/threads/actions/matching")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await said();
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toMatchObject({
      as_of: "as-of-1",
      expected: 3,
      except: [{ thread_id: second.id }],
    });
    expect(actionCalls()).toEqual([]);
  });

  it("keeps a thread unselected from the whole list as the list loads it no more, and sends it as excepted", async () => {
    total = 40;
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    fireEvent.click(checkbox("Ship it"));
    // Loaded afresh, the page no longer reaches it.
    threads = [first, second];
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText("Ship it")).toBeNull());
    expect(screen.getByRole("group", { name: "39 selected" })).toBeTruthy();
    expect(selectAll().indeterminate).toBe(true);
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await said();
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toMatchObject({
      expected: 40,
      except: [{ thread_id: third.id }],
    });
  });

  it("neither draws checked nor counts a thread arriving after the whole list was selected, and acts as of the list selected", async () => {
    total = 40;
    // The list marks the thread started since the as_of a load names, and
    // counts it.
    api.on("GET", "/threads", (call) => {
      const marking = call.url.searchParams.has("started_since");
      return {
        body: {
          threads: threads.map((thread) =>
            marking && thread.id === 44 ? { ...thread, started_since: true } : thread,
          ),
          total,
          as_of: asOf,
          ...(marking
            ? { started_since_count: threads.filter((thread) => thread.id === 44).length }
            : {}),
        },
      };
    });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    const arrived = threadSummary({ id: 44, title: "Arrived since", last_seq: 1 });
    threads = [arrived, first, second, third];
    total = 41;
    asOf = "as-of-2";
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    fireEvent.focus(window);
    await screen.findByText("Arrived since");
    expect(api.callsTo("GET", "/threads").at(-1)?.url.searchParams.get("started_since")).toBe(
      "as-of-1",
    );
    expect(checkbox("Arrived since").checked).toBe(false);
    expect(checkbox("Arrived since").disabled).toBe(true);
    expect(checkbox("Choose a database").checked).toBe(true);
    // Its row cannot be selected into the whole list as it stood.
    fireEvent.click(checkbox("Arrived since"));
    expect(screen.getByRole("group", { name: "40 selected" })).toBeTruthy();
    // The list holds more than the selection now.
    expect(selectAll().indeterminate).toBe(true);
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await said();
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toMatchObject({
      as_of: "as-of-1",
      expected: 40,
    });
  });

  it("drops just the exceptions a stale answer names, and asks again before it acts", async () => {
    total = 40;
    let refused = false;
    api.on("POST", "/threads/actions/matching", () => {
      if (refused) {
        return { body: done };
      }
      refused = true;
      return failure("stale", "the filters do not keep every thread excepted", {
        field: "except",
        unmatched: [third.id],
      });
    });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    fireEvent.click(checkbox("Pick a port"));
    fireEvent.click(checkbox("Ship it"));
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    // Asked again, with the one dropped, and nothing sent until confirmed.
    await screen.findByRole("button", { name: "Cancel" });
    expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1);
    expect(checkbox("Ship it").checked).toBe(true);
    expect(checkbox("Pick a port").checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(2));
    expect(api.callsTo("POST", "/threads/actions/matching")[1]?.body).toMatchObject({
      except: [{ thread_id: second.id }],
    });
  });

  it("sends every thread that matches as the list stood when chosen, though it refreshed before the confirmation", async () => {
    total = 40;
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    fireEvent.click(action("Mark read"));
    total = 41;
    asOf = "as-of-2";
    fireEvent.focus(window);
    await screen.findByRole("checkbox", { name: "41 threads, select all" });
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await said();
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toMatchObject({
      as_of: "as-of-1",
      expected: 40,
    });
  });

  it("loads the list afresh and asks again when the threads that match changed in number", async () => {
    total = 40;
    let refused = false;
    api.on("POST", "/threads/actions/matching", () => {
      if (refused) {
        return { body: done };
      }
      refused = true;
      // Another thread came to match since the list was read.
      total = 41;
      asOf = "as-of-2";
      return failure("stale", "the filters keep 41 threads, not the 40 expected", {
        field: "expected",
      });
    });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    fireEvent.click(action("Mark read"));
    const loads = api.callsTo("GET", "/threads").length;
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    // Asked again, once the list has loaded as it now stands.
    await waitFor(() => expect(api.callsTo("GET", "/threads").length).toBeGreaterThan(loads));
    await screen.findByRole("button", { name: "Cancel" });
    expect(selected()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(2));
    expect(api.callsTo("POST", "/threads/actions/matching")[1]?.body).toMatchObject({
      as_of: "as-of-2",
      expected: 41,
    });
  });

  it("leaves the whole list but a thread unselected, and sends that thread as excepted", async () => {
    total = 40;
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    fireEvent.click(checkbox("Ship it"));
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([false, true]);
    expect(screen.getByRole("group", { name: "39 selected" })).toBeTruthy();
    expect([checkbox("Choose a database").checked, checkbox("Ship it").checked]).toEqual([
      true,
      false,
    ]);
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await said();
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toMatchObject({
      action: "read",
      expected: 40,
      except: [{ thread_id: third.id }],
    });
    expect(actionCalls()).toEqual([]);
  });

  it("selects again from mixed, the excepted thread among them", async () => {
    total = 40;
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    fireEvent.click(checkbox("Ship it"));
    fireEvent.click(selectAll());
    expect([selectAll().checked, checkbox("Ship it").checked]).toEqual([true, true]);
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await said();
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).not.toHaveProperty("except");
  });

  it("makes the header checkbox unavailable while the list holds more than one action takes, rows still selecting", async () => {
    total = 501;
    renderAt("/");
    const box = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: /^\d+ threads?, select all$/,
    });
    expect(box.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(box);
    expect(box.checked).toBe(false);
    expect(selected()).toBeNull();
    // Pressed, it says why in the status line.
    await said();
    fireEvent.click(checkbox("Ship it"));
    expect(screen.getByRole("group", { name: "1 selected" })).toBeTruthy();
    expect(box.indeterminate).toBe(true);
    // Pressed again while some are selected, it keeps its mixed mark.
    fireEvent.click(box);
    expect([box.checked, box.indeterminate]).toEqual([false, true]);
    expect(screen.getByRole("group", { name: "1 selected" })).toBeTruthy();
  });

  it("asks again after a stale refusal, its Confirm ready once the list has loaded under the new pin, a thread started before it among those selected", async () => {
    total = 40;
    const arrived = threadSummary({ id: 44, title: "Arrived since", last_seq: 1 });
    // Thread 44 started after the first pin, and before the second.
    const marked = (call: { url: URL }) => call.url.searchParams.get("started_since") === "as-of-1";
    api.on("GET", "/threads", (call) => ({
      body: {
        threads: (asOf === "as-of-2" ? [arrived, ...threads] : threads).map((thread) =>
          marked(call) && thread.id === arrived.id ? { ...thread, started_since: true } : thread,
        ),
        total,
        as_of: asOf,
      },
    }));
    let refused = false;
    api.on("POST", "/threads/actions/matching", () => {
      if (refused) {
        return { body: done };
      }
      refused = true;
      total = 41;
      asOf = "as-of-2";
      return failure("stale", "the filters keep 41 threads, not the 40 expected", {
        field: "expected",
      });
    });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await settle();
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await screen.findByRole("button", { name: "Cancel" });
    // Once the list has loaded under the new pin, the Confirm is ready, and
    // the thread started before it is among those selected, as drawn.
    await waitFor(() => expect(confirmation().getAttribute("aria-disabled")).toBeNull());
    expect(
      api
        .callsTo("GET", "/threads")
        .some((call) => call.url.searchParams.get("started_since") === "as-of-2"),
    ).toBe(true);
    expect([checkbox("Arrived since").checked, checkbox("Arrived since").disabled]).toEqual([
      true,
      false,
    ]);
  });

  it("stays mixed while a thread unselected from the whole list is still unselected, though the list shrank to the count", async () => {
    total = 10;
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    fireEvent.click(checkbox("Ship it"));
    expect(screen.getByRole("group", { name: "9 selected" })).toBeTruthy();
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    // Another tab archives a thread, so the list holds as many as are selected.
    total = 9;
    fireEvent.focus(window);
    await screen.findByRole("checkbox", { name: "9 threads, select all" });
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([false, true]);
    expect(checkbox("Ship it").checked).toBe(false);
    // Pressed, it selects the whole list rather than clearing it.
    fireEvent.click(selectAll());
    expect(checkbox("Ship it").checked).toBe(true);
    expect(selected()).not.toBeNull();
  });

  it("asks again at once after a stale refusal, its Confirm waiting while the list fails to load under the new pin", async () => {
    total = 40;
    api.on("GET", "/threads", (call) =>
      call.url.searchParams.get("started_since") === "as-of-2"
        ? failure("internal", "the list could not be read")
        : { body: { threads, total, as_of: asOf } },
    );
    api.on("POST", "/threads/actions/matching", () => {
      total = 41;
      asOf = "as-of-2";
      return failure("stale", "the filters keep 41 threads, not the 40 expected", {
        field: "expected",
      });
    });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await settle();
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await waitFor(() =>
      expect(
        api
          .callsTo("GET", "/threads")
          .some((call) => call.url.searchParams.get("started_since") === "as-of-2"),
      ).toBe(true),
    );
    await settle();
    // Asked again, its Confirm waits, and pressed, it sends nothing.
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(confirmation().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(confirmation());
    await settle();
    expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1);
  });

  it("closes the question asked again as the selection changes while the list loads under the new pin", async () => {
    total = 40;
    let release = () => {};
    api.on("GET", "/threads", (call) => {
      const body = { body: { threads, total, as_of: asOf } };
      return call.url.searchParams.get("started_since") === "as-of-2"
        ? new Promise((resolve) => (release = () => resolve(body)))
        : body;
    });
    api.on("POST", "/threads/actions/matching", () => {
      total = 41;
      asOf = "as-of-2";
      return failure("stale", "the filters keep 41 threads, not the 40 expected", {
        field: "expected",
      });
    });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await settle();
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await screen.findByRole("button", { name: "Cancel" });
    // While it loads, the operator unselects a thread.
    fireEvent.click(checkbox("Ship it"));
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    release();
    await settle();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1);
  });

  it("lets go of the whole list once the list holds nothing, so a thread arriving later is not taken for selected", async () => {
    renderAt("/");
    await screen.findByText("Choose a database");
    fireEvent.click(selectAll());
    fireEvent.click(checkbox("Ship it"));
    await settle();
    threads = [];
    total = 0;
    fireEvent.focus(window);
    await screen.findByText("No threads to show.");
    const arrived = threadSummary({ id: 44, title: "Arrived since", last_seq: 1 });
    threads = [arrived];
    total = 1;
    fireEvent.focus(window);
    await screen.findByText("Arrived since");
    expect(selected()).toBeNull();
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([false, false]);
  });

  it("shows how many are shown only while fewer show than the list holds", async () => {
    // More rows than the list says it holds, as while a thread that left
    // still shows.
    total = 2;
    renderAt("/");
    await screen.findByText("Choose a database");
    expect(document.querySelector(".list-shown")).toBeNull();
  });

  it("counts no more threads holding an ask in the declining question than it acts on", async () => {
    total = 40;
    renderAt("/?status=open");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    // Ship it holds no ask, so all 39 left hold one.
    fireEvent.click(checkbox("Ship it"));
    fireEvent.click(action("Decline, mark read and archive"));
    expect(screen.getByText(/\b39 threads of them\b/)).toBeTruthy();
  });

  it("asks again at once after a stale refusal, its Confirm waiting until the list has loaded under the new pin", async () => {
    total = 40;
    let release = () => {};
    api.on("GET", "/threads", (call) => {
      const body = { body: { threads, total, as_of: asOf } };
      return call.url.searchParams.get("started_since") === "as-of-2"
        ? new Promise((resolve) => (release = () => resolve(body)))
        : body;
    });
    let refused = false;
    api.on("POST", "/threads/actions/matching", () => {
      if (refused) {
        return { body: done };
      }
      refused = true;
      total = 41;
      asOf = "as-of-2";
      return failure("stale", "the filters keep 41 threads, not the 40 expected", {
        field: "expected",
      });
    });
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await settle();
    fireEvent.click(action("Mark read"));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await waitFor(() =>
      expect(
        api
          .callsTo("GET", "/threads")
          .some((call) => call.url.searchParams.get("started_since") === "as-of-2"),
      ).toBe(true),
    );
    // Asked again while the list loads under the new pin, its Confirm waits.
    await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(confirmation().disabled).toBe(false));
    expect(confirmation().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(confirmation());
    expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1);
    release();
    await waitFor(() => expect(confirmation().getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(confirmation());
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(2));
    expect(api.callsTo("POST", "/threads/actions/matching")[1]?.body).toMatchObject({
      as_of: "as-of-2",
      expected: 41,
    });
  });

  it("closes the question on the whole list as a thread is unselected, sending nothing for it", async () => {
    renderAt("/");
    await screen.findByText("Choose a database");
    fireEvent.click(selectAll());
    await settle();
    fireEvent.click(action("Mark read"));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    fireEvent.click(checkbox("Ship it"));
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(api.callsTo("POST", "/threads/actions/matching")).toEqual([]);
    // Asked again, it leaves the thread out.
    fireEvent.click(action("Mark read"));
    fireEvent.click(confirmation());
    await said();
    expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1);
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toMatchObject({
      except: [{ thread_id: third.id }],
    });
  });

  it("keeps the count selected as a thread leaves the whole list, so the first confirm is refused and asks again with the new count", async () => {
    // The list counts no thread started since the as_of a load names.
    api.on("GET", "/threads", (call) => ({
      body: {
        threads,
        total,
        as_of: asOf,
        ...(call.url.searchParams.has("started_since") ? { started_since_count: 0 } : {}),
      },
    }));
    api.on("POST", "/threads/actions/matching", (call) =>
      (call.body as { expected: number }).expected === total
        ? { body: done }
        : failure("stale", `the filters keep ${total} threads, not the 3 expected`, {
            field: "expected",
          }),
    );
    renderAt("/");
    await screen.findByText("Choose a database");
    fireEvent.click(selectAll());
    await settle();
    // Another client reads Pick a port, which leaves a list of the unread.
    threads = [first, third];
    total = 2;
    asOf = "as-of-2";
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText("Pick a port")).toBeNull());
    await settle();
    expect(selected()?.getAttribute("aria-label")).toBe("3 selected");
    fireEvent.click(action("Mark read"));
    fireEvent.click(confirmation());
    // Refused, it asks again with the list as it now stands.
    await waitFor(() =>
      expect(screen.getByRole("group", { name: /\ball 2 threads\b/ })).toBeTruthy(),
    );
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toMatchObject({
      as_of: "as-of-1",
      expected: 3,
    });
    await waitFor(() => expect(confirmation().getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(confirmation());
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(2));
    expect(api.callsTo("POST", "/threads/actions/matching")[1]?.body).toMatchObject({
      as_of: "as-of-2",
      expected: 2,
    });
  });

  it("stays mixed while a thread is unselected though another selected leaves the list", async () => {
    renderAt("/");
    await screen.findByText("Choose a database");
    fireEvent.click(selectAll());
    fireEvent.click(checkbox("Choose a database"));
    await settle();
    // Another client reads Pick a port, which leaves a list of the unread.
    threads = [first, third];
    total = 2;
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText("Pick a port")).toBeNull());
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([false, true]);
    fireEvent.click(selectAll());
    expect(checkbox("Choose a database").checked).toBe(true);
  });

  it("turns mixed as one thread leaves and another arrives, though the list holds as many", async () => {
    const fourth = threadSummary({ id: 44, title: "Arrived since", last_seq: 1 });
    api.on("GET", "/threads", (call) => {
      // Arrived after the first list, as-of-1, and before the next.
      const marking = call.url.searchParams.get("started_since") === "as-of-1";
      return {
        body: {
          threads: threads.map((thread) =>
            marking && thread.id === fourth.id ? { ...thread, started_since: true } : thread,
          ),
          total,
          as_of: asOf,
          ...(marking
            ? { started_since_count: threads.filter((thread) => thread.id === fourth.id).length }
            : {}),
        },
      };
    });
    renderAt("/");
    await screen.findByText("Choose a database");
    fireEvent.click(selectAll());
    await settle();
    expect(selectAll().checked).toBe(true);
    // Pick a port leaves, as another client reads it, and a thread arrives.
    threads = [fourth, first, third];
    asOf = "as-of-2";
    fireEvent.focus(window);
    await screen.findByText("Arrived since");
    expect([selectAll().checked, selectAll().indeterminate]).toEqual([false, true]);
    // Pressed, it selects the whole list afresh, the arrival among it.
    fireEvent.click(selectAll());
    await settle();
    expect(selectAll().checked).toBe(true);
    expect(checkbox("Arrived since").checked).toBe(true);
  });

  it("keeps every thread left selected as one leaves", async () => {
    renderAt("/");
    await screen.findByText("Choose a database");
    fireEvent.click(selectAll());
    await settle();
    threads = [first, third];
    total = 2;
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText("Pick a port")).toBeNull());
    expect(selectAll().checked).toBe(true);
  });

  // holdActions holds the answers to actions on named threads until released.
  function holdActions() {
    let release = () => {};
    api.on(
      "POST",
      "/threads/actions",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ body: { ...done, acted: [through(first)] } });
        }),
    );
    return () => release();
  }

  it("leaves a selection made while an action was under way when it lands", async () => {
    const release = holdActions();
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Choose a database") }));
    fireEvent.click(action("Mark read"));
    await waitFor(() => expect(actionCalls()).toHaveLength(1));
    fireEvent.click(action("Clear selection"));
    fireEvent.click(checkbox("Ship it"));
    release();
    await said();
    expect(checkbox("Ship it").checked).toBe(true);
    expect(selected()).not.toBeNull();
  });

  it("leaves the selection when a row was selected while the action was under way", async () => {
    const release = holdActions();
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Choose a database") }));
    fireEvent.click(action("Mark read"));
    await waitFor(() => expect(actionCalls()).toHaveLength(1));
    fireEvent.click(checkbox("Pick a port"));
    release();
    await said();
    expect([checkbox("Choose a database").checked, checkbox("Pick a port").checked]).toEqual([
      true,
      true,
    ]);
  });

  it("clears the selection on Escape and on Clear", async () => {
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Ship it") }));
    fireEvent.keyDown(checkbox("Ship it"), { key: "Escape" });
    expect(selected()).toBeNull();
    expect(checkbox("Ship it").checked).toBe(false);
    fireEvent.click(checkbox("Ship it"));
    action("Clear selection").focus();
    fireEvent.click(action("Clear selection"));
    expect(selected()).toBeNull();
    // Focus leaves the bar for the header checkbox, not for a button acting
    // on every thread shown.
    await waitFor(() => expect(document.activeElement).toBe(selectAll()));
  });

  it("keeps the selection through a refresh, dropping a thread that left the list", async () => {
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Choose a database") }));
    fireEvent.click(checkbox("Ship it"));
    threads = [first, second];
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText("Ship it")).toBeNull());
    expect(checkbox("Choose a database").checked).toBe(true);
    fireEvent.click(action("Mark read"));
    await said();
    expect(actionCalls()[0]?.body).toEqual({ action: "read", threads: [through(first)] });
  });

  it("forgets a thread that left the list, so it comes back unselected", async () => {
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Ship it") }));
    fireEvent.click(checkbox("Choose a database"));
    threads = [first, second];
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText("Ship it")).toBeNull());
    threads = [first, second, third];
    fireEvent.focus(window);
    await screen.findByText("Ship it");
    expect(checkbox("Ship it").checked).toBe(false);
    expect(checkbox("Choose a database").checked).toBe(true);
  });

  it("answers the question with Cancel on Escape, keeping the selection", async () => {
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Pick a port") }));
    const decline = "Decline, mark read and archive";
    fireEvent.click(action(decline));
    fireEvent.keyDown(screen.getByRole("button", { name: decline }), { key: "Escape" });
    expect(selected()).not.toBeNull();
    expect(checkbox("Pick a port").checked).toBe(true);
    expect(actionCalls()).toHaveLength(0);
  });

  it("sends what was selected as the question was asked, though the list refreshed since", async () => {
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Pick a port") }));
    const decline = "Decline, mark read and archive";
    fireEvent.click(action(decline));
    threads = [first, { ...second, last_seq: 6 }, third];
    fireEvent.focus(window);
    await waitFor(() => expect(api.callsTo("GET", "/threads").length).toBeGreaterThan(1));
    fireEvent.click(screen.getByRole("button", { name: decline }));
    await said();
    expect(actionCalls()[0]?.body).toEqual({
      action: "decline_read_and_archive",
      threads: [through(second)],
    });
  });

  it("takes the row holding focus on its checkbox or its pull request as the current row", async () => {
    const entry = await withEntry();
    entry.focus();
    fireEvent.keyDown(entry, { key: "x" });
    expect(checkbox("Ship it").checked).toBe(true);
    checkbox("Choose a database").focus();
    fireEvent.keyDown(checkbox("Choose a database"), { key: "j" });
    expect(document.activeElement).toBe(shown("Ship it"));
  });

  it("selects and unselects the current row with x", async () => {
    renderAt("/");
    await screen.findByText("Pick a port");
    shown("Pick a port").focus();
    fireEvent.keyDown(shown("Pick a port"), { key: "x" });
    expect(checkbox("Pick a port").checked).toBe(true);
    fireEvent.keyDown(shown("Pick a port"), { key: "x" });
    expect(checkbox("Pick a port").checked).toBe(false);
  });

  it("marks the current row's thread read with I and unread with U, focus staying on it", async () => {
    renderAt("/");
    await screen.findByText("Ship it");
    // With no row current, there is nothing to mark.
    fireEvent.keyDown(document.body, { key: "I", shiftKey: true });
    expect(actionCalls()).toEqual([]);
    shown("Ship it").focus();
    fireEvent.keyDown(shown("Ship it"), { key: "U", shiftKey: true });
    await said();
    expect(actionCalls().map((call) => call.body)).toEqual([
      { action: "unread", threads: [through(third)] },
    ]);
    expect(document.activeElement).toBe(shown("Ship it"));
    shown("Choose a database").focus();
    fireEvent.keyDown(shown("Choose a database"), { key: "I", shiftKey: true });
    await waitFor(() => expect(actionCalls()).toHaveLength(2));
    expect(actionCalls()[1]?.body).toEqual({ action: "read", threads: [through(first)] });
    expect(document.activeElement).toBe(shown("Choose a database"));
  });

  it("marks the threads selected with I and U, as their buttons do, focus staying on the row", async () => {
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Choose a database") }));
    fireEvent.click(checkbox("Ship it"));
    shown("Pick a port").focus();
    fireEvent.keyDown(shown("Pick a port"), { key: "I", shiftKey: true });
    await said();
    expect(actionCalls().map((call) => call.body)).toEqual([
      { action: "read", threads: [through(first), through(third)] },
    ]);
    await waitFor(() => expect(selected()).toBeNull());
    expect(document.activeElement).toBe(shown("Pick a port"));
    fireEvent.click(checkbox("Pick a port"));
    shown("Pick a port").focus();
    fireEvent.keyDown(shown("Pick a port"), { key: "U", shiftKey: true });
    await waitFor(() => expect(actionCalls()).toHaveLength(2));
    expect(actionCalls()[1]?.body).toEqual({ action: "unread", threads: [through(second)] });
  });

  it("moves focus to the row in its place, or the last, once a key's mark takes its row out of the list", async () => {
    api.on("POST", "/threads/actions", (call) => {
      const { threads: marked } = call.body as { threads: { thread_id: number }[] };
      threads = threads.filter((each) => !marked.some((one) => one.thread_id === each.id));
      total = threads.length;
      return { body: done };
    });
    renderAt("/?unread=true");
    await screen.findByText("Ship it");
    shown("Choose a database").focus();
    fireEvent.keyDown(shown("Choose a database"), { key: "I", shiftKey: true });
    await waitFor(() => expect(screen.queryByText("Choose a database")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(shown("Pick a port")));
    shown("Ship it").focus();
    fireEvent.keyDown(shown("Ship it"), { key: "I", shiftKey: true });
    await waitFor(() => expect(screen.queryByText("Ship it")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(shown("Pick a port")));
  });

  it("starts nothing with a mark key while an action of the bar's is under way", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    api.on("POST", "/threads/actions", async () => {
      await held;
      return { body: done };
    });
    renderAt("/");
    await screen.findByText("Ship it");
    shown("Ship it").focus();
    fireEvent.keyDown(shown("Ship it"), { key: "U", shiftKey: true });
    await waitFor(() => expect(actionCalls()).toHaveLength(1));
    shown("Pick a port").focus();
    fireEvent.keyDown(shown("Pick a port"), { key: "I", shiftKey: true });
    release();
    await said();
    expect(actionCalls().map((call) => call.body)).toEqual([
      { action: "unread", threads: [through(third)] },
    ]);
  });

  it("returns focus to the row a key was pressed on once its question is answered and the action done", async () => {
    total = 40;
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    shown("Pick a port").focus();
    fireEvent.keyDown(shown("Pick a port"), { key: "U", shiftKey: true });
    fireEvent.click(await screen.findByRole("button", { name: "Mark unread" }));
    await said();
    await waitFor(() => expect(selected()).toBeNull());
    expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1);
    expect(document.activeElement).toBe(shown("Pick a port"));
  });

  it("returns focus to the row a key was pressed on once its question is answered with Cancel", async () => {
    total = 40;
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    shown("Pick a port").focus();
    fireEvent.keyDown(shown("Pick a port"), { key: "U", shiftKey: true });
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    fireEvent.click(cancel);
    expect(document.activeElement).toBe(shown("Pick a port"));
    expect(api.callsTo("POST", "/threads/actions/matching")).toEqual([]);
  });
});

describe("selecting on a touch screen", () => {
  it("leaves a thread started since the whole list was selected to open after a finger is held on it", async () => {
    onTouch();
    total = 40;
    const arrived = threadSummary({ id: 44, title: "Arrived since", last_seq: 1 });
    api.on("GET", `/t/${arrived.id}`, { body: threadAnswer(arrived, [message(1)]) });
    api.on("GET", "/threads", (call) => ({
      body: {
        threads: [arrived, ...threads].map((thread) =>
          call.url.searchParams.has("started_since") && thread.id === arrived.id
            ? { ...thread, started_since: true }
            : thread,
        ),
        total,
        as_of: asOf,
      },
    }));
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await waitFor(() => expect(checkbox("Arrived since").disabled).toBe(true));
    await press(shown("Arrived since"));
    fireEvent.click(shown("Arrived since"));
    expect(window.location.pathname).toBe(`/t/${arrived.id}`);
  });

  it("opens a thread started since the whole list was selected on a tap, rather than selecting it", async () => {
    onTouch();
    total = 40;
    const arrived = threadSummary({ id: 44, title: "Arrived since", last_seq: 1 });
    api.on("GET", `/t/${arrived.id}`, { body: threadAnswer(arrived, [message(1)]) });
    api.on("GET", "/threads", (call) => ({
      body: {
        threads: [arrived, ...threads].map((thread) =>
          call.url.searchParams.has("started_since") && thread.id === arrived.id
            ? { ...thread, started_since: true }
            : thread,
        ),
        total,
        as_of: asOf,
      },
    }));
    renderAt("/");
    fireEvent.click(await screen.findByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await waitFor(() => expect(checkbox("Arrived since").disabled).toBe(true));
    fireEvent.click(shown("Arrived since"));
    expect(window.location.pathname).toBe(`/t/${arrived.id}`);
  });

  it("selects a row held down, then a tap selects or unselects in place of opening", async () => {
    onTouch();
    renderAt("/");
    await screen.findByText("Choose a database");
    expect(rowCheckboxes()).toHaveLength(0);
    await press(shown("Pick a port"));
    // The click that may follow the press does nothing, though the list
    // moved another row under the finger as the selection began.
    fireEvent.click(shown("Choose a database"));
    expect(window.location.pathname).toBe("/");
    expect(checkbox("Choose a database").checked).toBe(false);
    expect(checkbox("Pick a port").checked).toBe(true);
    expect(selected()).not.toBeNull();
    fireEvent.click(shown("Ship it"));
    expect(window.location.pathname).toBe("/");
    expect(checkbox("Ship it").checked).toBe(true);
    fireEvent.click(shown("Pick a port"));
    expect(checkbox("Pick a port").checked).toBe(false);
    fireEvent.click(action("Mark read"));
    await said();
    expect(actionCalls()[0]?.body).toEqual({ action: "read", threads: [through(third)] });
    // With nothing selected, a tap opens the thread again, and the
    // checkboxes are gone.
    await waitFor(() => expect(rowCheckboxes()).toHaveLength(0));
    fireEvent.click(shown("Ship it"));
    expect(window.location.pathname).toBe("/t/43");
  });

  it("selects a row in place of following its pull request while a tap selects", async () => {
    onTouch();
    const entry = await withEntry();
    await press(shown("Choose a database"));
    // The click that may follow the press.
    fireEvent.click(shown("Choose a database"));
    fireEvent.click(entry);
    expect(window.location.search).toBe("?unread=true&sort=priority");
    expect(checkbox("Ship it").checked).toBe(true);
    // A tap on a checkbox selects or unselects its row once. jsdom can't
    // show the row's capture fighting the checkbox's own toggle, which a
    // real browser would, so this guards the outcome, not that cause.
    fireEvent.click(checkbox("Choose a database"));
    expect(checkbox("Choose a database").checked).toBe(false);
    fireEvent.click(checkbox("Choose a database"));
    expect(checkbox("Choose a database").checked).toBe(true);
    // With nothing selected, it adds its filter to the list again.
    fireEvent.click(action("Clear selection"));
    await waitFor(() => expect(rowCheckboxes()).toHaveLength(0));
    fireEvent.click(entry);
    expect(window.location.search).toBe(
      "?unread=true&pull_request=acme/agention%23135&sort=priority",
    );
  });

  it("selects a row held down by its pull request, keeping the link's menu shut", async () => {
    onTouch();
    const entry = await withEntry();
    fireEvent.pointerDown(entry, { pointerType: "touch", isPrimary: true });
    // The menu a held finger opens on a link.
    expect(fireEvent.contextMenu(entry)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, longPress + 50));
    fireEvent.pointerUp(entry, { pointerType: "touch", isPrimary: true });
    // The click that may follow the press follows nothing.
    fireEvent.click(entry);
    expect(window.location.search).toBe("?unread=true&sort=priority");
    expect(checkbox("Ship it").checked).toBe(true);
    expect(checkbox("Choose a database").checked).toBe(false);
  });

  it("selects nothing when the finger lifts, or moves away, before the press is long enough", async () => {
    onTouch();
    renderAt("/");
    await screen.findByText("Choose a database");
    const link = shown("Choose a database");
    fireEvent.pointerDown(link, { pointerType: "touch", isPrimary: true, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(link, { pointerType: "touch", clientX: 0, clientY: 40 });
    await new Promise((resolve) => setTimeout(resolve, longPress + 50));
    fireEvent.pointerDown(link, { pointerType: "touch", isPrimary: true });
    fireEvent.pointerUp(link, { pointerType: "touch", isPrimary: true });
    await new Promise((resolve) => setTimeout(resolve, longPress + 50));
    expect(selected()).toBeNull();
  });
});
