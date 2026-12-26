import type { GroupsAndTags, SessionsPage, SessionSummary } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { navigate } from "../../router.tsx";
import { FakeApi, registration, renderAt, sessionSummary } from "../../test-support.tsx";

// The sessions view folded whole and moved through by key: Waiting for
// approval, its registrations' rows, the groups, the agents, and their
// sessions' rows are stops in the page's order (row-keys.ts).

let api: FakeApi;

const waiting = registration({ proposed_agent: "deployer" });

beforeEach(() => {
  api = new FakeApi();
  api.on("GET", "/registrations", (call) => ({
    body: { registrations: call.url.searchParams.get("status") === "pending" ? [waiting] : [] },
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  expect(api.unhandled).toEqual([]);
});

const billing = { id: 4, name: "Billing" };

const session = (name: string, group?: { id: number; name: string }): SessionSummary =>
  sessionSummary({ session: name, ...(group === undefined ? {} : { group }) });

// builder runs main in Billing and side in none; reviewer runs main in
// Billing.
const agents: SessionsPage["agents"] = [
  {
    agent: "builder",
    tags: [],
    sessions: [session("main", billing), session("side")],
    truncated: false,
  },
  { agent: "reviewer", tags: [], sessions: [session("main", billing)], truncated: false },
];

const known: GroupsAndTags = {
  groups: [{ ...billing, color: "blue", sessions: 2 }],
  tags: [],
  truncated: false,
};

async function open(path = "/sessions") {
  api.on("GET", "/sessions", { body: { agents } });
  api.on("GET", "/groups-and-tags", { body: known });
  renderAt(path);
  await screen.findByRole("link", { name: /^Session (builder\/)?side$/ });
  await screen.findByRole("button", { name: "Waiting for approval" });
}

function press(key: string): boolean {
  return fireEvent.keyDown(document.activeElement ?? document.body, { key });
}

const pressAll = (...keys: string[]) => keys.forEach((key) => press(key));

const header = (name: string) => screen.getAllByRole("button", { name })[0] as HTMLElement;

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
const registrationRow = `Registration ${waiting.code} for deployer/main`;

// at names what holds focus: a header by its button's name, a row by its
// lead's.
function at(): string | undefined {
  const focus = document.activeElement;
  const stop =
    focus?.closest(".fold-head")?.querySelector(".fold-toggle") ??
    focus?.closest(".session-row")?.querySelector(".session-lead");
  return stop === null || stop === undefined
    ? undefined
    : (stop.getAttribute("aria-label") ?? stop.textContent);
}

// stops names every header and row the keys stop at, from the first.
function stops(): string[] {
  (document.activeElement as HTMLElement | null)?.blur();
  const seen: string[] = [];
  let before: Element | null = null;
  press("j");
  while (at() !== undefined && document.activeElement !== before) {
    before = document.activeElement;
    seen.push(at() ?? "");
    press("j");
  }
  return seen;
}

const everything = [
  "Waiting for approval",
  registrationRow,
  "Group Billing",
  "Agent builder",
  "Session main",
  "Agent reviewer",
  "Session main",
  "No group",
  "Agent builder",
  "Session side",
];

describe("moving through the sessions", () => {
  it("stops at every header and row in the page's order, by j and by Down and Up", async () => {
    await open();
    expect(stops()).toEqual(everything);
    press("ArrowUp");
    expect(at()).toBe("Agent builder");
    press("ArrowDown");
    expect(at()).toBe("Session side");
  });

  it("takes focus on a header's link or its options for that header", async () => {
    await open();
    const bar = header("Agent reviewer").closest(".fold-head") as HTMLElement;
    within(bar).getByRole("link", { name: "Threads of agent reviewer" }).focus();
    press("j");
    expect(at()).toBe("Session main");
    within(bar).getByRole("button", { name: "Options for reviewer" }).focus();
    press("k");
    expect(at()).toBe("Session main");
  });

  it("folds and unfolds with h, l, Left, Right, and z then a, and opens a session's row with o", async () => {
    await open();
    screen.getByRole("link", { name: "Session side" }).focus();
    press("ArrowLeft");
    expect(at()).toBe("Agent builder");
    press("h");
    expect(expanded("Agent builder")).toBe(true);
    // The first Agent builder, under Billing, is the one above; this one is
    // under no group.
    const lone = screen.getAllByRole("button", { name: "Agent builder" })[1];
    expect(lone?.getAttribute("aria-expanded")).toBe("false");
    press("h");
    expect(at()).toBe("No group");
    press("ArrowRight");
    expect(at()).toBe("Agent builder");
    press("l");
    expect(lone?.getAttribute("aria-expanded")).toBe("true");
    press("l");
    expect(at()).toBe("Session side");
    pressAll("z", "a");
    expect(at()).toBe("Agent builder");
    expect(lone?.getAttribute("aria-expanded")).toBe("false");
    press("o");
    press("j");
    expect(at()).toBe("Session side");
    press("o");
    await waitFor(() => expect(window.location.pathname).toBe("/sessions/builder/side"));
  });
});

describe("the sessions' head", () => {
  const head = () => document.querySelector<HTMLElement>(".list-head") as HTMLElement;
  const side = () => screen.getByRole("link", { name: /^Session (builder\/)?side$/ });

  it("leaves for the row that last had focus with Escape, and after a pick, but not as keys browse a pick list", async () => {
    await open();
    side().focus();
    const grouping = within(head()).getByRole<HTMLSelectElement>("combobox", { name: "Group" });
    const sorting = within(head()).getByRole<HTMLSelectElement>("combobox", { name: "Sort" });
    grouping.focus();
    expect(press("Escape")).toBe(false);
    expect(document.activeElement).toBe(side());
    sorting.focus();
    fireEvent.change(sorting, { target: { value: "alphabetic" } });
    await waitFor(() =>
      expect(window.location.search).toBe("?group=session_group&sort=alphabetic"),
    );
    await waitFor(() => expect(document.activeElement).toBe(side()));
    grouping.focus();
    fireEvent.keyDown(grouping, { key: "ArrowDown" });
    fireEvent.change(grouping, { target: { value: "agent" } });
    await waitFor(() => expect(window.location.search).toBe("?group=agent"));
    expect(document.activeElement).toBe(grouping);
    fireEvent.keyUp(grouping, { key: "ArrowDown" });
    press("Escape");
    expect(document.activeElement).toBe(side());
  });

  it("tells apart headers whose folds share a name under different keys as it puts focus back", async () => {
    // An agent named waiting, as Waiting for approval's fold is, and one
    // named none, as No group's is, each with a session in no group.
    api.on("GET", "/sessions", {
      body: {
        agents: [
          ...agents,
          { agent: "waiting", tags: [], sessions: [session("main")], truncated: false },
          { agent: "none", tags: [], sessions: [session("main")], truncated: false },
        ],
      },
    });
    api.on("GET", "/groups-and-tags", { body: known });
    renderAt("/sessions");
    await screen.findByRole("button", { name: "Waiting for approval" });
    await screen.findByRole("button", { name: "Agent waiting" });
    const grouping = () =>
      within(head()).getByRole<HTMLSelectElement>("combobox", { name: "Group" });
    header("Agent waiting").focus();
    grouping().focus();
    fireEvent.change(grouping(), { target: { value: "agent" } });
    await waitFor(() => expect(window.location.search).toBe("?group=agent"));
    await waitFor(() => expect(at()).toBe("Agent waiting"));
    header("Agent none").focus();
    grouping().focus();
    fireEvent.change(grouping(), { target: { value: "session_group" } });
    // Grouping by Group keeps the agents' alphabetic order.
    await waitFor(() =>
      expect(window.location.search).toBe("?group=session_group&sort=alphabetic"),
    );
    await waitFor(() => expect(at()).toBe("Agent none"));
  });

  it("puts focus back on the header that had it after a pick of the sort", async () => {
    await open("/sessions?group=agent");
    header("Agent reviewer").focus();
    const sorting = within(head()).getByRole<HTMLSelectElement>("combobox", { name: "Sort" });
    sorting.focus();
    fireEvent.change(sorting, { target: { value: "registered" } });
    await waitFor(() => expect(window.location.search).toBe("?group=agent&sort=registered"));
    await waitFor(() => expect(at()).toBe("Agent reviewer"));
  });
});

describe("folding the sessions whole", () => {
  it("folds every group and agent, Waiting for approval keeping its state, and focus moving to the group that held it", async () => {
    await open();
    screen.getAllByRole("link", { name: "Session main" })[1]?.focus();
    pressAll("z", "m");
    expect(at()).toBe("Group Billing");
    expect(stops()).toEqual(["Waiting for approval", registrationRow, "Group Billing", "No group"]);
    // Unfolding a group shows its agents folded.
    header("Group Billing").focus();
    press("l");
    expect(stops()).toEqual([
      "Waiting for approval",
      registrationRow,
      "Group Billing",
      "Agent builder",
      "Agent reviewer",
      "No group",
    ]);
    pressAll("z", "r");
    expect(stops()).toEqual(everything);
    // Waiting for approval folded stays folded through both, and focus on
    // its row stays as Fold all leaves it.
    header("Waiting for approval").focus();
    press("h");
    fireEvent.click(foldPair("Fold all"));
    expect(expanded("Waiting for approval")).toBe(false);
    fireEvent.click(foldPair("Unfold all"));
    expect(expanded("Waiting for approval")).toBe(false);
    press("l");
    press("j");
    expect(at()).toBe(registrationRow);
    fireEvent.click(foldPair("Fold all"));
    expect(at()).toBe(registrationRow);
    expect(expanded("Group Billing")).toBe(false);
  });

  it("turns its one button to Unfold all once every group and agent is folded, whatever Waiting for approval holds, and back once one is unfolded", async () => {
    await open();
    const button = foldToggle;
    const toggle = button();
    expect(toggle.getAttribute("aria-label")).toBe("Fold all");
    // Waiting for approval folded or not changes nothing.
    fireEvent.click(header("Waiting for approval"));
    expect(toggle.getAttribute("aria-label")).toBe("Fold all");
    fireEvent.click(toggle);
    expect(button()).toBe(toggle);
    expect(toggle.getAttribute("aria-label")).toBe("Unfold all");
    expect(stops()).toEqual(["Waiting for approval", "Group Billing", "No group"]);
    fireEvent.click(header("Waiting for approval"));
    expect(toggle.getAttribute("aria-label")).toBe("Unfold all");
    // A group unfolded turns it back, and so does an agent unfolded within
    // it, though the group folds again over it.
    fireEvent.click(header("Group Billing"));
    expect(toggle.getAttribute("aria-label")).toBe("Fold all");
    fireEvent.click(header("Agent builder"));
    fireEvent.click(header("Group Billing"));
    expect(toggle.getAttribute("aria-label")).toBe("Fold all");
    fireEvent.click(header("Group Billing"));
    fireEvent.click(header("Agent builder"));
    fireEvent.click(header("Group Billing"));
    expect(toggle.getAttribute("aria-label")).toBe("Unfold all");
    fireEvent.click(toggle);
    expect(stops()).toEqual(everything);
    expect(toggle.getAttribute("aria-label")).toBe("Fold all");
  });

  it("counts only the headers of the grouping shown, so a group unfolded before grouping by agent leaves Unfold all", async () => {
    await open();
    const button = foldToggle;
    fireEvent.click(button());
    fireEvent.click(header("Group Billing"));
    expect(button().getAttribute("aria-label")).toBe("Fold all");
    act(() => navigate("/sessions?group=agent", { replace: true }));
    await screen.findByRole("button", { name: "Agent reviewer" });
    expect(screen.queryByRole("button", { name: "Group Billing" })).toBeNull();
    expect(button().getAttribute("aria-label")).toBe("Unfold all");
  });

  it("folds the agents grouped by agent, and offers no Fold all grouped by session, where z then m does nothing", async () => {
    await open("/sessions?group=agent");
    fireEvent.click(foldPair("Fold all"));
    expect(expanded("Agent builder")).toBe(false);
    expect(expanded("Agent reviewer")).toBe(false);
    fireEvent.click(foldPair("Unfold all"));
    cleanup();
    window.localStorage.clear();
    await open("/sessions?group=session");
    expect(screen.queryByRole("button", { name: "Fold all" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unfold all" })).toBeNull();
    pressAll("z", "m");
    expect(window.localStorage.getItem("agention.sessions.folded-groups")).toBeNull();
    expect(window.localStorage.getItem("agention.sessions.folded-agents")).toBeNull();
  });

  it("shows a group's agents folded once reopened after Fold all, where the browser refuses to keep it", async () => {
    await open();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is full.", "QuotaExceededError");
    });
    fireEvent.click(foldPair("Fold all"));
    expect(screen.queryByRole("button", { name: "Agent reviewer" })).toBeNull();
    fireEvent.click(header("Group Billing"));
    expect(expanded("Agent builder")).toBe(false);
    expect(expanded("Agent reviewer")).toBe(false);
  });
});
