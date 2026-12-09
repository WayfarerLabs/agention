import type { GroupsAndTags, SessionsPage, SessionSummary } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { navigate } from "../../router.tsx";
import {
  FakeApi,
  noGroupsOrTags,
  operatorMessage,
  renderAt,
  sessionSummary,
  threadAnswer,
  threadSummary,
  titled,
} from "../../test-support.tsx";

// New thread in the banner: a session picked from every session, grouped as
// the sessions view groups them, those the thread list's filters keep first,
// then the new-thread sheet on it.

let api: FakeApi;

const billing = { id: 4, name: "Billing" };
const archive = { id: 7, name: "archive" };

const agent = (name: string, sessions: SessionSummary[]) => ({
  agent: name,
  tags: [],
  sessions,
  truncated: false,
});

// builder has a session in Billing and one in no group, reviewer one in
// archive; the operator orders Billing before archive.
const agents: SessionsPage["agents"] = [
  agent("builder", [
    sessionSummary({
      session: "main",
      group: billing,
      status: { state: "working", title: "Ship it", updated_at: "2026-10-27T12:00:00.000Z" },
    }),
    sessionSummary({ session: "side" }),
  ]),
  agent("reviewer", [sessionSummary({ session: "main", group: archive })]),
];
const groups: GroupsAndTags = {
  ...noGroupsOrTags,
  groups: [
    { ...billing, color: "blue", sessions: 1 },
    { ...archive, color: "gray", sessions: 1 },
  ],
};

beforeEach(() => {
  api = new FakeApi();
  api.on("GET", "/sessions", { body: { agents } });
  api.on("GET", "/groups-and-tags", { body: groups });
});

afterEach(() => {
  cleanup();
});

const launch = () => screen.getByRole("button", { name: "New thread on a session" });

it("offers every session under its group, in the operator's order, no group last", async () => {
  renderAt("/sessions");
  fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
  const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
  const options = await within(picker).findAllByRole("option");
  const headings = Array.from(picker.querySelectorAll(".labels-picker-heading")).map(
    (each) => each.textContent,
  );
  // The operator's groups in their order, then no group's heading.
  expect(headings.slice(0, 2)).toEqual(["Billing", "archive"]);
  expect(headings).toHaveLength(3);
  expect(options.map((each) => each.textContent?.replace(/\s+/g, " ").trim())).toEqual([
    expect.stringMatching(/builder.*main.*Ship it/),
    expect.stringMatching(/reviewer.*main/),
    expect.stringMatching(/builder.*side/),
  ]);
  expect(picker.querySelector(".labels-picker-divider")).toBeNull();
  // The search narrows them by agent, session, group or title.
  fireEvent.change(within(picker).getByRole("combobox"), { target: { value: "ship" } });
  expect(within(picker).getAllByRole("option")).toHaveLength(1);
});

it("leads with the sessions the thread list's filters keep, a divider parting the rest", async () => {
  api.on("GET", "/threads", { body: { threads: [], next: undefined } });
  renderAt("/?agent=reviewer");
  fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
  const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
  const options = await within(picker).findAllByRole("option");
  // Two dividers: one over reviewer's session, one over the rest.
  const rows = Array.from(picker.querySelectorAll(".labels-picker-list > li"));
  const dividers = picker.querySelectorAll(".labels-picker-divider");
  expect(dividers).toHaveLength(2);
  expect(rows[0]).toBe(dividers[0]);
  expect(rows.indexOf(dividers[1] as Element)).toBeGreaterThan(rows.indexOf(options[0] as Element));
  expect(rows.indexOf(dividers[1] as Element)).toBeLessThan(rows.indexOf(options[1] as Element));
  expect(options[0]?.textContent).toMatch(/reviewer.*main/);
  expect(options.slice(1).map((each) => each.textContent)).toEqual([
    expect.stringMatching(/builder.*main/),
    expect.stringMatching(/builder.*side/),
  ]);
});

it("opens the new-thread sheet on the session picked, and returns to the button once it closes", async () => {
  renderAt("/sessions");
  fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
  const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
  const options = await within(picker).findAllByRole("option");
  fireEvent.click(options[2] as HTMLElement);
  const sheet = await screen.findByRole("dialog", { name: "New thread" });
  expect(within(sheet).getByText("side")).toBeTruthy();
  fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "New thread" })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(launch()));
});

it("ends the sheet once the page goes elsewhere, as a started thread takes it", async () => {
  api.on("GET", "/threads", { body: { threads: [], next: undefined } });
  renderAt("/sessions");
  fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
  const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
  fireEvent.click((await within(picker).findAllByRole("option"))[0] as HTMLElement);
  await screen.findByRole("dialog", { name: "New thread" });
  act(() => navigate("/"));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "New thread" })).toBeNull());
});

it("leads, on a thread's page, with the sessions the list it returns to keeps", async () => {
  renderAt("/t/7", { from: "/?agent=reviewer" });
  fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
  const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
  const options = await within(picker).findAllByRole("option");
  expect(picker.querySelectorAll(".labels-picker-divider")).toHaveLength(2);
  expect(options[0]?.textContent).toMatch(/reviewer.*main/);
});

it("says no session matches the filters only when none does, whatever is typed", async () => {
  api.on("GET", "/threads", { body: { threads: [], next: undefined } });
  renderAt("/?agent=reviewer");
  fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
  const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
  await within(picker).findAllByRole("option");
  const dividers = () =>
    Array.from(picker.querySelectorAll(".labels-picker-divider")).map((each) => each.textContent);
  const [, others] = dividers();
  // A search that leaves out reviewer's session leaves the rest under the
  // divider they stood under, not the one saying none matches.
  fireEvent.change(within(picker).getByRole("combobox"), { target: { value: "side" } });
  expect(dividers()).toEqual([others]);
});

it("heads a group again after the divider, when the filters part its sessions", async () => {
  api.on("GET", "/sessions", {
    body: {
      agents: [
        agent("builder", [
          sessionSummary({ session: "main", group: billing }),
          sessionSummary({ session: "side", group: billing }),
        ]),
      ],
    },
  });
  api.on("GET", "/threads", { body: { threads: [], next: undefined } });
  renderAt("/?session=builder/side");
  fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
  const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
  await within(picker).findAllByRole("option");
  const rows = Array.from(picker.querySelectorAll(".labels-picker-list > li")).map((each) =>
    each.getAttribute("role") === "option" ? "option" : each.className,
  );
  expect(rows).toEqual([
    "labels-picker-divider",
    "labels-picker-heading",
    "option",
    "labels-picker-divider",
    "labels-picker-heading",
    "option",
  ]);
});

it("follows the session picked as the sessions refresh while the sheet is open", async () => {
  const working = sessionSummary({
    session: "side",
    status: { state: "working", updated_at: "2026-10-27T12:00:00.000Z" },
  });
  const state = { agents: [agent("builder", [working])] };
  api.on("GET", "/sessions", () => ({ body: { agents: state.agents } }));
  renderAt("/settings");
  fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
  const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
  fireEvent.click((await within(picker).findAllByRole("option"))[0] as HTMLElement);
  const sheet = await screen.findByRole("dialog", { name: "New thread" });
  expect(sheet.querySelector(".notice.warning")).toBeNull();
  // The session stops elsewhere while the operator writes.
  state.agents = [
    agent("builder", [
      {
        ...working,
        status: { state: "stopped", outcome: "withdrawn", updated_at: "2026-10-27T12:00:00.000Z" },
      },
    ]),
  ];
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(sheet.querySelector(".notice.warning")).not.toBeNull());
});

it("says the session's state is not known once the list leaves it out, keeping the draft", async () => {
  const working = sessionSummary({
    session: "side",
    status: { state: "working", updated_at: "2026-10-27T12:00:00.000Z" },
  });
  const state = { agents: [agent("builder", [working])] };
  api.on("GET", "/sessions", () => ({ body: { agents: state.agents } }));
  renderAt("/settings");
  fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
  const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
  fireEvent.click((await within(picker).findAllByRole("option"))[0] as HTMLElement);
  const sheet = await screen.findByRole("dialog", { name: "New thread" });
  const title = within(sheet).getByRole("textbox", { name: "Title" });
  fireEvent.change(title, { target: { value: "Still here" } });
  expect(sheet.querySelector(".notice.warning")).toBeNull();
  // The session drops out of a list that holds only an agent's first
  // sessions, as one that stops behind them does.
  state.agents = [{ ...agent("builder", []), truncated: true }];
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(sheet.querySelector(".notice.warning")).not.toBeNull());
  expect(screen.getByRole("dialog", { name: "New thread" })).toBe(sheet);
  expect((title as HTMLInputElement).value).toBe("Still here");
});

it("says a session not found may be one left out, when the list leaves sessions out", async () => {
  const shown = async (truncated: boolean) => {
    api.on("GET", "/sessions", {
      body: {
        agents: [{ ...agent("builder", [sessionSummary({ session: "main" })]), truncated }],
      },
    });
    api.on("GET", "/threads", { body: { threads: [], next: undefined } });
    renderAt("/?session=builder/gone");
    fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
    const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
    await within(picker).findAllByRole("option");
    const said = {
      notes: picker.querySelectorAll(".labels-picker-body > p.muted:not(:empty)").length,
    };
    cleanup();
    return said;
  };
  const whole = await shown(false);
  const partial = await shown(true);
  // A note says so once some are left out.
  expect([whole.notes, partial.notes]).toEqual([0, 1]);
});

// The thread the sheet starts returns to the thread list the operator was
// last on, as a thread opened from the list's row does.
describe("the thread it starts", () => {
  const list = "/?agent=reviewer&sort=latest&group=session";

  beforeEach(() => {
    api.on("GET", "/threads", { body: { threads: [], next: undefined } });
    api.on("POST", "/s/reviewer/main/threads", { body: { thread_id: 43, seq: 1 } });
    api.on("GET", "/t/43", {
      body: threadAnswer(
        threadSummary({ id: 43, agent: "reviewer", title: "The plan", unread: 0 }),
        [operatorMessage(1, { text: "Here it is." })],
      ),
    });
  });

  // start starts a thread on reviewer's session from the banner, and waits
  // for its page.
  async function start() {
    fireEvent.click(await screen.findByRole("button", { name: "New thread on a session" }));
    const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
    const options = await within(picker).findAllByRole("option");
    fireEvent.click(options.find((each) => /reviewer/.test(each.textContent ?? "")) as HTMLElement);
    const sheet = await screen.findByRole("dialog", { name: "New thread" });
    fireEvent.change(within(sheet).getByLabelText("Title"), { target: { value: "The plan" } });
    fireEvent.change(within(sheet).getByLabelText("Message"), {
      target: { value: "Here it is." },
    });
    const send = within(sheet).getByRole<HTMLButtonElement>("button", { name: "Send" });
    await waitFor(() => expect(send.disabled).toBe(false));
    fireEvent.click(send);
    await screen.findByRole("heading", { level: 1, name: titled("The plan") });
    expect(window.location.pathname).toBe("/t/43");
  }

  const threadsTab = () =>
    within(screen.getByRole("navigation", { name: "Views" })).getByRole("link", {
      name: "Threads",
    });

  it("returns to the list on screen", async () => {
    renderAt(list);
    await screen.findByRole("combobox", { name: "Group" });
    await start();
    expect(window.history.state).toEqual({ from: list });
    expect(threadsTab().getAttribute("href")).toBe(list);
  });

  it("returns to the list the thread on screen returns to", async () => {
    api.on("GET", "/t/7", {
      body: threadAnswer(threadSummary({ id: 7, title: "Earlier", unread: 0 }), [
        operatorMessage(1),
      ]),
    });
    renderAt("/t/7", { from: list });
    await screen.findByRole("heading", { level: 1, name: titled("Earlier") });
    await start();
    expect(window.history.state).toEqual({ from: list });
    expect(threadsTab().getAttribute("href")).toBe(list);
  });

  it("returns, from another tab, to the list the Threads tab was left on", async () => {
    renderAt(list);
    await screen.findByRole("combobox", { name: "Group" });
    api.on("GET", "/registrations", { body: { registrations: [] } });
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Views" })).getByRole("link", {
        name: "Sessions",
      }),
    );
    await screen.findByRole("heading", { level: 1, name: "Sessions" });
    await start();
    expect(window.history.state).toEqual({ from: list });
    expect(threadsTab().getAttribute("href")).toBe(list);
  });
});
