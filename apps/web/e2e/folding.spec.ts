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
// keep it there; and on a phone, the one button folding or unfolding the
// whole list leaves the count on the chips' line.
import type { BrowserContext, Page, Request } from "@playwright/test";
import type { PublicKey, WriteResult } from "@wayfarerlabs/agention-api";
import { registrationCode } from "@wayfarerlabs/agention-api/registration-code";
import { Agent, callWithKey } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import { type Agention, approve, expect, resize, test, totalAtRight } from "./fixtures.ts";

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

  // With a pointer, the one button does the same: Fold all while a header
  // is unfolded, as No group is, and Unfold all once every one is folded.
  // Written last, deployer's thread put no group first.
  await list.getByRole("button", { name: "Fold all", exact: true }).click();
  expect(await shownHeaders()).toEqual(["No group", "Group Work"]);
  await list.getByRole("button", { name: "Unfold all", exact: true }).click();
  await expect(list.locator("li.thread-row")).toHaveCount(5);
  await expect(list.getByRole("button", { name: "Fold all", exact: true })).toBeVisible();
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

test("on a phone, down to the narrowest, the one button folding the list keeps the count on the chips' line, and the Sessions tab's head on one row", async () => {
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  const row = page.locator(".filter-row");
  const end = row.locator(".list-end");
  try {
    // Where two buttons stood, the count, with the button before it, wrapped
    // to a line of its own beside one chip at 320 pixels and two at 390.
    for (const [width, address] of [
      [320, "/?unread=true&group=session"],
      [390, "/?search=one&unread=true&group=session"],
    ] as const) {
      await resize(page, { width, height: 844 });
      await page.goto(address);
      await expect(end.getByRole("button", { name: /^(Fold|Unfold) all$/ })).toHaveCount(1);
      await totalAtRight(row, row.locator(".chip").first());
    }
    const head = page.locator(".list-head");
    for (const width of [320, 390]) {
      await resize(page, { width, height: 844 });
      await page.goto("/sessions?sort=alphabetic");
      await expect(head.getByRole("button", { name: /^(Fold|Unfold) all$/ })).toHaveCount(1);
      const tops = await head
        .locator(".icon-control")
        .evaluateAll((controls) => controls.map((each) => each.getBoundingClientRect().top));
      expect(tops).toHaveLength(4);
      expect(new Set(tops).size).toBe(1);
    }
  } finally {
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
  await expect(page).toHaveURL(/\/sessions\/builder\/main$/);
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
