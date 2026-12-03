import type { SessionNameMatch, SessionsPage } from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FakeApi,
  failure,
  registration,
  renderAt,
  sessionSummary,
  settle,
  stubWidth,
} from "../../test-support.tsx";

// The Sessions tab's search, which finds agents and sessions by name and
// opens a session, and the session's page reading a session the rows do not
// hold.

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
  api.on("GET", "/registrations", { body: { registrations: [] } });
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
});

const time = "2026-10-27T12:00:00.000Z";

const agents: SessionsPage["agents"] = [
  {
    agent: "builder",
    tags: [],
    truncated: true,
    sessions: [sessionSummary({ session: "main" })],
  },
];

// The names the fake server knows, as agent or agent/session, which a search
// matches as the server does, by part of a name, those starting with it
// first.
const names = ["builder", "builder/main", "builder/past", "rebuild", "rebuild/build"];

function matchOf(name: string): SessionNameMatch {
  const [agent = "", session] = name.split("/");
  return session === undefined ? { kind: "agent", agent } : { kind: "session", agent, session };
}

function serve() {
  api.on("GET", "/sessions", { body: { agents } });
  api.on("GET", "/sessions/names", (call) => {
    const search = (call.url.searchParams.get("search") ?? "").toLowerCase();
    const slash = search.indexOf("/");
    const agent = slash < 0 ? undefined : search.slice(0, slash);
    const fragment = slash < 0 ? search : search.slice(slash + 1);
    const nameOf = (name: string) => name.split("/").at(-1) ?? "";
    const held = names.filter(
      (name) =>
        (agent === undefined || name.startsWith(`${agent}/`)) && nameOf(name).includes(fragment),
    );
    const starts = held.filter((name) => nameOf(name).startsWith(fragment));
    const later = held.filter((name) => !nameOf(name).startsWith(fragment));
    return { body: { matches: [...starts, ...later].map(matchOf) } };
  });
}

const box = () => screen.getByRole("combobox", { name: /^Find / });
const listbox = () => screen.getByRole("listbox", { name: "Agents and sessions" });
const suggestions = () =>
  within(listbox())
    .queryAllByRole("option")
    .map((option) => option.textContent);
const searches = () =>
  api.callsTo("GET", "/sessions/names").map((call) => call.url.searchParams.get("search"));

async function openTab() {
  serve();
  renderAt("/sessions");
  await screen.findByRole("button", { name: /^Agent builder/ });
}

// openSession shows a session's page, alone, as on a phone.
function openSession(path: string) {
  serve();
  renderAt(`/sessions/${path}`);
}

function type(text: string) {
  fireEvent.focus(box());
  fireEvent.change(box(), { target: { value: text } });
}

function press(key: string) {
  fireEvent.keyDown(box(), { key });
}

// The polite region beneath the box, saying why text cannot search, that
// nothing matches, or that more match.
const note = () => document.querySelector(".session-search [aria-live]")?.textContent ?? "";

// A search's answer the test gives when it chooses.
interface Pending {
  search: string | null;
  answer: (names: readonly string[]) => void;
}

// deferNames holds each search's answer until the test gives it.
function deferNames(): Pending[] {
  const pending: Pending[] = [];
  api.on(
    "GET",
    "/sessions/names",
    (call) =>
      new Promise((resolve) => {
        pending.push({
          search: call.url.searchParams.get("search"),
          answer: (found) => resolve({ body: { matches: found.map(matchOf) } }),
        });
      }),
  );
  return pending;
}

// servePast answers the session builder/past, which the rows do not hold.
function servePast() {
  api.on("GET", "/s/builder/past", { body: sessionSummary({ session: "past" }) });
  api.on("GET", "/s/builder/past/updates", { body: { updates: [], read_through: 0 } });
}

const pastHeading = () => screen.findByRole("heading", { level: 1, name: /builder\/past/ });

describe("the Sessions tab's search", () => {
  it("suggests agents and sessions once typing pauses, each marked, a session after its agent", async () => {
    await openTab();
    type("b");
    type("bu");
    type("build");
    await waitFor(() => expect(suggestions()).toHaveLength(3));
    // One search, for the text as it stood once typing paused.
    expect(searches()).toEqual(["build"]);
    expect(suggestions()).toEqual(["AAgent builder", "SSession rebuild/build", "AAgent rebuild"]);
    expect(box().getAttribute("aria-expanded")).toBe("true");
    const marks = within(listbox()).getAllByText(/^[AS]$/);
    expect(marks.map((mark) => mark.getAttribute("aria-hidden"))).toEqual(["true", "true", "true"]);
  });

  it("moves through the suggestions with the arrows, and opens the session Enter picks", async () => {
    await openTab();
    type("ma");
    await waitFor(() => expect(suggestions()).toEqual(["SSession builder/main"]));
    type("build");
    await waitFor(() => expect(suggestions()).toHaveLength(3));
    const active = () => box().getAttribute("aria-activedescendant");
    const options = within(listbox()).getAllByRole("option");
    expect(active()).toBe(options[0]?.id);
    press("ArrowDown");
    expect(active()).toBe(options[1]?.id);
    press("ArrowUp");
    press("ArrowUp");
    expect(active()).toBe(options[2]?.id);
    press("ArrowDown");
    press("ArrowDown");
    api.on("GET", "/s/rebuild/build", { body: sessionSummary({ session: "build" }) });
    api.on("GET", "/s/rebuild/build/updates", { body: { updates: [], read_through: 0 } });
    press("Enter");
    await screen.findByRole("heading", { level: 1, name: /rebuild\/build/ });
    expect(window.location.pathname).toBe("/sessions/rebuild/build");
  });

  it("puts an agent picked in the box as a chip, narrowing to its sessions, which Backspace removes", async () => {
    await openTab();
    type("builder");
    await waitFor(() => expect(suggestions()[0]).toBe("AAgent builder"));
    press("Enter");
    const chip = await screen.findByRole("button", { name: "Remove agent builder" });
    expect(chip.textContent).toContain("builder");
    expect(document.activeElement).toBe(box());
    await waitFor(() =>
      expect(suggestions()).toEqual(["SSession builder/main", "SSession builder/past"]),
    );
    expect(searches().at(-1)).toBe("builder/");
    type("pa");
    await waitFor(() => expect(suggestions()).toEqual(["SSession builder/past"]));
    expect(searches().at(-1)).toBe("builder/pa");
    // Backspace takes text first, and the chip only from an empty box.
    fireEvent.change(box(), { target: { value: "" } });
    press("Backspace");
    expect(screen.queryByRole("button", { name: "Remove agent builder" })).toBeNull();
    expect(box().getAttribute("aria-label")).toBe("Find an agent or session");
  });

  it("clears on Escape, and leaves on Escape once empty", async () => {
    await openTab();
    type("builder");
    await waitFor(() => expect(suggestions()).not.toEqual([]));
    press("Enter");
    await screen.findByRole("button", { name: "Remove agent builder" });
    type("ma");
    press("Escape");
    expect((box() as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("button", { name: "Remove agent builder" })).toBeNull();
    expect(box().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(box());
    press("Escape");
    // Onto the first header or row, where the rows' keys go on.
    expect(document.activeElement).toBe(document.querySelector(".fold-toggle, .session-lead"));
  });

  it("leaves for the first header with the list folded whole", async () => {
    for (const key of ["agention.sessions.folded-groups", "agention.sessions.folded-agents"]) {
      window.localStorage.setItem(key, JSON.stringify({ all: "folded", except: [] }));
    }
    serve();
    renderAt("/sessions");
    await waitFor(() => expect(document.querySelector(".fold-toggle")).not.toBeNull());
    expect(document.querySelector(".session-lead")).toBeNull();
    box().focus();
    press("Escape");
    expect(document.activeElement).toBe(document.querySelector(".fold-toggle"));
  });

  it("puts focus in the box on /", async () => {
    await openTab();
    fireEvent.keyDown(document.body, { key: "/" });
    expect(document.activeElement).toBe(box());
  });

  it("says why text outside the names' characters cannot search, and sends nothing", async () => {
    await openTab();
    type("a b");
    expect(box().getAttribute("aria-invalid")).toBe("true");
    const described = document.getElementById(box().getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).not.toBe("");
    await new Promise((resolve) => window.setTimeout(resolve, 500));
    expect(searches()).toEqual([]);
  });

  it("leaves the rows beneath it as they are", async () => {
    await openTab();
    const rows = () => document.querySelectorAll(".session-row").length;
    const before = rows();
    type("zzz");
    await waitFor(() => expect(searches()).toEqual(["zzz"]));
    await waitFor(() => expect(note()).not.toBe(""));
    expect(box().getAttribute("aria-expanded")).toBe("false");
    expect(rows()).toBe(before);
  });
});

describe("the search's answers", () => {
  it("drops an answer a newer search overtook", async () => {
    await openTab();
    const pending = deferNames();
    type("build");
    await waitFor(() => expect(pending).toHaveLength(1));
    type("main");
    await waitFor(() => expect(pending).toHaveLength(2));
    pending[1]?.answer(["builder/main"]);
    await waitFor(() => expect(suggestions()).toEqual(["SSession builder/main"]));
    pending[0]?.answer(["builder", "rebuild"]);
    await settle();
    expect(suggestions()).toEqual(["SSession builder/main"]);
  });

  it("starts each answer from its first suggestion", async () => {
    await openTab();
    type("build");
    await waitFor(() => expect(suggestions()).toHaveLength(3));
    press("ArrowDown");
    press("ArrowDown");
    type("i");
    await waitFor(() => expect(suggestions()).toHaveLength(4));
    const first = within(listbox()).getAllByRole("option")[0];
    expect(box().getAttribute("aria-activedescendant")).toBe(first?.id);
  });

  it("searches at once on Enter while a search is pending, and opens its first match", async () => {
    servePast();
    await openTab();
    type("past");
    press("Enter");
    await pastHeading();
    expect(window.location.pathname).toBe("/sessions/builder/past");
    expect(searches()).toEqual(["past"]);
  });

  it("picks nothing once typing goes on after Enter", async () => {
    await openTab();
    const pending = deferNames();
    type("past");
    press("Enter");
    await waitFor(() => expect(pending).toHaveLength(1));
    type("pas");
    pending[0]?.answer(["builder/past"]);
    await waitFor(() => expect(pending).toHaveLength(2));
    pending[1]?.answer(["builder/past"]);
    await waitFor(() => expect(suggestions()).toEqual(["SSession builder/past"]));
    await settle();
    expect(window.location.pathname).toBe("/sessions");
  });

  it("picks nothing from Enter once a suggestion is chosen while it waits", async () => {
    await openTab();
    const pending = deferNames();
    type("build");
    await waitFor(() => expect(pending).toHaveLength(1));
    pending[0]?.answer(["builder"]);
    await waitFor(() => expect(suggestions()).toEqual(["AAgent builder"]));
    type("builder");
    press("Enter");
    await waitFor(() => expect(pending.length).toBeGreaterThan(1));
    // The agent still shown is chosen before the Enter's answer arrives.
    const shown = within(listbox()).getAllByRole("option")[0];
    if (shown === undefined) {
      throw new Error("no suggestion shown");
    }
    fireEvent.click(shown);
    await screen.findByRole("button", { name: "Remove agent builder" });
    await waitFor(() => expect(pending.at(-1)?.search).toBe("builder/"));
    for (const each of pending) {
      each.answer(["builder/past"]);
    }
    await waitFor(() => expect(suggestions()).toEqual(["SSession builder/past"]));
    await settle();
    expect(window.location.pathname).toBe("/sessions");
  });

  it("picks nothing from Enter once the operator opens another session beside the rows", async () => {
    stubWidth();
    servePast();
    api.on("GET", "/s/builder/main/updates", { body: { updates: [], read_through: 0 } });
    await openTab();
    const pending = deferNames();
    box().focus();
    type("past");
    press("Enter");
    await waitFor(() => expect(pending).toHaveLength(1));
    // A pointer pressing the row's link moves focus onto it, then clicks it.
    const rows = screen.getByRole("region", { name: "Session list" });
    const row = within(rows)
      .getAllByRole("link")
      .find((link) => link.getAttribute("href")?.split("?")[0] === "/sessions/builder/main");
    if (row === undefined) {
      throw new Error("no row for builder/main");
    }
    row.focus();
    fireEvent.click(row);
    await screen.findByRole("heading", { level: 1, name: /builder\/main/ });
    pending[0]?.answer(["builder/past"]);
    await settle();
    expect(window.location.pathname).toBe("/sessions/builder/main");
    // The rows, and the search with them, stood beside the session throughout.
    expect(rows.contains(box())).toBe(true);
  });

  it("searches again on Enter after a search failed", async () => {
    servePast();
    await openTab();
    let fail = true;
    api.on("GET", "/sessions/names", () =>
      fail ? failure("internal", "it broke") : { body: { matches: [matchOf("builder/past")] } },
    );
    type("past");
    await waitFor(() =>
      expect(document.querySelector(".session-search [role=alert]")).not.toBeNull(),
    );
    fail = false;
    press("Enter");
    await pastHeading();
    expect(searches()).toEqual(["past", "past"]);
  });

  it("shows twenty, asking for one more to say when more match", async () => {
    await openTab();
    const many = Array.from({ length: 21 }, (_, index) => `builder/item-${index}`);
    api.on("GET", "/sessions/names", { body: { matches: many.map(matchOf) } });
    type("item");
    await waitFor(() => expect(suggestions()).toHaveLength(20));
    expect(note()).not.toBe("");
    expect(api.callsTo("GET", "/sessions/names")[0]?.url.searchParams.get("limit")).toBe("21");
  });
});

describe("a session the rows do not hold", () => {
  it("is read on its own, its credential shown and Revoke in its options", async () => {
    let past = sessionSummary({
      session: "past",
      status: { state: "stopped", outcome: "completed", updated_at: time },
      registrations: [{ id: 9, code: "WE26Z-8SH11" }],
    });
    api.on("GET", "/s/builder/past", () => ({ body: past }));
    api.on("GET", "/s/builder/past/updates", { body: { updates: [], read_through: 0 } });
    openSession("builder/past");
    await pastHeading();
    expect(screen.getByText("WE26Z-8SH11")).toBeTruthy();
    api.on("POST", "/registrations/9/revoke", () => {
      past = { ...past, registrations: [] };
      return { body: { registration: registration({ id: 9, status: "revoked" }) } };
    });
    fireEvent.click(screen.getByRole("button", { name: "Session options" }));
    fireEvent.click(screen.getByRole("button", { name: "Revoke WE26Z-8SH11" }));
    fireEvent.click(screen.getByRole("button", { name: "Revoke credential" }));
    await waitFor(() => expect(screen.queryByText("WE26Z-8SH11")).toBeNull());
    expect(api.callsTo("POST", "/registrations/9/revoke")).toHaveLength(1);
  });

  it("keeps what is open on it as the rows come to hold it", async () => {
    const past = sessionSummary({
      session: "past",
      registrations: [{ id: 9, code: "WE26Z-8SH11" }],
    });
    api.on("GET", "/s/builder/past", { body: past });
    api.on("GET", "/s/builder/past/updates", { body: { updates: [], read_through: 0 } });
    let listed = agents;
    api.on("GET", "/sessions", () => ({ body: { agents: listed } }));
    renderAt("/sessions/builder/past");
    await pastHeading();
    fireEvent.click(screen.getByRole("button", { name: "Session options" }));
    fireEvent.click(screen.getByRole("button", { name: "Revoke WE26Z-8SH11" }));
    const question = screen.getByRole("button", { name: "Revoke credential" });
    listed = [{ ...agents[0], agent: "builder", tags: [], truncated: false, sessions: [past] }];
    const before = api.callsTo("GET", "/sessions").length;
    fireEvent.focus(window);
    await waitFor(() => expect(api.callsTo("GET", "/sessions").length).toBeGreaterThan(before));
    await settle();
    expect(screen.getByRole("button", { name: "Revoke credential" })).toBe(question);
  });

  it("keeps the new-thread sheet open on it following its reads", async () => {
    const credentialed = sessionSummary({
      session: "past",
      status: { state: "working", updated_at: time },
      registrations: [{ id: 9, code: "WE26Z-8SH11" }],
    });
    let past = credentialed;
    api.on("GET", "/s/builder/past", () => ({ body: past }));
    api.on("GET", "/s/builder/past/updates", { body: { updates: [], read_through: 0 } });
    openSession("builder/past");
    await pastHeading();
    fireEvent.click(screen.getByRole("button", { name: "Session options" }));
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    const sheet = screen.getByRole("dialog", { name: "New thread" });
    const title = within(sheet).getByLabelText<HTMLInputElement>("Title");
    fireEvent.change(title, { target: { value: "Later" } });
    expect(sheet.querySelector(".notice.warning")).toBeNull();
    // Another page revokes its last credential, which the next read shows.
    past = { ...credentialed, registrations: [] };
    const before = api.callsTo("GET", "/s/builder/past").length;
    fireEvent.focus(window);
    await waitFor(() =>
      expect(api.callsTo("GET", "/s/builder/past").length).toBeGreaterThan(before),
    );
    await waitFor(() => expect(sheet.querySelector(".notice.warning")).not.toBeNull());
    expect(screen.getByRole("dialog", { name: "New thread" })).toBe(sheet);
    expect(title.value).toBe("Later");
  });

  it("opens from the search", async () => {
    servePast();
    await openTab();
    type("past");
    await waitFor(() => expect(suggestions()).toEqual(["SSession builder/past"]));
    fireEvent.click(within(listbox()).getByRole("option"));
    await pastHeading();
    expect(window.location.pathname).toBe("/sessions/builder/past");
    expect(api.callsTo("GET", "/s/builder/past")).not.toEqual([]);
  });

  it("is named with nothing to act on when there is no such session", async () => {
    api.on("GET", "/s/builder/gone", failure("not_found", "not found"));
    openSession("builder/gone");
    await screen.findByRole("heading", { level: 1, name: "builder/gone" });
    expect(screen.queryByRole("button", { name: "Session options" })).toBeNull();
  });
});
