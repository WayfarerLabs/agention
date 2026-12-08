// A list's place on going back to it, in Chromium against the real server,
// on a server of these tests' own, one pane at a time, on a phone's screen.
// Going back to the thread list, grouped or not, or to the Sessions tab's
// rows, from what was opened from it, by Back, by the bar's way back, or by
// u, leaves the list where it stood as the row was tapped, focus on the row
// left, with the row high on the screen or low, and keeps it there as what
// the list reloads arrives. Hidden behind what is open, the list is out of
// its keys' reach. A thread read out of a list of the unread leaves focus to
// the row in its place, where it stood. A sheet or a menu left open over the
// list closes as the page moves on, and the place survives a trip across
// the width where the panes stand side by side.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import type { WriteResult } from "@wayfarerlabs/agention-api";
import { Agent, callWithKey } from "./agent.ts";
import { signIn } from "./files.ts";
import { type Agention, expect, resize, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let server: Agention;
const problems: string[] = [];

// A phone's screen, where the list and what is open show one at a time.
const phone = { width: 400, height: 700 };

// The threads each session holds, written in this order.
const numbers = ["one", "two", "three", "four"];

test.beforeAll(async ({ browser, listPlaceServer }) => {
  server = listPlaceServer;
  ({ context, page } = await signIn(browser, server));
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  // Ten sessions of four threads each, so the list runs to several screens;
  // an API key approves them, sparing a trip through the Sessions tab each.
  await page.goto("/settings/api-keys");
  const section = page.getByRole("region", { name: "API keys" });
  await section.getByRole("button", { name: "Create an API key" }).click();
  await section.getByLabel("Name").fill("Approver");
  await section.getByRole("checkbox", { name: "sessions:read" }).check();
  await section.getByRole("checkbox", { name: "sessions:approve" }).check();
  await section.getByRole("button", { name: "Create key" }).click();
  const approver = await section.getByLabel("API key", { exact: true }).inputValue();
  await section.getByRole("button", { name: "Done" }).click();
  for (let index = 1; index <= 10; index += 1) {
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
    for (const number of numbers) {
      const title = `${session} ${number}`;
      const created = await key.send<WriteResult>("POST", `/s/filler/${session}/threads`, {
        request_id: `r-${session}-${number}`,
        title,
        text: title,
      });
      expect(created.status, JSON.stringify(created.body)).toBe(200);
    }
  }
  await resize(page, phone);
});

test.afterAll(async () => {
  await context.close();
  expect(problems).toEqual([]);
});

const press = async (...keys: string[]) => {
  for (const key of keys) {
    await page.keyboard.press(key);
  }
};

// How far below the top of the screen an element stands.
const topOf = (shown: Locator) => shown.evaluate((element) => element.getBoundingClientRect().top);

// Waits until nothing more loads, and a frame after.
async function settled(): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
}

// openFrom scrolls the page until a row's link stands at a distance below
// the top of the screen and taps it, and gives where it stood as the tap
// landed: Playwright scrolls further first when a header stuck at the top
// covers the link.
async function openFrom(link: Locator, at: number): Promise<number> {
  await link.evaluate((element, below) => {
    window.scrollBy(0, element.getBoundingClientRect().top - below);
  }, at);
  await settled();
  await link.evaluate((element) => {
    document.addEventListener(
      "click",
      () => {
        document.documentElement.dataset.tappedAt = String(element.getBoundingClientRect().top);
      },
      { capture: true, once: true },
    );
  });
  await link.click();
  return Number(await page.evaluate(() => document.documentElement.dataset.tappedAt));
}

// Where a row stood as it was tapped, high and low on the screen.
const heights = [300, 120];

// Each way back: the browser's Back, the bar's, and u.
const ways = ["Back", "the bar", "u"] as const;
type Way = (typeof ways)[number];

async function goBack(way: Way, bar: string): Promise<void> {
  if (way === "Back") {
    await page.goBack();
  } else if (way === "the bar") {
    await page.getByRole("link", { name: bar }).click();
  } else {
    await press("u");
  }
}

// expectAt checks that focus is on a link that stands where it stood.
async function expectAt(link: Locator, top: number, said: string): Promise<void> {
  await expect(link, said).toBeFocused();
  expect(Math.abs((await topOf(link)) - top), said).toBeLessThan(2);
  // What loads once the list shows again leaves it where it is.
  await settled();
  expect(Math.abs((await topOf(link)) - top), `${said}, settled`).toBeLessThan(2);
}

// A row's link in the thread list, by its thread's title.
const rowLink = (title: string) =>
  page.locator(".list-pane").getByRole("link", { name: new RegExp(`^#\\d+ ${title}`) });

// A list of threads, from which the thread titled title opens, and goes back
// every way, from high and low on the screen; grouped, z then m, which beside
// a thread reaches across to fold the whole list, folds nothing while the
// list is hidden behind it.
async function threadListKeepsItsPlace(list: string, title: string): Promise<void> {
  for (const at of heights) {
    for (const way of ways) {
      await page.goto(list);
      const row = rowLink(title);
      await expect(row).toBeVisible();
      const tapped = await openFrom(row, at);
      await expect(page.getByRole("heading", { level: 1, name: new RegExp(title) })).toBeFocused();
      await expect(row).toBeHidden();
      await press("z", "m");
      await goBack(way, "Back to threads");
      await expectAt(row, tapped, `${list}, ${at}, ${way}`);
    }
  }
}

test("one at a time, going back to the grouped thread list leaves it where it was, focus on the row left, every way back", async () => {
  await threadListKeepsItsPlace("/?sort=latest&group=session", "f05 two");
});

test("one at a time, going back to the flat thread list leaves it where it was, focus on the row left, every way back", async () => {
  await threadListKeepsItsPlace("/?sort=latest", "f05 three");
});

test("one at a time, going back to the Sessions tab's rows leaves them where they were, focus on the row left, every way back", async () => {
  for (const at of heights) {
    for (const way of ways) {
      await page.goto("/sessions");
      const lead = page.locator('.list-pane a.session-lead[href^="/sessions/filler/f05"]');
      await expect(lead).toBeVisible();
      const tapped = await openFrom(lead, at);
      await expect(page.getByRole("region", { name: "Session actions" })).toBeVisible();
      await expect(lead).toBeHidden();
      await goBack(way, "Back to sessions");
      await expectAt(lead, tapped, `sessions, ${at}, ${way}`);
    }
  }
});

test("one at a time, a thread read out of a list of the unread leaves focus to the row in its place, where it stood", async () => {
  await page.goto("/?unread=true&sort=latest");
  const row = rowLink("f08 three");
  await expect(row).toBeVisible();
  // The row just below, which takes the read one's place.
  const below = await row.evaluate((element) => {
    const links = Array.from(document.querySelectorAll("a.thread-link"));
    return links[links.indexOf(element) + 1]?.getAttribute("href") ?? "";
  });
  const next = page.locator(`.list-pane a.thread-link[href="${below}"]`);
  const read = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().endsWith("/read"),
  );
  const tapped = await openFrom(row, 300);
  // A tap on the thread with its message on screen reads it.
  await page.getByRole("heading", { level: 1, name: /f08 three/ }).click();
  await read;
  await press("u");
  await expect(row).toHaveCount(0);
  await expectAt(next, tapped, "the row below");
});

test("one at a time, a sheet or a menu left open over the list closes as the page moves on, and the page's keys act", async () => {
  // The filters' sheet and the saved views' sheet, each left open as Forward
  // goes back to a thread opened before.
  const openings = [
    () => page.getByRole("button", { name: /^Filters/ }).click(),
    () => press("g", "v"),
  ];
  for (const open of openings) {
    await page.goto("/?sort=latest");
    await rowLink("f02 one").click();
    await expect(page.getByRole("heading", { level: 1, name: /f02 one/ })).toBeVisible();
    await page.goBack();
    await expect(rowLink("f02 one")).toBeVisible();
    await open();
    await expect(page.locator("dialog[open]")).toHaveCount(1);
    await page.goForward();
    await expect(page.getByRole("heading", { level: 1, name: /f02 one/ })).toBeVisible();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // A thread's key acts, and the list shows with no sheet open.
    await press("u");
    await expect(rowLink("f02 one")).toBeFocused();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  }
  // A session row's menu, left open the same way.
  await page.goto("/sessions");
  const lead = page.locator('.list-pane a.session-lead[href^="/sessions/filler/f03"]');
  await lead.click();
  await expect(page.getByRole("region", { name: "Session actions" })).toBeVisible();
  await page.goBack();
  await page.getByRole("button", { name: "Options for filler/f03" }).click();
  await expect(page.locator(".options.open")).toHaveCount(1);
  await page.goForward();
  await expect(page.getByRole("region", { name: "Session actions" })).toBeVisible();
  await expect(page.locator(".options.open")).toHaveCount(0);
  await press("u");
  await expect(lead).toBeFocused();
});

test("one at a time, the list's place survives a trip across the width where the panes stand side by side, every way back", async () => {
  for (const way of ways) {
    await page.goto("/?sort=latest&group=session");
    const row = rowLink("f06 two");
    await expect(row).toBeVisible();
    const tapped = await openFrom(row, 300);
    const heading = page.getByRole("heading", { level: 1, name: /f06 two/ });
    await expect(heading).toBeVisible();
    try {
      await resize(page, { width: 1280, height: phone.height });
      await expect(row).toBeVisible();
    } finally {
      await resize(page, phone);
    }
    await expect(row).toBeHidden();
    await heading.focus();
    await goBack(way, "Back to threads");
    await expectAt(row, tapped, `after the trip, ${way}`);
  }
});
