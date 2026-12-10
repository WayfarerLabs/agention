import type { Rollup, ThreadGroups, ThreadSummary } from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sinceTime } from "../../format.tsx";
import type { ListedThread } from "./listing.ts";
import {
  clickFold,
  FakeApi,
  failure,
  renderAt,
  settle,
  threadSummary,
  titled,
  titleOf,
} from "../../test-support.tsx";
import { clearScreen, hide, show, showAll } from "../../test-screen.ts";
import { type ListServed, listReply } from "../../test-thread-list.ts";

let api: FakeApi;

// Every session's place is on screen, so each unfolded loads its threads,
// but in the tests of loading as the screen comes near.
beforeEach(() => {
  api = new FakeApi();
  showAll();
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

// serve answers the list as the server does from the threads given, in the
// list's order, carrying the roll-ups given, each session's threads in pages
// of pageSize, with what else ListServed sets.
function serve(
  threads: ThreadSummary[],
  { rolled = groups, ...served }: { rolled?: ThreadGroups } & Omit<ListServed, "groups"> = {},
) {
  api.on("GET", "/threads", listReply(threads, { groups: rolled, ...served }));
}

// sessionCalls lists the requests for a session's threads, by the session
// each names.
const sessionCalls = () =>
  api
    .callsTo("GET", "/threads")
    .flatMap((call) => call.url.searchParams.getAll("session"))
    .sort();

// header finds a group's disclosure button, by what it heads.
const header = (label: string) => screen.getByRole("button", { name: label });
// bar is the header's bar, holding its label and its roll-up.
const bar = (label: string) => header(label).closest(".group-head, .subgroup-head") as HTMLElement;
// selectedOn says how many of a header's threads its bar says are selected,
// if it says.
const selectedOn = (label: string) =>
  bar(label).querySelector(".roll-up-selected")?.textContent ?? null;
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

// The button confirming an open question.
const confirmation = () =>
  within(document.querySelector(".bar-confirm") as HTMLElement).getAllByRole<HTMLButtonElement>(
    "button",
  )[0] as HTMLButtonElement;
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

  it("pages each session on its own, with its own Show more", async () => {
    serve(bySession, { pageSize: 1 });
    renderAt("/?unread=true&group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    // The list's own request asks for its roll-ups alone.
    expect(api.callsTo("GET", "/threads")[0]?.url.searchParams.get("limit")).toBe("1");
    expect(outerHeaders()).toEqual([
      "Agent builder Session main",
      "Agent reviewer Session main",
      "Agent builder Session side",
    ]);
    expect(rows(4)).toEqual(["Auth one"]);
    // Each session asks for the list as the view names it, its own session
    // the one filter on sessions.
    const asked = api
      .callsTo("GET", "/threads")
      .find((call) => call.url.searchParams.get("session") === "builder/main");
    expect(asked?.url.searchParams.get("group")).toBe("topic");
    expect(asked?.url.searchParams.get("unread")).toBe("true");
    expect(asked?.url.searchParams.has("cursor")).toBe(false);
    // Only builder/main holds more, so it alone offers more, named for it.
    const more = screen.getAllByRole("button", { name: /^Show more/ });
    expect(more.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Show more of Agent builder Session main",
    ]);
    fireEvent.click(more[0]!);
    await screen.findByRole("heading", { name: titled("Auth two") });
    expect(api.callsTo("GET", "/threads").at(-1)?.url.searchParams.getAll("session")).toEqual([
      "builder/main",
    ]);
    expect(api.callsTo("GET", "/threads").at(-1)?.url.searchParams.get("cursor")).toBe("1");
    fireEvent.click(
      screen.getByRole("button", { name: "Show more of Agent builder Session main" }),
    );
    await screen.findByRole("heading", { name: titled("Loose") });
    expect(rows(4)).toEqual(["Auth one", "Auth two", "Loose"]);
    expect(rows(3)).toEqual(["Review", "Side"]);
    expect(screen.queryByRole("button", { name: /^Show more/ })).toBeNull();
  });

  it("reloads its roll-ups and every session loaded as it refreshes, each keeping its pages", async () => {
    serve(bySession, { pageSize: 1 });
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    fireEvent.click(
      screen.getByRole("button", { name: "Show more of Agent builder Session main" }),
    );
    await screen.findByRole("heading", { name: titled("Auth two") });
    const before = api.callsTo("GET", "/threads").length;
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(api.callsTo("GET", "/threads").length).toBe(before + 5));
    const reloaded = api
      .callsTo("GET", "/threads")
      .slice(before)
      .map((call) => [
        call.url.searchParams.get("session") ?? "list",
        call.url.searchParams.get("cursor") ?? "first",
      ])
      .sort();
    expect(reloaded).toEqual([
      ["builder/main", "1"],
      ["builder/main", "first"],
      ["builder/side", "first"],
      ["list", "first"],
      ["reviewer/main", "first"],
    ]);
    expect(rows(4)).toEqual(["Auth one", "Auth two"]);
  });

  it("reloads on its timer only the sessions unfolded and near the screen, any other once it is back", async () => {
    // Forty sessions of a thread each, every one on screen.
    const many = Array.from({ length: 40 }, (_, index) =>
      threadSummary({ session: `s${index}`, id: 100 + index, title: `Thread ${index}` }),
    );
    // Their roll-ups as the fake server works them out.
    api.on("GET", "/threads", listReply(many));
    renderAt("/?group=session");
    await screen.findByRole("heading", { name: titled("Thread 39") });
    await settle();
    // What a tick of the list's timer asks for, as the page regains focus.
    const asked = async (act: () => void) => {
      const before = api.callsTo("GET", "/threads").length;
      act();
      await settle();
      return api
        .callsTo("GET", "/threads")
        .slice(before)
        .map((call) => call.url.searchParams.get("session")?.replace("builder/", "") ?? "list");
    };
    const tick = () => fireEvent(window, new Event("focus"));
    const place = (session: string) =>
      header(`Agent builder Session ${session}`)
        .closest(".group")
        ?.querySelector(".session-threads") as HTMLElement;
    expect(await asked(tick)).toHaveLength(41);
    // Scrolled so all but five are far from the screen, a tick reloads the
    // five alone, and a session folded away is not reloaded either.
    hide(...many.slice(5).map((thread) => place(thread.session)));
    expect((await asked(tick)).sort()).toEqual(["list", "s0", "s1", "s2", "s3", "s4"]);
    await clickFold(header("Agent builder Session s0"));
    expect((await asked(tick)).sort()).toEqual(["list", "s1", "s2", "s3", "s4"]);
    // Each that missed a tick reloads once it is back, and once only.
    expect(await asked(() => show(place("s7")))).toEqual(["s7"]);
    expect(await asked(() => show(place("s7")))).toEqual([]);
    expect(await asked(() => fireEvent.click(header("Agent builder Session s0")))).toEqual(["s0"]);
    // One that missed none asks for nothing as it comes back.
    expect(await asked(() => hide(place("s1")))).toEqual([]);
    expect(await asked(() => show(place("s1")))).toEqual([]);
  });

  it("reloads a session whose first page is still on its way, its older answer passed over", async () => {
    // builder/main's first answer, which still holds Loose, waits; by the
    // next, Loose has left the list.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    api.on("GET", "/threads", async (call) => {
      if (call.url.searchParams.get("session") !== "builder/main") {
        return listReply(bySession)(call);
      }
      asked += 1;
      if (asked === 1) {
        await held;
        return listReply(bySession)(call);
      }
      return listReply(bySession.filter((thread) => thread.title !== "Loose"))(call);
    });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    fireEvent(window, new Event("focus"));
    await screen.findByRole("heading", { name: titled("Auth one") });
    release();
    await settle();
    expect(rows(4)).toEqual(["Auth one", "Auth two"]);
  });

  it("heads every session the roll-ups list, those with no thread loaded among them", async () => {
    serve(bySession);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    // Unfolded below the screen, a session loads nothing until it comes near.
    cleanup();
    clearScreen();
    api = new FakeApi();
    serve(bySession);
    renderAt("/?group=topic");
    await waitFor(() =>
      expect(outerHeaders()).toEqual([
        "Agent builder Session main",
        "Agent reviewer Session main",
        "Agent builder Session side",
      ]),
    );
    await settle();
    expect(sessionCalls()).toEqual([]);
    expect(rows(3)).toEqual([]);
    // Each still shows its roll-up.
    expect(bar("Agent reviewer Session main").querySelector(".roll-up")).not.toBeNull();
    // Coming near the screen, a session loads its own threads.
    const reviewer = header("Agent reviewer Session main").closest(".group") as HTMLElement;
    show(reviewer.querySelector(".session-threads") as HTMLElement);
    await screen.findByRole("heading", { name: titled("Review") });
    expect(sessionCalls()).toEqual(["reviewer/main"]);
    expect(rows(3)).toEqual(["Review"]);
  });

  it("loads nothing for a folded session, and nothing but the list's own request folded whole", async () => {
    window.localStorage.setItem(
      "agention.collapsed-groups.topic",
      JSON.stringify({ all: "folded", except: [] }),
    );
    serve(bySession);
    renderAt("/?group=topic");
    await waitFor(() => expect(outerHeaders()).toHaveLength(3));
    await settle();
    expect(api.callsTo("GET", "/threads")).toHaveLength(1);
    expect(sessionCalls()).toEqual([]);
    // Unfolding one loads its threads alone.
    await clickFold(header("Agent reviewer Session main"));
    await screen.findByRole("heading", { name: titled("Review") });
    expect(sessionCalls()).toEqual(["reviewer/main"]);
  });

  it("notes when the roll-ups left sessions out, and only then", async () => {
    serve(bySession, { rolled: { sessions: groups.sessions.slice(0, 2), truncated: true } });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(outerHeaders()).toEqual(["Agent builder Session main", "Agent reviewer Session main"]);
    expect(screen.getByRole("note")).toBeTruthy();
    // Grouped by topic, the roll-ups say they left something out when they
    // left out topics alone, every session listed.
    cleanup();
    api = new FakeApi();
    const [main, ...rest] = groups.sessions;
    serve(bySession, {
      rolled: {
        sessions: [
          ...(main === undefined ? [] : [{ ...main, topics: main.topics?.slice(0, 1) ?? [] }]),
          ...rest,
        ],
        truncated: true,
      },
    });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    expect(outerHeaders()).toHaveLength(3);
    expect(screen.queryByRole("note")).toBeNull();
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
    expect(await screen.findByRole("heading", { name: titled("Auth one") })).toBeTruthy();
    // Grouped another way, the headers are its own.
    await clickFold(header("Agent builder Session main"));
    cleanup();
    renderAt("/?group=agent");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(header("Agent builder").getAttribute("aria-expanded")).toBe("true");
  });

  it("selects the whole list from the header checkbox, the threads under a folded header among them, which its header counts", async () => {
    serve(bySession);
    api.on("POST", "/threads/actions/matching", {
      body: { acted: [], declined: [], kept: [] },
    });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    await clickFold(header("Agent builder Session main"));
    await new Promise((resolve) => setTimeout(resolve));
    const selectAll = screen.getByRole<HTMLInputElement>("checkbox", {
      name: /^\d+ threads?, select all$/,
    });
    fireEvent.click(selectAll);
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    expect(selectAll.checked).toBe(true);
    expect(screen.getByRole("group", { name: "5 selected" })).toBeTruthy();
    // The folded header says how many of its threads are selected; one
    // unfolded shows its rows instead.
    expect(selectedOn("Agent builder Session main")).toBe("3 selected");
    expect(selectedOn("Agent reviewer Session main")).toBeNull();
    // Unselecting one leaves every other, those folded away among them.
    fireEvent.click(screen.getByRole("checkbox", { name: titled("Review") }));
    expect(selectAll.indeterminate).toBe(true);
    expect(screen.getByRole("group", { name: "4 selected" })).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole("group", { name: / selected$/ })).getByRole("button", {
        name: "Mark read",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1));
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toMatchObject({
      expected: 5,
      except: [{ thread_id: 44 }],
    });
  });

  it("acts on every thread that matches but those unselected while a session holds threads not loaded", async () => {
    serve(bySession, { pageSize: 2 });
    api.on("POST", "/threads/actions/matching", {
      body: { acted: [], declined: [], kept: [] },
    });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    fireEvent.click(screen.getAllByRole("button", { name: "Fold all" })[0]!);
    await waitFor(() =>
      expect(header("Agent builder Session main").getAttribute("aria-expanded")).toBe("false"),
    );
    await new Promise((resolve) => setTimeout(resolve));
    const selectAll = screen.getByRole<HTMLInputElement>("checkbox", {
      name: /^\d+ threads?, select all$/,
    });
    // With every header folded, it still selects the whole list.
    expect(selectAll.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(selectAll);
    expect(screen.getByRole("group", { name: "5 selected" })).toBeTruthy();
    expect(selectedOn("Agent reviewer Session main")).toBe("1 selected");
    fireEvent.click(screen.getAllByRole("button", { name: "Unfold all" })[0]!);
    fireEvent.click(await screen.findByRole("checkbox", { name: titled("Review") }));
    await clickFold(header("Agent reviewer Session main"));
    expect(selectedOn("Agent reviewer Session main")).toBeNull();
    fireEvent.click(
      within(screen.getByRole("group", { name: "4 selected" })).getByRole("button", {
        name: "Mark read",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1));
    expect(api.callsTo("POST", "/threads/actions/matching")[0]?.body).toMatchObject({
      action: "read",
      expected: 5,
      except: [{ thread_id: 44 }],
    });
  });

  it("neither draws checked nor counts in a header a thread arriving after the whole list was selected, wherever it lands", async () => {
    serve(bySession);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    await clickFold(header("Agent builder Session main"));
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    expect(selectedOn("Agent builder Session main")).toBe("3 selected");
    const [main, reviewer, side] = groups.sessions;
    // serveSince serves the list moved on, with threads started since in
    // reviewer/main and in builder/main as given, each counted in its
    // session's roll-up as started since.
    const serveSince = (inReviewer: ThreadSummary[], inMain: ThreadSummary[], asOf: string) =>
      serve([...inMain, ...bySession.slice(0, 3), ...inReviewer, ...bySession.slice(3)], {
        asOf,
        startedSince: [...inReviewer, ...inMain].map((thread) => thread.id),
        rolled: {
          sessions: [
            { ...main!, rollup: rollup(3 + inMain.length, { started_since_count: inMain.length }) },
            {
              ...reviewer!,
              rollup: rollup(1 + inReviewer.length, { started_since_count: inReviewer.length }),
            },
            { ...side!, rollup: rollup(1, { started_since_count: 0 }) },
          ],
          truncated: false,
        },
      });
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    // One lands elsewhere, in reviewer/main.
    const arrived = threadSummary({ agent: "reviewer", id: 46, title: "Arrived since" });
    serveSince([arrived], [], "as-of-1");
    fireEvent.focus(window);
    await screen.findByRole("heading", { name: titled("Arrived since") });
    const arrivedBox = screen.getByRole<HTMLInputElement>("checkbox", {
      name: titled("Arrived since"),
    });
    expect([arrivedBox.checked, arrivedBox.disabled]).toEqual([false, true]);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: titled("Review") }).checked).toBe(
      true,
    );
    expect(selectedOn("Agent builder Session main")).toBe("3 selected");
    await clickFold(header("Agent reviewer Session main"));
    expect(selectedOn("Agent reviewer Session main")).toBe("1 selected");
    // Then one lands in the folded builder/main itself.
    const builderArrived = threadSummary({ id: 47, title: "Builder arrived", topic: "auth" });
    serveSince([arrived], [builderArrived], "as-of-2");
    fireEvent.focus(window);
    await waitFor(() =>
      expect(bar("Agent builder Session main").querySelector(".roll-up-count")?.textContent).toBe(
        "4 threads",
      ),
    );
    expect(selectedOn("Agent builder Session main")).toBe("3 selected");
    expect(selectedOn("Agent reviewer Session main")).toBe("1 selected");
    expect(screen.getByRole("group", { name: "5 selected" })).toBeTruthy();
  });

  it("keeps the threads picked through Fold all, each folded header counting its own", async () => {
    serve(bySession);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    fireEvent.click(screen.getByRole("checkbox", { name: titled("Auth one") }));
    fireEvent.click(screen.getByRole("checkbox", { name: titled("Side") }));
    fireEvent.click(screen.getAllByRole("button", { name: "Fold all" })[0]!);
    await waitFor(() =>
      expect(header("Agent builder Session main").getAttribute("aria-expanded")).toBe("false"),
    );
    const selectAll = screen.getByRole<HTMLInputElement>("checkbox", {
      name: /^\d+ threads?, select all$/,
    });
    expect(selectAll.indeterminate).toBe(true);
    expect(screen.getByRole("group", { name: "2 selected" })).toBeTruthy();
    expect(
      [
        "Agent builder Session main",
        "Agent reviewer Session main",
        "Agent builder Session side",
      ].map(selectedOn),
    ).toEqual(["1 selected", null, "1 selected"]);
    // Clearing from the bar sends focus to the checkbox, which keeps it.
    const clear = within(screen.getByRole("group", { name: "2 selected" })).getByRole("button", {
      name: "Clear selection",
    });
    clear.focus();
    fireEvent.click(clear);
    await waitFor(() => expect(document.activeElement).toBe(selectAll));
    expect(selectedOn("Agent builder Session main")).toBeNull();
  });

  it("shows a session folded away and unfolded again as it had loaded, loading nothing meanwhile", async () => {
    serve(bySession, { pageSize: 1 });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    fireEvent.click(
      screen.getByRole("button", { name: "Show more of Agent builder Session main" }),
    );
    await screen.findByRole("heading", { name: titled("Auth two") });
    const before = api.callsTo("GET", "/threads").length;
    await clickFold(header("Agent builder Session main"));
    await clickFold(header("Agent builder Session main"));
    // Its two pages show at once, and it asks for nothing, having missed
    // no reload.
    expect(rows(4)).toEqual(["Auth one", "Auth two"]);
    await settle();
    expect(api.callsTo("GET", "/threads")).toHaveLength(before);
  });

  it("loads again as the whole list is selected, so a session's page loaded since the list's own answer marks a thread started since", async () => {
    serve(bySession, { pageSize: 2 });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Auth two") });
    // A thread starts in builder/main after the list's own answer, and the
    // session's next page, loaded before anything is selected, holds it.
    const arrived = threadSummary({ id: 47, title: "Arrived since" });
    serve([...bySession.slice(0, 3), arrived, ...bySession.slice(3)], {
      pageSize: 2,
      startedSince: [arrived.id],
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Show more of Agent builder Session main" }),
    );
    await screen.findByRole("heading", { name: titled("Arrived since") });
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLInputElement>("checkbox", { name: titled("Arrived since") }).disabled,
      ).toBe(true),
    );
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", { name: titled("Arrived since") }).checked,
    ).toBe(false);
  });

  it("keeps a folded agent's header, which composes its sessions' roll-ups, to an exact count as a thread arrives", async () => {
    const rolled = sessionsAlone(groups);
    serve(bySession, { rolled });
    renderAt("/?group=agent");
    await screen.findByRole("heading", { name: titled("Side") });
    await clickFold(header("Agent builder"));
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    expect(selectedOn("Agent builder")).toBe("4 selected");
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    // A thread starts in builder/side, which the agent's roll-up takes in.
    const arrived = threadSummary({ session: "side", id: 47, title: "Arrived since" });
    const [main, reviewer, side] = rolled.sessions;
    serve([...bySession, arrived], {
      asOf: "as-of-1",
      startedSince: [arrived.id],
      rolled: {
        sessions: [
          { ...main!, rollup: { ...main!.rollup, started_since_count: 0 } },
          { ...reviewer!, rollup: { ...reviewer!.rollup, started_since_count: 0 } },
          { ...side!, rollup: { ...side!.rollup, threads: 2, started_since_count: 1 } },
        ],
        truncated: false,
      },
    });
    fireEvent.focus(window);
    await waitFor(() =>
      expect(bar("Agent builder").querySelector(".roll-up-count")?.textContent).toBe("5 threads"),
    );
    expect(selectedOn("Agent builder")).toBe("4 selected");
  });

  it("counts a thread unselected under the topic it is in now, once it has moved", async () => {
    serve(bySession);
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: titled("Auth two") }));
    // The list loads again as the whole list is selected; that load is done.
    await settle();
    // Auth two leaves its topic, which the roll-ups and the rows now say.
    const [authOne, authTwo, loose, ...rest] = bySession;
    const [main, ...others] = groups.sessions;
    serve([authOne!, { ...authTwo!, topic: undefined }, loose!, ...rest], {
      asOf: "as-of-1",
      rolled: {
        sessions: [
          {
            ...main!,
            topics: [
              { topic: "auth", rollup: rollup(1, { started_since_count: 0 }) },
              { rollup: rollup(2, { started_since_count: 0 }) },
            ],
          },
          ...others,
        ],
        truncated: false,
      },
    });
    fireEvent.focus(window);
    await waitFor(() =>
      expect(bar("No topic").querySelector(".roll-up-count")?.textContent).toBe("2 threads"),
    );
    await clickFold(header("No topic"));
    expect(selectedOn("No topic")).toBe("1 selected");
    await clickFold(header("Topic auth"));
    expect(selectedOn("Topic auth")).toBe("1 selected");
    // Loaded no more, it is counted as it was last loaded, in its new topic.
    const rolledNow = {
      sessions: [
        {
          ...main!,
          topics: [
            { topic: "auth", rollup: rollup(1, { started_since_count: 0 }) },
            { rollup: rollup(2, { started_since_count: 0 }) },
          ],
        },
        ...others,
      ],
      truncated: false,
    };
    serve([authOne!, loose!, ...rest], { asOf: "as-of-2", rolled: rolledNow });
    fireEvent.focus(window);
    await settle();
    expect(screen.queryByRole("heading", { name: titled("Auth two") })).toBeNull();
    expect(selectedOn("No topic")).toBe("1 selected");
    expect(selectedOn("Topic auth")).toBe("1 selected");
  });

  it("asks about the whole list while a session's page failed to load under the pin, its Confirm waiting until it loads again", async () => {
    const reply = listReply(bySession);
    let failing = true;
    api.on("GET", "/threads", (call) =>
      failing &&
      call.url.searchParams.has("started_since") &&
      call.url.searchParams.getAll("session").includes("builder/main")
        ? failure("internal", "the session could not be read")
        : reply(call),
    );
    api.on("POST", "/threads/actions/matching", {
      body: { acted: [], declined: [], kept: [] },
    });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await screen.findByRole("button", { name: "Try again" });
    const bar = () => screen.getByRole("group", { name: "5 selected" });
    fireEvent.click(within(bar()).getByRole("button", { name: "Mark read" }));
    // It asks, its Confirm waiting, and pressed, sends nothing and says why.
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(confirmation().getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(confirmation());
    expect(api.callsTo("POST", "/threads/actions/matching")).toEqual([]);
    expect(screen.getByRole("status").textContent).not.toBe("");
    // Tried again, it loads, and Confirm acts.
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
    expect(confirmation().getAttribute("aria-disabled")).toBeNull();
    // Ready, Confirm no longer says it waits.
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(confirmation());
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1));
  });

  it("leaves no word of a waiting Confirm once the whole list is let go", async () => {
    const reply = listReply(bySession);
    api.on("GET", "/threads", (call) =>
      call.url.searchParams.has("started_since") &&
      call.url.searchParams.getAll("session").includes("builder/main")
        ? failure("internal", "the session could not be read")
        : reply(call),
    );
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    const head = () => screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ });
    fireEvent.click(head());
    await screen.findByRole("button", { name: "Try again" });
    const bar = () => screen.getByRole("group", { name: "5 selected" });
    fireEvent.click(within(bar()).getByRole("button", { name: "Mark read" }));
    fireEvent.click(confirmation());
    expect(screen.getByRole("status").textContent).not.toBe("");
    // Let go from the header, the bar goes, and what it said with it.
    fireEvent.click(head());
    await waitFor(() => expect(screen.queryByRole("group", { name: "5 selected" })).toBeNull());
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("sets aside a session's answer read before the pin, so its arrival is not drawn checked", async () => {
    const reply = listReply(bySession);
    let release = () => {};
    let holding = true;
    // builder/main's first page is held until the test lets it go.
    api.on("GET", "/threads", (call) => {
      const answer = reply(call);
      return holding && call.url.searchParams.getAll("session").includes("builder/main")
        ? new Promise((resolve) => (release = () => resolve(answer)))
        : answer;
    });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    const place = header("Agent builder Session main")
      .closest(".group")
      ?.querySelector(".session-threads") as HTMLElement;
    // Scrolled far away while it loads, the pin is taken.
    hide(place);
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await settle();
    holding = false;
    release();
    await settle();
    // Its answer, read before the pin, is set aside, so no row of it shows
    // unmarked as though selected.
    expect(screen.queryByRole("heading", { name: titled("Auth one") })).toBeNull();
    // Back near the screen, it loads under the pin.
    show(place);
    await screen.findByRole("heading", { name: titled("Auth one") });
    expect(
      api
        .callsTo("GET", "/threads")
        .filter((call) => call.url.searchParams.getAll("session").includes("builder/main"))
        .at(-1)
        ?.url.searchParams.has("started_since"),
    ).toBe(true);
  });

  it("holds an open question's Confirm while a session coming near loads under the pin", async () => {
    const reply = listReply(bySession);
    let release = () => {};
    let holding = false;
    api.on("GET", "/threads", (call) => {
      const answer = reply(call);
      return holding && call.url.searchParams.getAll("session").includes("builder/side")
        ? new Promise((resolve) => (release = () => resolve(answer)))
        : answer;
    });
    api.on("POST", "/threads/actions/matching", {
      body: { acted: [], declined: [], kept: [] },
    });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    const place = header("Agent builder Session side")
      .closest(".group")
      ?.querySelector(".session-threads") as HTMLElement;
    hide(place);
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await settle();
    const bar = () => screen.getByRole("group", { name: "5 selected" });
    fireEvent.click(within(bar()).getByRole("button", { name: "Mark read" }));
    const waiting = () => confirmation().getAttribute("aria-disabled") === "true";
    expect(waiting()).toBe(false);
    // builder/side, marked stale as the pin was taken, comes near and loads.
    holding = true;
    show(place);
    await waitFor(() => expect(waiting()).toBe(true));
    // Focus stays on Confirm as it waits.
    expect(document.activeElement).toBe(confirmation());
    fireEvent.click(confirmation());
    expect(api.callsTo("POST", "/threads/actions/matching")).toEqual([]);
    holding = false;
    release();
    await waitFor(() => expect(waiting()).toBe(false));
    fireEvent.click(confirmation());
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions/matching")).toHaveLength(1));
  });

  it("loads nothing for a folded session as the whole list is selected, and asks without it", async () => {
    serve(bySession);
    api.on("POST", "/threads/actions/matching", {
      body: { acted: [], declined: [], kept: [] },
    });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    await clickFold(header("Agent builder Session main"));
    await settle();
    const before = api.callsTo("GET", "/threads").length;
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    await settle();
    expect(
      api
        .callsTo("GET", "/threads")
        .slice(before)
        .flatMap((call) => call.url.searchParams.getAll("session")),
    ).not.toContain("builder/main");
    fireEvent.click(
      within(screen.getByRole("group", { name: "5 selected" })).getByRole("button", {
        name: "Mark read",
      }),
    );
    // It asks, its Confirm enabled.
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(confirmation().getAttribute("aria-disabled")).toBeNull();
  });

  it.each(["folded", "far from the screen"])(
    "is not held up by a session that left the list and came back %s",
    async (how) => {
      serve(bySession);
      api.on("POST", "/threads/actions/matching", {
        body: { acted: [], declined: [], kept: [] },
      });
      renderAt("/?group=topic");
      await screen.findByRole("heading", { name: titled("Side") });
      if (how === "folded") {
        await clickFold(header("Agent builder Session side"));
        await settle();
      }
      // builder/side, its rows loaded, leaves the list as its thread stops
      // matching.
      const [main, reviewer] = groups.sessions;
      serve(bySession.slice(0, 4), {
        rolled: { sessions: [main!, reviewer!], truncated: false },
      });
      fireEvent.focus(window);
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Agent builder Session side" })).toBeNull(),
      );
      fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
      await settle();
      if (how !== "folded") {
        // Only the sessions on screen now stay there.
        const near = [...document.querySelectorAll(".session-threads")];
        clearScreen();
        show(...near);
      }
      // It comes back with the rows it loaded before the pin.
      serve(bySession);
      fireEvent.focus(window);
      await screen.findByRole("button", { name: "Agent builder Session side" });
      await settle();
      fireEvent.click(
        within(screen.getByRole("group", { name: / selected$/ })).getByRole("button", {
          name: "Mark read",
        }),
      );
      // It asks, its Confirm enabled.
      expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
      expect(confirmation().getAttribute("aria-disabled")).toBeNull();
    },
  );

  it("keeps the header checkbox available with every header folded and the whole list selected, to clear it", async () => {
    serve(bySession, { pageSize: 2 });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    const selectAll = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: /^\d+ threads?, select all$/,
    });
    fireEvent.click(selectAll);
    fireEvent.click(screen.getAllByRole("button", { name: "Fold all" })[0]!);
    await waitFor(() =>
      expect(header("Agent builder Session main").getAttribute("aria-expanded")).toBe("false"),
    );
    await new Promise((resolve) => setTimeout(resolve));
    expect(selectAll.checked).toBe(true);
    fireEvent.click(selectAll);
    await waitFor(() => expect(screen.queryByRole("group", { name: / selected$/ })).toBeNull());
  });

  it("says how many threads the list holds on the sheet's Show button", async () => {
    serve(bySession, { pageSize: 2 });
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
    await screen.findByRole("heading", { name: titled("Side") });
    fireEvent.click(screen.getByRole("button", { name: "Archive all read" }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(1));
    expect(api.callsTo("POST", "/threads/actions")[0]?.body).toEqual({
      action: "read_and_archive",
      threads: [
        { thread_id: 43, through: 1 },
        { thread_id: 42, through: 1 },
        { thread_id: 45, through: 1 },
      ],
    });
    // The list loads again: its roll-ups, and every session loaded.
    await waitFor(() => expect(api.callsTo("GET", "/threads")).toHaveLength(8));
    expect(sessionCalls()).toEqual([
      "builder/main",
      "builder/main",
      "builder/side",
      "builder/side",
      "reviewer/main",
      "reviewer/main",
    ]);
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
    // The list loads again: its roll-ups, and every session loaded, none
    // folded away.
    await waitFor(() => expect(api.callsTo("GET", "/threads")).toHaveLength(7));
    expect(sessionCalls().filter((session) => session === "builder/main")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Archive all read" }));
    await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(2));
    expect(api.callsTo("POST", "/threads/actions")[1]?.body).toEqual({
      action: "read_and_archive",
      threads: [{ thread_id: 45, through: 1 }],
    });
  });
  it("says threads remain after a bulk mark with a session folded, whether it folded before or after loading", async () => {
    const markAllRead = async (marks: number) => {
      fireEvent.click(await screen.findByRole("button", { name: "Mark all read" }));
      await waitFor(() => expect(api.callsTo("POST", "/threads/actions")).toHaveLength(marks));
      await waitFor(() => expect(screen.getByRole("status").textContent).not.toBe(""));
      return screen.getByRole("status").textContent;
    };
    serve(bySession);
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    // Every thread loaded and shown, nothing remains.
    const whole = await markAllRead(1);
    // Folded once loaded, its threads remain, which the bar says.
    await clickFold(header("Agent builder Session main"));
    const foldedLoaded = await markAllRead(2);
    expect(foldedLoaded).not.toBe(whole);
    // Folded before loading, the bar says the same.
    cleanup();
    api = new FakeApi();
    serve(bySession);
    api.on("POST", "/threads/actions", { body: { acted: [], declined: [], kept: [] } });
    renderAt("/?group=topic");
    await screen.findByRole("heading", { name: titled("Side") });
    expect(await markAllRead(1)).toBe(foldedLoaded);
  });
});

describe("grouped by session", () => {
  it("folds its rows under each session's header alone, whatever their topics", async () => {
    serve(bySession, { rolled: sessionsAlone(groups) });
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
    // A session's own request leaves the grouping out, which orders one
    // session as the flat list does; grouped by topic it keeps it.
    const sessionRequests = api
      .callsTo("GET", "/threads")
      .filter((call) => call.url.searchParams.has("session"));
    expect(sessionRequests).toHaveLength(3);
    expect(sessionRequests.map((call) => call.url.searchParams.has("group"))).toEqual([
      false,
      false,
      false,
    ]);
  });
});
describe("a header's links", () => {
  it("add the header's group and the mark's filter to the list on screen, folding nothing", async () => {
    serve(bySession, { rolled: sessionsAlone(groups) });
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
    serve(bySession, { rolled: sessionsAlone(groups) });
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
    serve(bySession, {
      rolled: {
        ...rolled,
        sessions: rolled.sessions.map((each) =>
          each.agent === "reviewer"
            ? { ...each, rollup: rollup(1, { unread: 1, priority: "low" }) }
            : each,
        ),
      },
    });
    renderAt("/?group=session");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(targets("Agent reviewer Session main").at(-1)).toBe(
      "/?priority=low&session=reviewer/main&group=session",
    );
  });

  it("leave the heading going by its button's name alone", async () => {
    serve(bySession, { rolled: sessionsAlone(groups) });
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
    serve(bySession, { rolled: sessionsAlone(groups) });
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
    serve(bySession, { rolled: sessionsAlone(groups) });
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
    serve(byAgent, { rolled: { sessions: [...quiet, ...rest], truncated: false } });
    renderAt("/?group=agent");
    await screen.findByRole("heading", { name: titled("Side") });
    expect(
      bar("Agent builder").querySelector(".last-seen.warning time")?.getAttribute("dateTime"),
    ).toBe(later);
  });

  it("composes no roll-up for an agent whose sessions the list may have left out", async () => {
    // The roll-ups come in the list's order, cut after reviewer's session
    // and builder's first, so builder's may be missing some.
    const [main, reviewer] = groups.sessions;
    serve(
      [bySession[3], ...byAgent].filter((each) => each !== undefined),
      {
        rolled: {
          sessions: [reviewer, main].filter((each) => each !== undefined),
          truncated: true,
        },
      },
    );
    renderAt("/?group=agent");
    await screen.findByRole("heading", { name: titled("Auth one") });
    expect(outerHeaders()).toEqual(["Agent reviewer", "Agent builder"]);
    expect(bar("Agent reviewer").querySelector(".roll-up")).not.toBeNull();
    expect(bar("Agent builder").querySelector(".roll-up")).toBeNull();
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

  it("counts the threads selected under a folded group's header from its sessions' roll-ups", async () => {
    serve(inGroups, { rolled: grouped });
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { level: 4, name: titled("Side") });
    fireEvent.click(screen.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: titled("Side") }));
    await clickFold(header("Group Billing"));
    expect(selectedOn("Group Billing")).toBe("3 selected");
  });

  it("folds the sessions under their group's header, each group composed from its sessions", async () => {
    serve(inGroups, { rolled: grouped });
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
    serve(inGroups, { rolled: grouped });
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
      {
        rolled: {
          ...grouped,
          sessions: grouped.sessions.map((each) =>
            each.group === undefined ? each : { ...each, group: ledger },
          ),
        },
      },
    );
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(header("Group Ledger").getAttribute("aria-expanded")).toBe("false");
  });

  it("leaves the sessions heading the list while every one is in one group", async () => {
    const allBilling = bySession.map((thread) => ({ ...thread, group: billing }));
    serve(allBilling, {
      rolled: {
        sessions: sessionsAlone(groups).sessions.map((each) => ({ ...each, group: billing })),
        truncated: false,
      },
    });
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { level: 3, name: titled("Auth one") });
    expect(outerHeaders()).toHaveLength(3);
    expect(outerHeaders()[0]).toBe("Agent builder Session main");
  });

  it("leaves the groups out grouped by session, though sessions are in them", async () => {
    serve(inGroups, { rolled: grouped });
    renderAt("/?group=session");
    await screen.findByRole("heading", { level: 3, name: titled("Auth one") });
    expect(outerHeaders()).toEqual([
      "Agent builder Session main",
      "Agent builder Session side",
      "Agent reviewer Session main",
    ]);
  });

  it("composes no roll-up for a group whose sessions the list may have left out", async () => {
    // The roll-ups come in the list's order, cut after no group's session
    // and Billing's first, so Billing's may be missing some.
    const [mainInBilling, , reviewerInNone] = grouped.sessions;
    serve(
      [review, ...inGroups].filter((each) => each !== undefined),
      {
        rolled: {
          sessions: [reviewerInNone, mainInBilling].filter((each) => each !== undefined),
          truncated: true,
        },
      },
    );
    renderAt("/?group=session_group");
    await screen.findByRole("heading", { name: titled("Review") });
    expect(outerHeaders()).toEqual(["No group", "Group Billing"]);
    expect(bar("No group").querySelector(".roll-up")).not.toBeNull();
    expect(bar("Group Billing").querySelector(".roll-up")).toBeNull();
  });
});
