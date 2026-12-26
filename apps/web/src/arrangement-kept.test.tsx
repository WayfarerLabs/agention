import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  currentListView,
  keepArrangement,
  listAt,
  listHref,
  listViewOf,
  navigate,
  settleEntry,
} from "./router.tsx";
import { FakeApi, renderAt, sessionSummary, settle } from "./test-support.tsx";
import { keepSessionsView, sessionsQuery, sessionsViewOf } from "./views/sessions/arrangement.ts";

const params = (query: string) => new URLSearchParams(query);
const shown = (query: string) => listHref(listAt(params(query)));

describe("the thread list's arrangement kept", () => {
  it("shows where an address names none, a filter or not, and nowhere else", () => {
    keepArrangement(listViewOf(params("")), { group: "agent" });
    expect(shown("")).toBe("/?group=agent");
    expect(shown("unread=true")).toBe("/?unread=true&group=agent");
    expect(shown("sort=priority")).toBe("/?sort=priority");
    expect(shown("sort=due")).toBe("/?sort=due");
    expect(shown("group=topic")).toBe("/?group=topic");
  });

  it("tells the defaults chosen from nothing chosen", () => {
    const saved = listViewOf(params("sort=due&group=topic"));
    // Nothing chosen yet: a first choice, made in a saved view, keeps the
    // rest of what was on screen.
    keepArrangement(saved, { group: "agent" });
    expect(shown("")).toBe("/?sort=due&group=agent");
    // The defaults, chosen, stay as a choice in the same view changes a part.
    keepArrangement(saved, { sort: "priority", reverse: false });
    keepArrangement(saved, { group: undefined });
    expect(shown("")).toBe("/?sort=priority");
    keepArrangement(saved, { group: "session" });
    expect(shown("")).toBe("/?group=session");
  });

  it("changes in the part chosen alone, an order with its direction, and by no filter", () => {
    keepArrangement(listViewOf(params("")), { group: "agent" });
    keepArrangement(listViewOf(params("sort=due&group=topic")), { reverse: true });
    expect(shown("")).toBe("/?sort=due&reverse=true&group=agent");
    keepArrangement(listViewOf(params("group=topic")), { unread: true });
    expect(shown("")).toBe("/?sort=due&reverse=true&group=agent");
  });

  it("arranges the list a thread opened by its address returns to", () => {
    keepArrangement(listViewOf(params("")), { group: "agent" });
    window.history.replaceState(null, "", "/t/47");
    expect(listHref(currentListView())).toBe("/?group=agent");
  });
});

it("leaves an address that is no page of its own as it is", () => {
  window.history.replaceState(null, "", `${window.location.origin}//elsewhere/sessions`);
  settleEntry();
  expect(window.location.pathname + window.location.search).toBe("//elsewhere/sessions");
});

it("keeps the sessions' arrangement apart, telling the defaults chosen from nothing chosen", () => {
  const of = (query: string) => sessionsQuery(sessionsViewOf(params(query)));
  keepSessionsView({ group: "agent", sort: "registered", reverse: true });
  expect(of("")).toBe("?group=agent&sort=registered&reverse=true");
  expect(of("group=session_group")).toBe("?group=session_group");
  expect(shown("")).toBe("/?sort=priority");
  keepSessionsView({ group: "session_group", sort: "manual", reverse: false });
  expect(of("")).toBe("?group=session_group");
});

describe("a grouping chosen on a page", () => {
  let api: FakeApi;
  beforeEach(() => {
    api = new FakeApi();
    api.on("GET", "/registrations", { body: { registrations: [] } });
  });

  afterEach(() => {
    cleanup();
    expect(api.unhandled).toEqual([]);
  });

  const grouping = () => screen.findByRole<HTMLSelectElement>("combobox", { name: "Group" });
  const pick = async (value: string) => fireEvent.change(await grouping(), { target: { value } });

  it("stays on the thread list as its tab, the server's name and a bare address open it", async () => {
    const view = renderAt("/?unread=true");
    await pick("agent");
    await waitFor(() => expect(window.location.search).toBe("?unread=true&group=agent"));
    const views = screen.getByRole("navigation", { name: "Views" });
    fireEvent.click(within(views).getByRole("link", { name: "Threads" }));
    await waitFor(() => expect(currentListView().unread).toBe(false));
    expect((await grouping()).value).toBe("agent");
    // A saved view arranged otherwise leaves it as it was.
    act(() => navigate("/?sort=priority"));
    expect(currentListView().group).toBeUndefined();
    act(() => navigate("/"));
    expect(currentListView().group).toBe("agent");
    // A new window, and the app opened again.
    view.unmount();
    renderAt("/");
    expect((await grouping()).value).toBe("agent");
  });

  it("stays on the sessions, a session opened from elsewhere included", async () => {
    api.on("GET", "/sessions", {
      body: {
        agents: [{ agent: "builder", tags: [], sessions: [sessionSummary()], truncated: false }],
      },
    });
    const view = renderAt("/sessions");
    await pick("session");
    await waitFor(() => expect(window.location.search).toBe("?group=session"));
    view.unmount();
    renderAt("/sessions");
    expect((await grouping()).value).toBe("session");
    act(() => navigate("/settings/keyboard"));
    act(() => navigate("/sessions/builder/main"));
    expect(sessionsViewOf(params(window.location.search)).group).toBe("session");
  });

  it("stays as it is on a page open while another window chooses otherwise", async () => {
    renderAt("/");
    await screen.findByRole("heading", { level: 1, name: "Threads" });
    expect(window.location.search).toBe("?sort=priority");
    keepArrangement(currentListView(), { group: "agent" });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await settle();
    expect((await grouping()).value).toBe("");
    expect(currentListView().group).toBeUndefined();
  });

  it("adds no history entry as the tab opens the list already on screen", async () => {
    renderAt("/");
    await pick("agent");
    const length = window.history.length;
    const views = screen.getByRole("navigation", { name: "Views" });
    fireEvent.click(within(views).getByRole("link", { name: "Threads" }));
    act(() => navigate("/"));
    expect(window.history.length).toBe(length);
    expect(window.location.search).toBe("?group=agent");
  });

  it("arranges the threads the sessions view links to", async () => {
    keepArrangement(listViewOf(params("")), { group: "topic" });
    api.on("GET", "/sessions", {
      body: {
        agents: [{ agent: "builder", tags: [], sessions: [sessionSummary()], truncated: false }],
      },
    });
    renderAt("/sessions");
    const link = await screen.findByRole("link", { name: "Threads of session builder/main" });
    expect(link.getAttribute("href")).toBe("/?session=builder/main&group=topic");
  });
});
