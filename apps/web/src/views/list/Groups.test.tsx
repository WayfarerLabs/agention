import type { Rollup, ThreadGroups, ThreadSummary } from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sinceTime } from "../../format.tsx";
import type { ListedThread } from "./listing.ts";
import {
  clickFold,
  FakeApi,
  type Reply,
  renderAt,
  threadSummary,
  titled,
  titleOf,
} from "../../test-support.tsx";

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
});

const rollup = (threads: number, more: Partial<Rollup> = {}): Rollup => ({
  threads,
  unread: 0,
  blocked: false,
  archived: false,
  ...more,
});

// The threads of three sessions, in the order the list grouped by session or
// by topic gives them: builder/main's on two topics and none, then
// reviewer/main's and builder/side's on none.
const bySession: ThreadSummary[] = [
  threadSummary({ id: 41, title: "Auth one", topic: "auth" }),
  threadSummary({ id: 43, title: "Auth two", topic: "auth", unread: 0 }),
  threadSummary({ id: 42, title: "Loose", unread: 0 }),
  threadSummary({ agent: "reviewer", id: 44, title: "Review" }),
  threadSummary({ session: "side", id: 45, title: "Side", unread: 0 }),
];

// When builder/side was last seen, long enough ago to be quiet; builder/main
// was seen since, and reviewer/main never.
const lastSeen = "2026-10-27T09:00:00.000Z";

// The roll-ups of those threads, as the list grouped by topic gives them.
const groups: ThreadGroups = {
  sessions: [
    {
      agent: "builder",
      session: "main",
      rollup: rollup(3, { unread: 1, blocked: true, priority: "urgent" }),
      presence: { last_seen_at: "2026-10-27T12:00:00.000Z", quiet: false },
      topics: [
        { topic: "auth", rollup: rollup(2, { unread: 1, blocked: true, priority: "urgent" }) },
        { rollup: rollup(1) },
      ],
    },
    {
      agent: "reviewer",
      session: "main",
      rollup: rollup(1, { unread: 1 }),
      presence: { quiet: true },
      topics: [{ rollup: rollup(1, { unread: 1 }) }],
    },
    {
      agent: "builder",
      session: "side",
      rollup: rollup(1, { archived: true, priority: "high" }),
      presence: { last_seen_at: lastSeen, quiet: true },
      topics: [{ rollup: rollup(1, { archived: true, priority: "high" }) }],
    },
  ],
  truncated: false,
};

// sessionsAlone is the roll-ups as a grouping that does not group by topic
// gives them, each session's without its topics'.
const sessionsAlone = (rolled: ThreadGroups): ThreadGroups => ({
  ...rolled,
  sessions: rolled.sessions.map(({ topics: _topics, ...session }) => session),
});

// serve answers the list as pages of the threads given, each carrying the
// roll-ups, a page holding the threads before each cut.
function serve(threads: ThreadSummary[], cuts: number[] = [], rolled: ThreadGroups = groups) {
  const bounds = [0, ...cuts, threads.length];
  api.on("GET", "/threads", (call): Reply => {
    const page = Number(call.url.searchParams.get("cursor") ?? "0");
    return {
      body: {
        threads: threads.slice(bounds[page], bounds[page + 1]),
        ...(page + 2 < bounds.length ? { next: String(page + 1) } : {}),
        total: threads.length,
        groups: rolled,
      },
    };
  });
}

// header finds a group's disclosure button, by what it heads.
const header = (label: string) => screen.getByRole("button", { name: label });
// bar is the header's bar, holding its label and its roll-up.
const bar = (label: string) => header(label).closest(".group-head, .subgroup-head") as HTMLElement;
// filterLinks lists the links on a header's bar that filter the list, in
// order, leaving out the link to a session's page (sessionPage); targets
// lists where they lead.
const filterLinks = (label: string) =>
  within(bar(label))
    .queryAllByRole("link")
    .filter((link) => !link.classList.contains("session-page-link"));
const targets = (label: string) => filterLinks(label).map((link) => link.getAttribute("href"));
// sessionPage is the link on a header's bar to a session's page, if any.
const sessionPage = (label: string) =>
  within(bar(label)).queryByRole("link", { name: /^Open session / });
// rows lists the threads' headings at a level.
const rows = (level: number) =>
  screen
    .queryAllByRole("heading", { level })
    .filter((heading) => heading.closest(".thread-row") !== null)
    .map(titleOf);
// outerHeaders and innerHeaders name the headers' buttons at each depth, by
// their headings' levels.
const namesOf = (selector: string) =>
  Array.from(document.querySelectorAll(`${selector} > .fold-toggle`)).map(
    (each) => each.getAttribute("aria-label") ?? each.textContent,
  );
const outerHeaders = () => namesOf(".group-head > .fold-main > h2");
const innerHeaders = () => namesOf(".subgroup-head > .fold-main > h3");

describe("grouped by topic", () => {
  it("asks the list for its grouping, and folds its rows under each session's header and its topics' when two or more", async () => {
    serve(bySession);
    renderAt("/?unread=true&sort=due&group=topic");
    await screen.findByRole("heading", { level: 4, name: titled("Auth one") });
    const [asked] = api.callsTo("GET", "/threads");
    expect(asked?.url.searchParams.get("group")).toBe("topic");
    expect(asked?.url.searchParams.get("unread")).toBe("true");
    expect(asked?.url.searchParams.get("sort")).toBe("due");
    // Sessions in the list's order, each a heading led by a disclosure
    // button named for what it heads, expanded.
    const outer = screen.getAllByRole("heading", { level: 2 });
    expect(
      outer.map((heading) => within(heading).getByRole("button").getAttribute("aria-expanded")),
    ).toEqual(["true", "true", "true"]);
    expect(outerHeaders()).toEqual([
      "Agent builder Session main",
      "Agent reviewer Session main",
      "Agent builder Session side",
    ]);
    // Its label, its count, its envelope, Blocked on you and its priority
    // link to the list as it is, the session's filter added and each mark's
    // own.
    expect(targets("Agent builder Session main")).toEqual([
      "/?unread=true&session=builder/main&sort=due&group=topic",
      "/?unread=true&session=builder/main&sort=due&group=topic",
      "/?unread=true&session=builder/main&sort=due&group=topic",
      "/?impact=blocking&unread=true&session=builder/main&sort=due&group=topic",
      "/?priority=urgent&unread=true&session=builder/main&sort=due&group=topic",
    ]);
    // A quiet session's header says so for the eye too, in the warning's
    // tone, as the sessions view does; when it was last seen links nowhere,
    // nor does the archive box.
    expect(
      bar("Agent builder Session side").querySelector(".last-seen.warning")?.textContent,
    ).toContain(sinceTime(lastSeen));
    expect(bar("Agent builder Session main").querySelector(".last-seen")).toBeNull();
    expect(targets("Agent builder Session side")).toEqual([
      "/?unread=true&session=builder/side&sort=due&group=topic",
      "/?unread=true&session=builder/side&sort=due&group=topic",
      "/?priority=high&unread=true&session=builder/side&sort=due&group=topic",
    ]);
    // Each part of where a session's threads are shows behind its badge.
    const [builder] = outer;
    expect(
      Array.from(builder?.querySelectorAll(".path-badge") ?? []).map((badge) => [
        badge.textContent,
        badge.getAttribute("title"),
        badge.getAttribute("aria-hidden"),
      ]),
    ).toEqual([
      ["A", "Agent", "true"],
      ["S", "Session", "true"],
    ]);
    // Only builder/main's topics branch, so only it has inner headers, each
    // topic behind its badge and named alone beneath its session's, the
    // threads without a topic under none; its threads sit beneath them.
    expect(innerHeaders()).toEqual(["Topic auth", "No topic"]);
    expect(
      Array.from(document.querySelectorAll(".subgroup-head > .fold-main > h3")).map((heading) => [
        heading.querySelector(".path-badge")?.textContent,
        (heading.querySelector(".path-name") ?? heading.querySelector(".group-label"))?.textContent,
      ]),
    ).toEqual([
      ["T", "auth"],
      [undefined, "No topic"],
    ]);
    // A topic links to its own threads; no filter keeps those of no topic,
    // so its header links nothing.
    expect(targets("Topic auth")[0]).toBe(
      "/?unread=true&topic=builder/main/auth&sort=due&group=topic",
    );
    expect(targets("No topic")).toEqual([]);
    expect(rows(4)).toEqual(["Auth one", "Auth two", "Loose"]);
    expect(rows(3)).toEqual(["Review", "Side"]);
  });

  it("shows the closed envelope with a header's unread count, or the open envelope when none is", async () => {
    serve(bySession);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    expect(
      within(bar("Agent reviewer Session main")).getByTitle("1 unread").querySelector("svg"),
    ).not.toBe(null);
    const side = bar("Agent builder Session side");
    expect(within(side).queryByTitle(/unread/)).toBeNull();
    expect(within(side).getByTitle("Read").querySelector("svg")).not.toBeNull();
    expect(within(side).getByTitle("Archived").querySelector("svg")).not.toBeNull();
  });

  it("stands a header with its roll-up before all its rows have loaded, and shows more as the list's own pages", async () => {
    serve(bySession, [1]);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Auth one") });
    expect(outerHeaders()).toEqual(["Agent builder Session main"]);
    expect(targets("Agent builder Session main")[0]).toBe("/?session=builder/main&group=topic");
    expect(rows(4)).toEqual(["Auth one"]);
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    await screen.findByRole("heading", { name: titled("Side") });
    expect(rows(4)).toEqual(["Auth one", "Auth two", "Loose"]);
    expect(api.callsTo("GET", "/threads").at(-1)?.url.searchParams.get("group")).toBe("topic");
  });

  it("folds a group's rows under one header though they arrive in two runs", async () => {
    // A group whose first thread changed between pages comes again on the
    // next one.
    const moved = threadSummary({ id: 46, title: "Moved", topic: "auth" });
    serve([...bySession.slice(0, 4), moved, ...bySession.slice(4)], [4]);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Review") });
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    await screen.findByRole("heading", { name: titled("Moved") });
    expect(outerHeaders()).toHaveLength(3);
    expect(innerHeaders()).toHaveLength(2);
    expect(rows(4)).toEqual(["Auth one", "Auth two", "Moved", "Loose"]);
  });

  it("names a header without a roll-up when the list left its group out", async () => {
    serve(bySession, [], { sessions: groups.sessions.slice(0, 1), truncated: true });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    expect(outerHeaders()).toEqual([
      "Agent builder Session main",
      "Agent reviewer Session main",
      "Agent builder Session side",
    ]);
    // Without a roll-up, a header has no marks, its label alone linking.
    expect(bar("Agent reviewer Session main").querySelector(".roll-up")).toBeNull();
    expect(targets("Agent reviewer Session main")).toEqual(["/?session=reviewer/main&group=topic"]);
  });

  it("collapses a header, hiding everything under it, and keeps that on this device", async () => {
    serve(bySession);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Auth one") });
    const builder = header("Agent builder Session main");
    builder.focus();
    await clickFold(builder);
    expect(builder.getAttribute("aria-expanded")).toBe("false");
    const body = document.getElementById(builder.getAttribute("aria-controls") ?? "");
    expect(body?.hidden).toBe(true);
    expect(screen.queryByRole("heading", { name: titled("Auth one"), hidden: true })).toBeNull();
    expect(document.activeElement).toBe(builder);
    // Opened again on this device, it stays collapsed.
    cleanup();
    api = new FakeApi();
    serve(bySession);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(header("Agent builder Session main").getAttribute("aria-expanded")).toBe("false");
    await clickFold(header("Agent builder Session main"));
    expect(screen.getByRole("heading", { name: titled("Auth one") })).toBeTruthy();
    // Grouped another way, the headers are its own.
    await clickFold(header("Agent builder Session main"));
    cleanup();
    renderAt("/?group=agent");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(header("Agent builder").getAttribute("aria-expanded")).toBe("true");
  });

  it("selects from the header checkbox only the threads shown, none under a folded header", async () => {
    serve(bySession);
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Auth one") });
    await clickFold(header("Agent builder Session main"));
    // The list reads the rows shown as the page changes, once the click is
    // handled, as a browser does before the next one.
    await new Promise((resolve) => setTimeout(resolve));
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all shown$/ }));
    fireEvent.click(
      within(screen.getByRole("group", { name: / selected$/ })).getByRole("button", {
        name: "Mark read",
      }),
    );
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(1));
    expect(api.callsTo("POST", "/threads/actions")[0]?.body).toMatchObject({
      threads: [{ thread_id: 44 }, { thread_id: 45 }],
    });
  });

  it("makes the header checkbox unavailable, keeping focus, while every thread is under a folded header", async () => {
    serve(bySession);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Auth one") });
    const selectAll = () =>
      screen.getByRole<HTMLInputElement>("checkbox", { name: /^\d+ threads?, select all shown$/ });
    const selected = () => screen.queryByRole("group", { name: / selected$/ });
    fireEvent.click(selectAll());
    fireEvent.click(screen.getAllByRole("button", { name: "Fold all" })[0]!);
    await waitFor(() => expect(selectAll().getAttribute("aria-disabled")).toBe("true"));
    // A press leaves the selection, all of it folded away, as it was, and
    // the checkbox's mixed mark with it.
    expect(selectAll().indeterminate).toBe(true);
    fireEvent.click(selectAll());
    expect(selected()?.getAttribute("aria-label")).toBe("5 selected");
    expect(selectAll().indeterminate).toBe(true);
    // Clearing from the bar sends focus to the checkbox, which keeps it.
    const clear = within(selected()!).getByRole("button", { name: "Clear selection" });
    clear.focus();
    fireEvent.click(clear);
    await waitFor(() => expect(document.activeElement).toBe(selectAll()));
    fireEvent.click(screen.getAllByRole("button", { name: "Unfold all" })[0]!);
    await waitFor(() => expect(selectAll().getAttribute("aria-disabled")).toBeNull());
  });

  it("keeps the header checkbox available with every thread that matches selected, to clear them", async () => {
    serve(bySession, [2]);
    renderAt("/?group=topic");
    const selectAll = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: /^\d+ threads?, select all shown$/,
    });
    fireEvent.click(selectAll);
    fireEvent.click(
      await screen.findByRole("button", { name: /^Select all \d+ threads that match$/ }),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Fold all" })[0]!);
    await waitFor(() =>
      expect(header("Agent builder Session main").getAttribute("aria-expanded")).toBe("false"),
    );
    // The list reads the rows shown as the page changes, once the click is
    // handled, as a browser does before the next one.
    await new Promise((resolve) => setTimeout(resolve));
    expect(selectAll.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(selectAll);
    await waitFor(() => expect(screen.queryByRole("group", { name: / selected$/ })).toBeNull());
  });

  it("offers no way back to the threads shown while every header is folded", async () => {
    serve(bySession, [2]);
    renderAt("/?group=topic");
    fireEvent.click(
      await screen.findByRole("checkbox", { name: /^\d+ threads?, select all shown$/ }),
    );
    // Pressed with focus on it, the offer turns into the way back, keeping focus.
    const offer = await screen.findByRole("button", {
      name: /^Select all \d+ threads that match$/,
    });
    offer.focus();
    fireEvent.click(offer);
    const back = () => screen.queryByRole("button", { name: /^Select only the \d+ shown$/ });
    expect(document.activeElement).toBe(back());
    fireEvent.click(screen.getAllByRole("button", { name: "Fold all" })[0]!);
    await waitFor(() => expect(back()).toBeNull());
    // Every thread that matches stays selected.
    expect(screen.getByRole("group", { name: / selected$/ }).getAttribute("aria-label")).toBe(
      "5 selected",
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Unfold all" })[0]!);
    await waitFor(() => expect(back()).not.toBeNull());
  });

  it("moves focus to the header checkbox as the banner's link goes while it holds it", async () => {
    serve(bySession, [2]);
    renderAt("/?group=topic");
    const selectAll = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: /^\d+ threads?, select all shown$/,
    });
    // Pressed where focus is, as the keyboard does.
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    fireEvent.click(selectAll);
    // Escape clears the selection, and the banner with it.
    const offer = await screen.findByRole("button", {
      name: /^Select all \d+ threads that match$/,
    });
    offer.focus();
    press("Escape");
    await waitFor(() => {
      expect(offer.isConnected).toBe(false);
      expect(document.activeElement).toBe(selectAll);
    });
    // Going while focus is elsewhere, as on nothing, it leaves focus be.
    fireEvent.click(selectAll);
    const unfocused = await screen.findByRole("button", {
      name: /^Select all \d+ threads that match$/,
    });
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    await waitFor(() => expect(unfocused.isConnected).toBe(false));
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
    // Folding every header leaves no thread shown to go back to.
    fireEvent.click(selectAll);
    fireEvent.click(
      await screen.findByRole("button", { name: /^Select all \d+ threads that match$/ }),
    );
    const back = screen.getByRole("button", { name: /^Select only the \d+ shown$/ });
    back.focus();
    press("z");
    press("m");
    await waitFor(() => {
      expect(back.isConnected).toBe(false);
      expect(document.activeElement).toBe(selectAll);
    });
  });

  it("says how many threads the list holds on the sheet's Show button", async () => {
    serve(bySession, [2]);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Auth one") });
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    const sheet = screen.getByRole("dialog", { hidden: true });
    expect(within(sheet).getAllByRole("button").at(-1)?.textContent).toBe("Show 5 threads");
  });

  it("archives the read threads loaded, whatever their group", async () => {
    serve(bySession);
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    renderAt("/?group=topic");
    fireEvent.click(await screen.findByRole("button", { name: "Archive all read" }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(1));
    expect(api.callsTo("POST", "/threads/actions")[0]?.body).toEqual({
      action: "read_and_archive",
      threads: [
        { thread_id: 43, through: 1 },
        { thread_id: 42, through: 1 },
        { thread_id: 45, through: 1 },
      ],
    });
    // The list loads again.
    await waitFor(() => expect(api.callsTo("GET", "/threads")).toHaveLength(2));
  });
  it("marks read and archives only the threads shown, as Select all takes them, not those under a folded header", async () => {
    serve(bySession);
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Auth one") });
    await clickFold(header("Agent builder Session main"));
    fireEvent.click(await screen.findByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(1));
    // builder/main's are folded away: only reviewer/main's unread thread.
    expect(api.callsTo("POST", "/threads/actions")[0]?.body).toEqual({
      action: "read",
      threads: [{ thread_id: 44, through: 1 }],
    });
    await waitFor(() => expect(api.callsTo("GET", "/threads")).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Archive all read" }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(2));
    expect(api.callsTo("POST", "/threads/actions")[1]?.body).toEqual({
      action: "read_and_archive",
      threads: [{ thread_id: 45, through: 1 }],
    });
  });
});

describe("grouped by session", () => {
  it("folds its rows under each session's header alone, whatever their topics", async () => {
    serve(bySession, [], sessionsAlone(groups));
    renderAt("/?group=session");
    await screen.findByRole("heading", { level: 3, name: titled("Auth one") });
    expect(api.callsTo("GET", "/threads")[0]?.url.searchParams.get("group")).toBe("session");
    expect(outerHeaders()).toEqual([
      "Agent builder Session main",
      "Agent reviewer Session main",
      "Agent builder Session side",
    ]);
    expect(innerHeaders()).toEqual([]);
    expect(rows(3)).toEqual(["Auth one", "Auth two", "Loose", "Review", "Side"]);
  });
});
describe("a header's links", () => {
  it("add the header's group and the mark's filter to the list on screen, folding nothing", async () => {
    serve(bySession, [], sessionsAlone(groups));
    renderAt("/?unread=true&sort=due&group=session");
    await screen.findByRole("heading", { name: titled("Auth one") });
    const entries = window.history.length;
    const blocked = filterLinks("Agent builder Session main")[3];
    fireEvent.click(blocked as HTMLElement);
    // The list's filters change in place, as choosing one does, so going
    // back leaves the list.
    const shown = "/?impact=blocking&unread=true&session=builder/main&sort=due&group=session";
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe(shown));
    expect(window.history.length).toBe(entries);
    await waitFor(() =>
      expect(api.callsTo("GET", "/threads").at(-1)?.url.searchParams.get("impact")).toBe(
        "blocking",
      ),
    );
    const listed = api.callsTo("GET", "/threads").at(-1)?.url.searchParams;
    expect([listed?.get("unread"), listed?.getAll("session"), listed?.get("sort")]).toEqual([
      "true",
      ["builder/main"],
      "due",
    ]);
    // The filters on show as chips, and focus, whose link is gone with the
    // list it was on, moves to Filters.
    expect(screen.getAllByRole("button", { name: /^Remove filter: / })).toHaveLength(3);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Filters/ }));
    // The header it was on stays unfolded.
    await screen.findByRole("heading", { name: titled("Auth one") });
    expect(header("Agent builder Session main").getAttribute("aria-expanded")).toBe("true");
  });

  it("leave focus where it is when they lead to the list on screen", async () => {
    serve(bySession, [], sessionsAlone(groups));
    renderAt("/?session=builder/main&group=session");
    await screen.findByRole("heading", { name: titled("Auth one") });
    const label = within(bar("Agent builder Session main")).getAllByRole("link")[0] as HTMLElement;
    label.focus();
    fireEvent.click(label);
    expect(window.location.search).toBe("?session=builder/main&group=session");
    expect(document.activeElement).toBe(label);
  });

  it("lead from a low priority to the asks at low priority", async () => {
    const rolled = sessionsAlone(groups);
    serve(bySession, [], {
      ...rolled,
      sessions: rolled.sessions.map((each) =>
        each.agent === "reviewer"
          ? { ...each, rollup: rollup(1, { unread: 1, priority: "low" }) }
          : each,
      ),
    });
    renderAt("/?group=session");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(targets("Agent reviewer Session main").at(-1)).toBe(
      "/?priority=low&session=reviewer/main&group=session",
    );
  });

  it("leave the heading going by its button's name alone", async () => {
    serve(bySession, [], sessionsAlone(groups));
    renderAt("/?group=session");
    await screen.findByRole("heading", { name: titled("Auth one") });
    expect(
      screen.getByRole("heading", { level: 2, name: "Agent builder Session main" }),
    ).toBeTruthy();
  });
});

describe("a header's link to a session's page", () => {
  // pages lists, for each header's button named, where its session's page
  // link leads, or null for none.
  const pages = (names: string[]) =>
    names.map((name) => sessionPage(name)?.getAttribute("href") ?? null);

  it("follows a session's label", async () => {
    serve(bySession, [], sessionsAlone(groups));
    renderAt("/?group=session");
    await screen.findByRole("heading", { name: titled("Auth one") });
    expect(pages(outerHeaders())).toEqual([
      "/sessions/builder/main",
      "/sessions/reviewer/main",
      "/sessions/builder/side",
    ]);
    const [label] = filterLinks("Agent builder Session main");
    expect(label?.nextElementSibling).toBe(sessionPage("Agent builder Session main"));
  });

  it("stands on a session's header under its agent, not on the agent's", async () => {
    const byAgent = [bySession[0], bySession[1], bySession[2], bySession[4], bySession[3]].filter(
      (each) => each !== undefined,
    );
    serve(byAgent);
    renderAt("/?group=agent");
    await screen.findByRole("heading", { name: titled("Side") });
    expect(pages(outerHeaders())).toEqual([null, null]);
    expect(pages(innerHeaders())).toEqual(["/sessions/builder/main", "/sessions/builder/side"]);
  });
});

describe("a header's marks under a filter on open asks", () => {
  it("leave Blocked on you and the priority plain, the rest linking", async () => {
    serve(bySession, [], sessionsAlone(groups));
    renderAt("/?impact=assuming&group=session");
    await screen.findByRole("heading", { name: titled("Auth one") });
    expect(targets("Agent builder Session main")).toEqual([
      "/?impact=assuming&session=builder/main&group=session",
      "/?impact=assuming&session=builder/main&group=session",
      "/?impact=assuming&unread=true&session=builder/main&group=session",
    ]);
    expect(bar("Agent builder Session main").querySelector(".flag.danger")).not.toBeNull();
  });
});

describe("grouped by agent", () => {
  // The same threads, as the list grouped by agent gives them.
  const byAgent = [bySession[0], bySession[1], bySession[2], bySession[4], bySession[3]].filter(
    (each) => each !== undefined,
  );

  it("composes each agent from its sessions, its sessions under it when two or more", async () => {
    serve(byAgent);
    renderAt("/?group=agent");
    await screen.findByRole("heading", { name: titled("Side") });
    expect(api.callsTo("GET", "/threads")[0]?.url.searchParams.get("group")).toBe("agent");
    // An agent is quiet only while all its sessions are.
    expect(outerHeaders()).toEqual(["Agent builder", "Agent reviewer"]);
    expect(targets("Agent builder")[0]).toBe("/?agent=builder&group=agent");
    expect(bar("Agent builder").querySelector(".last-seen")).toBeNull();
    expect(bar("Agent reviewer").querySelector(".last-seen.warning")).not.toBeNull();
    // builder has two sessions, each an inner header over its threads;
    // reviewer has one, whose level is skipped.
    expect(innerHeaders()).toEqual(["Session main", "Session side"]);
    expect(targets("Session side")[0]).toBe("/?session=builder/side&group=agent");
    expect(bar("Session side").querySelector(".last-seen.warning")).not.toBeNull();
    // An agent's header shows its badge, and a session's within it its own.
    const badges = (selector: string) =>
      Array.from(document.querySelectorAll(`${selector} .path-badge`)).map(
        (badge) => badge.textContent,
      );
    expect(badges(".group-head > .fold-main > h2")).toEqual(["A", "A"]);
    expect(badges(".subgroup-head > .fold-main > h3")).toEqual(["S", "S"]);
    expect(rows(4)).toEqual(["Auth one", "Auth two", "Loose", "Side"]);
    expect(rows(3)).toEqual(["Review"]);
  });

  it("says an agent is quiet once all its sessions are, last seen when the latest of them was", async () => {
    const later = "2026-10-27T10:00:00.000Z";
    const [main, ...rest] = groups.sessions;
    const quiet =
      main === undefined ? [] : [{ ...main, presence: { last_seen_at: later, quiet: true } }];
    serve(byAgent, [], { sessions: [...quiet, ...rest], truncated: false });
    renderAt("/?group=agent");
    await screen.findByRole("heading", { name: titled("Side") });
    expect(
      bar("Agent builder").querySelector(".last-seen.warning time")?.getAttribute("dateTime"),
    ).toBe(later);
  });

  it("composes no roll-up for an agent whose sessions the list may have left out", async () => {
    // The roll-ups come in the list's order, cut after builder's first
    // session, so builder's may be missing some and reviewer's are missing.
    serve(byAgent, [], { sessions: groups.sessions.slice(0, 1), truncated: true });
    renderAt("/?group=agent");
    await screen.findByRole("heading", { name: titled("Side") });
    expect(outerHeaders()).toEqual(["Agent builder", "Agent reviewer"]);
    expect(bar("Agent builder").querySelector(".roll-up")).toBeNull();
    expect(bar("Agent reviewer").querySelector(".roll-up")).toBeNull();
    expect(innerHeaders()).toEqual(["Session main", "Session side"]);
    expect(bar("Session main").querySelector(".roll-up")).not.toBeNull();
    expect(bar("Session side").querySelector(".roll-up")).toBeNull();
  });
});

describe("grouped by session group", () => {
  const billing = { id: 4, name: "Billing" };
  // builder's two sessions in Billing, which their first thread places
  // first, and reviewer/main in no group.
  const [authOne, authTwo, loose, review, side] = bySession.map((thread): ListedThread =>
    thread.agent === "builder" ? { ...thread, group: billing } : thread,
  );
  const inGroups = [authOne, authTwo, loose, side, review].filter((each) => each !== undefined);
  const [main, reviewer, sideRollup] = sessionsAlone(groups).sessions;
  const grouped: ThreadGroups = {
    sessions: [main, sideRollup, reviewer].flatMap((each) =>
      each === undefined ? [] : [each.agent === "builder" ? { ...each, group: billing } : each],
    ),
    truncated: false,
  };
  const innermostHeaders = () => namesOf(".subgroup-head > .fold-main > h4");

  it("folds the sessions under their group's header, each group composed from its sessions", async () => {
    serve(inGroups, [], grouped);
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { level: 4, name: titled("Auth one") });
    expect(api.callsTo("GET", "/threads")[0]?.url.searchParams.get("group")).toBe("session_group");
    expect(outerHeaders()).toEqual(["Group Billing", "No group"]);
    // A group links to its threads by its id, and no group as none.
    expect(targets("Group Billing")[0]).toBe("/?session_group=4&group=session_group");
    expect(targets("No group")[0]).toBe("/?session_group=none&group=session_group");
    expect(innerHeaders()).toEqual([
      "Agent builder Session main",
      "Agent builder Session side",
      "Agent reviewer Session main",
    ]);
    expect(targets("Agent builder Session main")[0]).toBe(
      "/?session=builder/main&group=session_group",
    );
    // The sessions' threads sit beneath them, whatever their topics.
    expect(innermostHeaders()).toEqual([]);
    expect(rows(4)).toEqual(["Auth one", "Auth two", "Loose", "Side", "Review"]);
  });

  it("keeps a group's fold by its id, so it stays collapsed once renamed", async () => {
    serve(inGroups, [], grouped);
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { name: titled("Auth one") });
    await clickFold(header("Group Billing"));
    expect(screen.queryByRole("heading", { name: titled("Auth one") })).toBeNull();
    cleanup();
    api = new FakeApi();
    const ledger = { id: 4, name: "Ledger" };
    serve(
      inGroups.map((thread) =>
        thread.group === undefined ? thread : { ...thread, group: ledger },
      ),
      [],
      {
        ...grouped,
        sessions: grouped.sessions.map((each) =>
          each.group === undefined ? each : { ...each, group: ledger },
        ),
      },
    );
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(header("Group Ledger").getAttribute("aria-expanded")).toBe("false");
  });

  it("leaves the sessions heading the list while every one is in one group", async () => {
    const allBilling = bySession.map((thread) => ({ ...thread, group: billing }));
    serve(allBilling, [], {
      sessions: sessionsAlone(groups).sessions.map((each) => ({ ...each, group: billing })),
      truncated: false,
    });
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { level: 3, name: titled("Auth one") });
    expect(outerHeaders()).toHaveLength(3);
    expect(outerHeaders()[0]).toBe("Agent builder Session main");
  });

  it("leaves the groups out grouped by session, though sessions are in them", async () => {
    serve(inGroups, [], grouped);
    renderAt("/?group=session");
    await screen.findByRole("heading", { level: 3, name: titled("Auth one") });
    expect(outerHeaders()).toEqual([
      "Agent builder Session main",
      "Agent builder Session side",
      "Agent reviewer Session main",
    ]);
  });

  it("composes no roll-up for a group whose sessions the list may have left out", async () => {
    serve(inGroups, [], { sessions: grouped.sessions.slice(0, 1), truncated: true });
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(outerHeaders()).toEqual(["Group Billing", "No group"]);
    expect(bar("Group Billing").querySelector(".roll-up")).toBeNull();
    expect(bar("No group").querySelector(".roll-up")).toBeNull();
  });
});
