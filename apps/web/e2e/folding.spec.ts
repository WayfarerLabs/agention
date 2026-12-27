// Folding in Chromium against the real server, on a server of these tests'
// own: on the thread list grouped by Group and on the Sessions tab, the
// operator folds the whole list from a thread or a row, moves among its
// top-level headers by letter and by arrow, unfolds one to find the headers
// under it folded, moves down to a thread or a session and opens it beside
// the list, folds back up to the top, and unfolds the whole list again, by
// key and by pointer; a header that arrives after Fold all arrives folded;
// on a header, x and U change nothing; beside the list, the arrows scroll
// the thread and h folds nothing; from the list's head, Escape and a pick
// give focus back to the list, while the arrows browsing a closed pick list
// keep it there; and Fold all and Unfold all fit the end of the head's row
// by the room it leaves them. The banner stays at the top of the screen,
// over the headers stuck beneath it, except on a screen too short to spare
// it the room. On a short screen, a session far below what the list's pane
// shows loads its threads only as it scrolls near, and a tick of the list
// reloads only the sessions near what shows, side by side or not, across the
// width where the panes part.
import type { BrowserContext, Locator, Page, Request } from "@playwright/test";
import type { PublicKey, WriteResult } from "@wayfarerlabs/agention-api";
import { registrationCode } from "@wayfarerlabs/agention-api/registration-code";
import { Agent, callWithKey } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import { type Agention, approve, expect, resize, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let server: Agention;
let builder: Agent;
let deployer: Agent;
const problems: string[] = [];

// A thread's text long enough for the thread beside the list to scroll: the
// text of builder/main's first thread in the list, the latest.
const longText = Array.from({ length: 30 }, (_, line) => `Line ${line + 1} of the report.`).join(
  "\n\n",
);

// write starts a thread as an agent, failing on anything the server refuses.
async function write(as: Agent, path: string, title: string, text = title): Promise<void> {
  const created = await as.send<WriteResult>("POST", path, {
    request_id: `r-${title.replaceAll(" ", "-")}`,
    title,
    text,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
}

// register registers and approves a session as a new agent's key.
async function register(agent: string, session: string): Promise<Agent> {
  const key = new Agent(server);
  await key.send("POST", "/registrations", { agent, session });
  await approve(page, registrationCode(key.publicKey as PublicKey));
  return key;
}

test.beforeAll(async ({ browser, foldingServer }) => {
  server = foldingServer;
  ({ context, page, agent: builder } = await signIn(browser, server));
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  const side = await register("builder", "side");
  const reviewer = await register("reviewer", "main");
  deployer = await register("deployer", "main");
  // Written last, builder's threads put the group Work first in the list.
  await write(reviewer, "/s/reviewer/main/threads", "Review one");
  await write(side, "/s/builder/side/threads", "Side one");
  await write(builder, threads, "Alpha one");
  await write(builder, threads, "Alpha two", longText);
  // builder's two sessions in the group Work; reviewer's and deployer's in
  // none.
  await page.goto("/settings/api-keys");
  const section = page.getByRole("region", { name: "API keys" });
  await section.getByRole("button", { name: "Create an API key" }).click();
  await section.getByLabel("Name").fill("Organizer");
  await section.getByRole("checkbox", { name: "sessions:write" }).check();
  await section.getByRole("button", { name: "Create key" }).click();
  const organizer = await section.getByLabel("API key", { exact: true }).inputValue();
  await section.getByRole("button", { name: "Done" }).click();
  const organize = <T>(path: string, body: unknown) =>
    callWithKey<T>(server, organizer, "POST", path, body);
  const group = await organize<{ id: number }>("/groups", { name: "Work" });
  expect(group.status).toBe(200);
  for (const session of ["main", "side"]) {
    expect((await organize(`/s/builder/${session}/group`, { group: group.body.id })).status).toBe(
      200,
    );
  }
});

test.afterAll(async () => {
  await context.close();
  expect(problems).toEqual([]);
});

const header = (name: string) =>
  page.locator(".list-pane").getByRole("button", { name, exact: true });
const press = async (...keys: string[]) => {
  for (const key of keys) {
    await page.keyboard.press(key);
  }
};

// The headers the list shows, by their buttons' names, in order.
const shownHeaders = () =>
  page
    .locator(".list-pane .fold-toggle")
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent?.trim()),
    );

test("the thread list folds whole, and opens again a level at a time, by key and by pointer", async () => {
  await page.goto("/?group=session_group");
  const list = page.getByRole("region", { name: "Thread list" });
  const pane = page.getByRole("region", { name: "Thread", exact: true });
  const rowLink = (title: string) =>
    list.getByRole("link", { name: new RegExp(`^#\\d+ ${title}`) });
  await expect(rowLink("Review one")).toBeVisible();
  // Some headers folded and some not, then Fold all from a thread, which
  // leaves focus on its top-level header.
  await header("Agent builder Session side").click();
  await rowLink("Alpha two").focus();
  await press("z", "m");
  await expect(header("Group Work")).toBeFocused();
  expect(await shownHeaders()).toEqual(["Group Work", "No group"]);
  await expect(list.locator("li.thread-row")).toHaveCount(0);

  // Moving among them by letter and by arrow.
  await press("j");
  await expect(header("No group")).toBeFocused();
  await press("ArrowUp");
  await expect(header("Group Work")).toBeFocused();
  await press("ArrowDown");
  await expect(header("No group")).toBeFocused();
  await press("k");
  await expect(header("Group Work")).toBeFocused();

  // Unfolding one shows its sessions folded.
  await press("l");
  await expect(header("Group Work")).toHaveAttribute("aria-expanded", "true");
  const sessions = ["Agent builder Session main", "Agent builder Session side"];
  expect(await shownHeaders()).toEqual(["Group Work", ...sessions, "No group"]);
  for (const name of sessions) {
    await expect(header(name)).toHaveAttribute("aria-expanded", "false");
  }
  // Moving among them, unfolding one, moving to a thread and opening it.
  const main = header("Agent builder Session main");
  await press("ArrowRight");
  await expect(main).toBeFocused();
  await press("j");
  await expect(header("Agent builder Session side")).toBeFocused();
  await press("k");
  await expect(main).toBeFocused();
  await press("ArrowRight");
  await expect(main).toHaveAttribute("aria-expanded", "true");
  await press("l");
  await expect(rowLink("Alpha two")).toBeFocused();
  await press("o");
  await expect(pane.getByRole("heading", { level: 1 })).toHaveText(/^#\d+ Alpha two$/);

  // Beside the list, the arrows scroll the thread, and h folds nothing.
  await pane.getByText("Line 1 of the report.").click();
  const scrolled = () =>
    pane.evaluate((element) => {
      let at: Element | null = element;
      let total = 0;
      while (at !== null) {
        total += at.scrollTop;
        at = at.parentElement;
      }
      return total + window.scrollY;
    });
  const before = await scrolled();
  await press("ArrowDown", "ArrowDown", "ArrowDown");
  await expect.poll(scrolled).toBeGreaterThan(before);
  await press("h", "ArrowLeft");
  await expect(main).toHaveAttribute("aria-expanded", "true");
  await expect(header("Group Work")).toHaveAttribute("aria-expanded", "true");

  // Back in the list, folding back up to the top from a thread.
  await press("j");
  await expect(rowLink("Alpha one")).toBeFocused();
  await press("h");
  await expect(main).toBeFocused();
  // On a header, x, I, and U change nothing, not even the thread open
  // beside the list, whose row shows under it: nothing is selected, and no
  // thread is marked. Requests go out in order, so once I on a row below has
  // sent its mark, any the header's keys sent would be there before it.
  const marks: string[] = [];
  const record = (request: Request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname.endsWith("/threads/actions")
    ) {
      marks.push(request.postData() ?? "");
    }
  };
  page.on("request", record);
  await press("x", "I", "U");
  await press("h");
  await expect(main).toHaveAttribute("aria-expanded", "false");
  await press("ArrowLeft");
  await expect(header("Group Work")).toBeFocused();
  await press("ArrowLeft");
  expect(await shownHeaders()).toEqual(["Group Work", "No group"]);

  // Unfold all shows everything loaded.
  await press("z", "r");
  for (const name of await shownHeaders()) {
    await expect(header(name ?? "")).toHaveAttribute("aria-expanded", "true");
  }
  await expect(list.locator("li.thread-row")).toHaveCount(4);
  await expect(list.locator("li.thread-row.selected")).toHaveCount(0);
  const alphaOne = Number((await rowLink("Alpha one").getAttribute("href"))?.split("/").at(-1));
  await rowLink("Alpha one").focus();
  const marked = page.waitForRequest((request) =>
    new URL(request.url()).pathname.endsWith("/threads/actions"),
  );
  await press("I");
  await marked;
  page.off("request", record);
  expect(marks.map((body) => JSON.parse(body) as unknown)).toEqual([
    { action: "read", threads: [expect.objectContaining({ thread_id: alphaOne })] },
  ]);

  // A header that arrives after Fold all arrives folded.
  await press("z", "m");
  await write(deployer, "/s/deployer/main/threads", "Deploy one");
  await page.reload();
  await expect(header("No group")).toHaveAttribute("aria-expanded", "false");
  await header("No group").click();
  await expect(header("Agent deployer Session main")).toHaveAttribute("aria-expanded", "false");
  await expect(header("Agent reviewer Session main")).toHaveAttribute("aria-expanded", "false");

  // With a pointer, the controls do the same. Written last, deployer's
  // thread put no group first.
  await list.getByRole("button", { name: "Unfold all", exact: true }).click();
  await expect(list.locator("li.thread-row")).toHaveCount(5);
  await list.getByRole("button", { name: "Fold all", exact: true }).click();
  expect(await shownHeaders()).toEqual(["No group", "Group Work"]);
  await list.getByRole("button", { name: "Unfold all", exact: true }).click();
  await expect(list.locator("li.thread-row")).toHaveCount(5);
});

test("the list's head gives focus back to the list on Escape and after a pick, but not as the arrows browse a closed pick list", async () => {
  await page.goto("/?group=session_group");
  const list = page.getByRole("region", { name: "Thread list" });
  const rowLink = (title: string) =>
    list.getByRole("link", { name: new RegExp(`^#\\d+ ${title}`) });
  const grouping = list.getByRole("combobox", { name: "Group" });
  await expect(rowLink("Alpha one")).toBeVisible();
  await rowLink("Alpha one").focus();
  await list.getByRole("button", { name: /^Filters/ }).focus();
  await press("Escape");
  await expect(rowLink("Alpha one")).toBeFocused();

  // In Chromium on Linux, as on Windows, an arrow on the closed select
  // chooses the next option at once: focus stays, so the arrows go on.
  await grouping.focus();
  await press("ArrowDown");
  await expect(page).toHaveURL(/\?group=session$/);
  await expect(rowLink("Alpha one")).toBeVisible();
  await expect(grouping).toBeFocused();
  await press("ArrowDown");
  await expect(page).toHaveURL(/\?group=topic$/);
  await expect(grouping).toBeFocused();
  await press("Escape");
  await expect(rowLink("Alpha one")).toBeFocused();

  // A pick, made with focus on the pick list as a click or a tap puts it,
  // returns focus once the list picked shows.
  await grouping.focus();
  await grouping.selectOption("Agent");
  await expect(page).toHaveURL(/\?group=agent$/);
  await expect(rowLink("Alpha one")).toBeFocused();
  const sort = list.getByRole("combobox", { name: "Sort" });
  await sort.focus();
  await sort.selectOption("Created");
  await expect(page).toHaveURL(/\?sort=created&group=agent$/);
  await expect(rowLink("Alpha one")).toBeFocused();
});

// How a head shows Fold all and Unfold all: "both" side by side at the end
// of its row of controls, "one" button there turning between them, or
// "below", both on a line of their own beneath the row, at its right end.
async function foldFit(head: Locator): Promise<"both" | "one" | "below"> {
  const folds = head.getByRole("button", { name: /^(Fold|Unfold) all$/ });
  await expect(folds.first()).toBeVisible();
  const [boxes, others, around] = await Promise.all([
    folds.evaluateAll((buttons) => buttons.map((each) => each.getBoundingClientRect().toJSON())),
    head
      .locator(".icon-control")
      .evaluateAll((controls) =>
        controls
          .filter((each) => each.closest(".fold-controls") === null)
          .map((each) => each.getBoundingClientRect().toJSON()),
      ),
    head.evaluate((element) => element.getBoundingClientRect().toJSON()),
  ]);
  const last = boxes.at(-1) as DOMRect;
  // Set off at the row's right end, whichever way they show.
  expect(Math.abs(last.right - (around as DOMRect).right)).toBeLessThanOrEqual(1);
  const rowTop = (others[0] as DOMRect).top;
  // Clear of the rest, never overflowing onto them.
  const first = boxes[0] as DOMRect;
  if (first.top === rowTop) {
    expect(first.left).toBeGreaterThanOrEqual(
      Math.max(...others.map((each) => (each as DOMRect).right)),
    );
  }
  const rowBottom = Math.max(...others.map((each) => (each as DOMRect).bottom));
  // The rest of the head stands on one row.
  expect(new Set(others.map((each) => (each as DOMRect).top)).size).toBe(1);
  const tops = new Set(boxes.map((each) => (each as DOMRect).top));
  expect(tops.size).toBe(1);
  const [top] = tops;
  if (boxes.length === 1) {
    expect(top).toBe(rowTop);
    return "one";
  }
  expect(boxes).toHaveLength(2);
  if (top === rowTop) {
    return "both";
  }
  expect(top).toBeGreaterThanOrEqual(rowBottom);
  return "below";
}

test("Fold all and Unfold all stand side by side at the end of the head's row where it has room for both, as one button turning between them where it has room for one, and on a line of their own beneath where it has none, in the thread list and the Sessions tab", async () => {
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  // The page shows one list's head at a time.
  const head = page.locator(".list-head");
  const one = () => head.getByRole("button", { name: /^(Fold|Unfold) all$/ });
  try {
    // The thread list, grouped: at a desktop's width both; on a phone 412
    // pixels wide, whose six squares leave room for one more, the one
    // button; and at 320 pixels, with room for none, both beneath.
    await page.goto("/?group=session");
    expect(await foldFit(head)).toBe("both");
    await resize(page, { width: 412, height: 915 });
    expect(await foldFit(head)).toBe("one");
    // The one button turns as the list folds whole and unfolds again, and
    // keeps focus as it does.
    await expect(one()).toHaveAccessibleName("Fold all");
    await one().click();
    await expect(one()).toHaveAccessibleName("Unfold all");
    await expect(one()).toBeFocused();
    await one().click();
    await expect(one()).toHaveAccessibleName("Fold all");
    await resize(page, { width: 320, height: 844 });
    expect(await foldFit(head)).toBe("below");
    // Ungrouped, none.
    await page.goto("/?sort=priority");
    await expect(head.locator(".icon-control").first()).toBeVisible();
    await expect(one()).toHaveCount(0);

    // The Sessions tab's head holds fewer controls, so a phone, or a desktop,
    // leaves it room for both. Narrowed, it shows the fit the width leaves
    // room for, to the pixel at each edge, by touch and with a pointer, at
    // the browser's default text size and enlarged, as the buttons grow with
    // it: room for two buttons and the gap between them, a pixel less, room
    // for one button, and a pixel less.
    for (const [root, size] of [16, 20, 24].flatMap((text) =>
      [{ width: 412, height: 915 }, wide].map((each) => [text, each] as const),
    )) {
      await resize(page, size);
      await page.goto("/sessions");
      await page.evaluate((text) => {
        document.documentElement.style.fontSize = `${text}px`;
      }, root);
      expect(await foldFit(head)).toBe("both");
      const room = await head.evaluate((row) => {
        const controls = Array.from(row.children).filter(
          (each) => !each.classList.contains("fold-controls"),
        );
        const gap = parseFloat(getComputedStyle(row).columnGap);
        const used = controls.reduce(
          (sum, each) => sum + each.getBoundingClientRect().width + gap,
          0,
        );
        const pair = row.querySelector(".fold-pair");
        const button = pair?.querySelector("button")?.getBoundingClientRect().width ?? 0;
        const between = parseFloat(pair === null ? "" : getComputedStyle(pair).columnGap);
        return { used, button, between };
      });
      const fitAt = async (width: number | undefined, fit: "both" | "one" | "below") => {
        await head.evaluate((row, to) => {
          if (to === undefined) {
            row.style.removeProperty("width");
          } else {
            row.style.width = `${to}px`;
          }
        }, width);
        expect(await foldFit(head)).toBe(fit);
      };
      const both = room.used + 2 * room.button + room.between;
      await fitAt(both, "both");
      await fitAt(both - 1, "one");
      await fitAt(room.used + room.button, "one");
      await fitAt(room.used + room.button - 1, "below");
      await fitAt(undefined, "both");
    }
  } finally {
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    await resize(page, wide);
  }
});

test("the Sessions tab folds whole, and opens again down to a session's row, by key and by pointer", async () => {
  await page.goto("/sessions");
  const list = page.getByRole("region", { name: "Session list" });
  const pane = page.getByRole("region", { name: "Session", exact: true });
  const lead = (path: string) => list.locator(`a.session-lead[href^="/sessions/${path}"]`);
  await expect(lead("reviewer/main")).toBeVisible();
  await lead("builder/side").focus();
  await press("z", "m");
  await expect(header("Group Work")).toBeFocused();
  expect(await shownHeaders()).toEqual(["Group Work", "No group"]);
  await expect(list.locator("a.session-lead")).toHaveCount(0);

  await press("ArrowDown");
  await expect(header("No group")).toBeFocused();
  await press("k");
  await expect(header("Group Work")).toBeFocused();
  // Unfolding the group shows its agent folded; unfolding that shows its
  // sessions, the first of which opens beside the rows.
  await press("ArrowRight");
  expect(await shownHeaders()).toEqual(["Group Work", "Agent builder", "No group"]);
  await expect(header("Agent builder")).toHaveAttribute("aria-expanded", "false");
  await press("l", "l");
  await expect(header("Agent builder")).toHaveAttribute("aria-expanded", "true");
  await press("l");
  await expect(lead("builder/main")).toBeFocused();
  await press("o");
  await expect(page).toHaveURL(/\/sessions\/builder\/main\?group=session_group$/);
  await expect(pane.getByRole("heading", { level: 1 })).toContainText("builder/main");

  // Folding back up to the top from the session's row.
  await lead("builder/main").focus();
  await press("h", "h");
  await expect(header("Agent builder")).toHaveAttribute("aria-expanded", "false");
  await press("h", "h");
  expect(await shownHeaders()).toEqual(["Group Work", "No group"]);
  await expect(header("Group Work")).toBeFocused();
  await press("z", "r");
  await expect(list.locator("a.session-lead")).toHaveCount(4);

  // With a pointer, the controls do the same.
  await list.getByRole("button", { name: "Fold all", exact: true }).click();
  expect(await shownHeaders()).toEqual(["Group Work", "No group"]);
  await list.getByRole("button", { name: "Unfold all", exact: true }).click();
  await expect(list.locator("a.session-lead")).toHaveCount(4);
});

// The top of what a locator finds, and its foot, on the screen.
const edges = (of: Locator) =>
  of.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return { top, bottom };
  });

test("the banner stays at the top of the screen as the page scrolls, with an outer header stuck beneath it, except on a screen too short to spare it the room", async () => {
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  const banner = page.locator("header.banner");
  const outer = page.locator(".list-pane .group > .fold-head");
  const rows = page.locator(".list-pane li.thread-row");
  try {
    // On a phone, one pane at a time: the page scrolls beneath the banner,
    // and the outer header it scrolls past sticks at the banner's foot.
    await resize(page, { width: 412, height: 560 });
    await page.goto("/?group=session_group");
    // Every session's rows, before the page scrolls: a session that loads
    // after it would move the outer headers from where they are measured.
    await expect(rows).toHaveCount(5);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const foot = (await edges(banner)).bottom;
    expect((await edges(banner)).top).toBe(0);
    expect(foot).toBeGreaterThan(0);
    // It lies over what scrolls beneath it.
    const over = await page.evaluate(
      (y) =>
        (document.elementFromPoint(window.innerWidth / 2, y)?.closest("header.banner") ?? null) !==
        null,
      foot - 1,
    );
    expect(over).toBe(true);
    const stuck = async () =>
      (
        await outer.evaluateAll((heads) => heads.map((head) => head.getBoundingClientRect().top))
      ).filter((top) => Math.abs(top - foot) < 1).length;
    expect(await stuck()).toBe(1);
    // What a key brings into view keeps clear of both.
    await rows.first().getByRole("link").first().focus();
    const headFoot = await outer.first().evaluate((head) => head.getBoundingClientRect().bottom);
    expect((await edges(rows.first())).top).toBeGreaterThanOrEqual(Math.max(foot, headFoot));

    // On a screen too short, the banner scrolls away with the page, and the
    // outer header sticks at the top of the screen.
    await resize(page, { width: 412, height: 400 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect((await edges(banner)).bottom).toBeLessThanOrEqual(0);
    const tops = await outer.evaluateAll((heads) =>
      heads.map((head) => head.getBoundingClientRect().top),
    );
    expect(tops.filter((top) => Math.abs(top) < 1)).toHaveLength(1);

    // Side by side, the list's pane sticks beneath the banner as a long
    // thread scrolls the page, and keeps its foot on the screen.
    await resize(page, wide);
    await page.goto("/?group=session_group");
    await page
      .getByRole("region", { name: "Thread list" })
      .getByRole("link", { name: /^#\d+ Alpha two/ })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^#\d+ Alpha two$/);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    const bannerFoot = (await edges(banner)).bottom;
    expect((await edges(banner)).top).toBe(0);
    const pane = await edges(page.locator(".list-pane"));
    expect(Math.abs(pane.top - bannerFoot)).toBeLessThan(1);
    expect(pane.bottom).toBeLessThanOrEqual(wide.height + 1);

    // In the list's own pane, which scrolls beneath no banner, the outer
    // header it scrolls past sticks at the pane's top.
    await resize(page, { width: wide.width, height: 520 });
    // The pane scrolls its first outer header a little past its top.
    const list = page.locator(".list-pane");
    const { top, padding } = await list.evaluate((scroller) => {
      const head = scroller.querySelector(".group > .fold-head");
      const at = scroller.getBoundingClientRect().top;
      const inset = parseFloat(getComputedStyle(scroller).paddingTop);
      scroller.scrollBy(0, (head?.getBoundingClientRect().top ?? at) - at - inset + 10);
      return { top: at, padding: inset };
    });
    expect(await list.evaluate((scroller) => scroller.scrollTop)).toBeGreaterThan(0);
    const inPane = await outer.evaluateAll((heads) =>
      heads.map((head) => head.getBoundingClientRect().top),
    );
    expect(inPane.filter((at) => at >= top - 1 && at <= top + padding + 1)).toHaveLength(1);
    // It covers the pane's padding above it, so no row shows there.
    const covered = await list.evaluate((scroller, inset) => {
      const { left, top: edge, width } = scroller.getBoundingClientRect();
      const at = document.elementFromPoint(left + width / 2, edge + inset / 2);
      return (at?.closest(".fold-head") ?? null) !== null;
    }, padding);
    expect(covered).toBe(true);
    // At rest, that cover leaves whole the focus ring of a control in the row
    // just above the first header, which reaches 5 pixels past it.
    const ringCovered = await list.evaluate((scroller) => {
      scroller.scrollTo(0, 0);
      const row = scroller.querySelector(".filter-row")?.getBoundingClientRect();
      const { left = 0, width = 0, bottom = 0 } = row ?? {};
      const at = document.elementFromPoint(left + width / 2, bottom + 4.5);
      return at === null || at.closest(".fold-head") !== null;
    });
    expect(ringCovered).toBe(false);
  } finally {
    await resize(page, wide);
  }
});

test("a session below a short screen loads its threads only as it scrolls near", async () => {
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  // Eight more sessions, each with a thread newer than reviewer/main's,
  // which the list ordered by latest message therefore puts last, below the
  // sessions above it, before any loads, as far as a short screen and a half.
  // An API key approves them, sparing a trip through the Sessions tab each.
  await page.goto("/settings/api-keys");
  const section = page.getByRole("region", { name: "API keys" });
  await section.getByRole("button", { name: "Create an API key" }).click();
  await section.getByLabel("Name").fill("Approver");
  await section.getByRole("checkbox", { name: "sessions:read" }).check();
  await section.getByRole("checkbox", { name: "sessions:approve" }).check();
  await section.getByRole("button", { name: "Create key" }).click();
  const approver = await section.getByLabel("API key", { exact: true }).inputValue();
  await section.getByRole("button", { name: "Done" }).click();
  for (let index = 1; index <= 8; index += 1) {
    const session = `f${String(index).padStart(2, "0")}`;
    const key = new Agent(server);
    const submitted = await key.send<{ code: string }>("POST", "/registrations", {
      agent: "filler",
      session,
    });
    const listed = await callWithKey<{ registrations: { id: number; code: string }[] }>(
      server,
      approver,
      "GET",
      "/registrations",
    );
    const id = listed.body.registrations.find((each) => each.code === submitted.body.code)?.id;
    const approved = await callWithKey(server, approver, "POST", `/registrations/${id}/approve`, {
      agent: { name: "filler", existing: index > 1 },
      session: { name: session, existing: false },
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    await write(key, `/s/filler/${session}/threads`, session);
  }
  const asked: string[] = [];
  const record = (request: Request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/threads")) {
      asked.push(...url.searchParams.getAll("session"));
    }
  };
  try {
    // Side by side on a short screen, the list's own pane scrolls.
    await resize(page, { width: wide.width, height: 360 });
    page.on("request", record);
    await page.goto("/?sort=latest&group=session");
    const list = page.getByRole("region", { name: "Thread list" });
    const review = list.getByRole("link", { name: /^#\d+ Review one/ });
    await expect(list.getByRole("link", { name: /^#\d+ f08/ })).toBeVisible();
    await expect(header("Agent reviewer Session main")).toBeAttached();
    // Far below what the pane shows, reviewer/main has loaded nothing.
    await page.waitForLoadState("networkidle");
    expect(asked).not.toContain("reviewer/main");
    await expect(review).toHaveCount(0);
    // Scrolled to the foot of the pane, it loads its threads.
    await page.locator(".list-pane").evaluate((pane) => pane.scrollTo(0, pane.scrollHeight));
    await expect(review).toBeVisible();
    expect(asked).toContain("reviewer/main");
  } finally {
    page.off("request", record);
    await resize(page, wide);
  }
});

test("crossing the width where panes stand side by side, a tick of the list reloads only the sessions near what shows", async () => {
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  const asked: string[] = [];
  const record = (request: Request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/threads")) {
      asked.push(...url.searchParams.getAll("session"));
    }
  };
  // The sessions a tick of the list's timer reloads, as the page regains
  // focus.
  const tick = async () => {
    await page.waitForLoadState("networkidle");
    asked.length = 0;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForLoadState("networkidle");
    return [...asked];
  };
  try {
    // Side by side on a short screen, the list's own pane scrolls.
    await resize(page, { width: wide.width, height: 360 });
    page.on("request", record);
    await page.goto("/?sort=latest&group=session");
    const list = page.getByRole("region", { name: "Thread list" });
    await expect(list.getByRole("link", { name: /^#\d+ f08/ })).toBeVisible();
    const sessions = await page.locator(".list-pane .session-threads").count();
    const besideTick = await tick();
    expect(besideTick.length).toBeGreaterThan(0);
    expect(besideTick.length).toBeLessThan(sessions);
    // Narrower, one pane at a time, the page scrolls the list instead.
    await resize(page, { width: 900, height: 360 }, false);
    await expect(page.locator(".side-by-side")).toHaveCount(0);
    const aloneTick = await tick();
    expect(aloneTick.length).toBeGreaterThan(0);
    expect(aloneTick.length).toBeLessThan(sessions);
    expect(aloneTick).not.toContain("reviewer/main");
  } finally {
    page.off("request", record);
    await resize(page, wide);
  }
});
