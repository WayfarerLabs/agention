// A list's place on going back to it, in Chromium against the real server,
// on a server of these tests' own, mostly one pane at a time, on a phone's
// screen.
// Going back to the thread list, grouped or not, or to the Sessions tab's
// rows, from what was opened from it, by Back, by the bar's way back, or by
// u, leaves the list where it stood as the row was tapped, focus on the row
// left, with the row high on the screen or low, and keeps it there as what
// the list reloads arrives. Hidden behind what is open, the list is out of
// its keys' reach. A thread read out of a list of the unread leaves focus to
// the row in its place, where it stood. A sheet or a menu left open over the
// list closes as the page moves on, and the place survives a trip across
// the width where the panes stand side by side. A grouped list whose
// sessions reorder as it loads again, one at a time and side by side,
// keeps the rows on screen where they stand, as the operator views it and on
// going back to it, even as the session holding the top row rises.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import type { ThreadGetResult, WriteResult } from "@wayfarerlabs/agention-api";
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

// Each session's agent, by the session's name.
const agents = new Map<string, Agent>();

// A key that approves sessions and puts them in groups.
let approver = "";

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
  await section.getByRole("checkbox", { name: "sessions:write" }).check();
  await section.getByRole("button", { name: "Create key" }).click();
  approver = await section.getByLabel("API key", { exact: true }).inputValue();
  await section.getByRole("button", { name: "Done" }).click();
  for (let index = 1; index <= 10; index += 1) {
    const session = `f${String(index).padStart(2, "0")}`;
    const key = new Agent(server);
    agents.set(session, key);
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
  // An address naming no arrangement shows the same list as the one the bar
  // and u go back to, which names it.
  await threadListKeepsItsPlace("/", "f05 three");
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

// A desktop's screen, where the list stands beside what is open.
const desktop = { width: 1280, height: 800 };

// Sessions below f07 in a list by latest activity, with nothing new since
// they were written: each test lifts the next from below the screen to the
// top of the list with a thread of its own, leaving f06 and f05 below, so
// the list can still scroll as far as the row's place needs.
const below = ["f04", "f03", "f02", "f01"];

// lift lifts a session to the top of the list with a new thread, by
// default the next below.
async function lift(session = below.shift() ?? ""): Promise<string> {
  await write(session, `${session} five`);
  return session;
}

// write starts a thread, titled as given, on a session.
async function write(session: string, title: string): Promise<void> {
  const created = await agents
    .get(session)
    ?.send<WriteResult>("POST", `/s/filler/${session}/threads`, {
      request_id: `r-${title.replaceAll(" ", "-")}`,
      title,
      text: title,
    });
  expect(created?.status).toBe(200);
}

// expectLifted waits until the list heads its sessions with the one lifted.
async function expectLifted(session: string): Promise<void> {
  await expect(page.locator(".list-pane .fold-title").first()).toContainText(session);
  await settled();
}

// groupedRowAt shows the grouped list at a width with a row in the middle
// of the screen, and gives the row and where it stands.
async function groupedRowAt(size: { width: number; height: number }) {
  await resize(page, size);
  await page.goto("/?sort=latest&group=session");
  const row = rowLink("f07 one");
  await expect(row).toBeVisible();
  await row.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await settled();
  return { row, top: await topOf(row) };
}

// At each width, a session high in the list that none of these tests has
// lifted, with sessions enough below it that the list scrolls far enough to
// bring its last row to the top of the screen.
for (const [width, size, rising] of [
  ["side by side", desktop, "f08"],
  ["one at a time", phone, "f09"],
] as const) {
  test(`${width}, a grouped list whose sessions reorder as it loads again keeps the row on screen where it stands`, async () => {
    try {
      const { row, top } = await groupedRowAt(size);
      const session = await lift();
      // As the window regaining focus refreshes the list.
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expectLifted(session);
      expect(Math.abs((await topOf(row)) - top)).toBeLessThan(2);
    } finally {
      await resize(page, phone);
    }
  });

  test(`${width}, going back to a grouped list whose sessions reorder as it loads again leaves the row where it was, focus on it`, async () => {
    try {
      const { row, top } = await groupedRowAt(size);
      await row.click();
      await expect(page.getByRole("heading", { level: 1, name: /f07 one/ })).toBeVisible();
      const session = await lift();
      await page.goBack();
      await expectAt(row, top, width);
      await expectLifted(session);
      expect(Math.abs((await topOf(row)) - top)).toBeLessThan(2);
      await expect(row).toBeFocused();
    } finally {
      await resize(page, phone);
    }
  });

  test(`${width}, a grouped list whose session holding the top row on screen rises as it loads again keeps the rows below it where they stand`, async () => {
    try {
      await resize(page, size);
      await page.goto("/?sort=latest&group=session");
      const top = rowLink(`${rising} one`);
      await expect(top).toBeVisible();
      await top.evaluate((element) => element.scrollIntoView({ block: "start" }));
      await settled();
      // The first row of the session below, on screen beneath the top row.
      const href = await top.evaluate((element) => {
        const links = Array.from(document.querySelectorAll(".list-pane a.thread-link"));
        return links[links.indexOf(element) + 1]?.getAttribute("href") ?? "";
      });
      const below = page.locator(`.list-pane a.thread-link[href="${href}"]`);
      await expect(below).toBeInViewport();
      const stood = await topOf(below);
      await lift(rising);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expectLifted(rising);
      expect(Math.abs((await topOf(below)) - stood)).toBeLessThan(2);
    } finally {
      await resize(page, phone);
    }
  });
}

// How far the list is scrolled, by its own pane side by side or by the page
// one at a time.
const scrolled = () =>
  page.evaluate(() =>
    Math.max(window.scrollY, document.querySelector(".list-pane")?.scrollTop ?? 0),
  );

// The sessions a grouped list heads, in their order, once it heads any.
const grouped = "/?sort=latest&group=session";
async function sessionHeads(): Promise<string[]> {
  const titles = page.locator(".list-pane .fold-title");
  await expect(titles.first()).toBeVisible();
  return titles.evaluateAll((all) =>
    all.map((title) => /Session (\S+)/.exec(title.textContent ?? "")?.[1] ?? ""),
  );
}

// Holds back every session's threads as the page asks for them until the
// test frees that session, so a test holds the sessions the page heads,
// whatever order earlier tests left, and frees the rest once it knows them.
// While any is held, the page's network is never idle, so each test frees
// all that it still holds as it ends (freeHeld), however it ends.
let freeHeld = () => {};
async function holdSessions(): Promise<(...names: string[]) => void> {
  const held = new Map<string, (() => void)[]>();
  const freed = new Set<string>();
  await page.route(
    (url) => url.pathname === "/api/web/threads" && url.searchParams.has("session"),
    async (route) => {
      const name = new URL(route.request().url()).searchParams.get("session")?.split("/")[1] ?? "";
      if (!freed.has(name)) {
        await new Promise<void>((done) => held.set(name, [...(held.get(name) ?? []), done]));
        // One the page gave up on while held, as a newer load or the next
        // page does, has nothing left to continue.
        await route.continue().catch(() => undefined);
        return;
      }
      await route.continue();
    },
  );
  const free = (...names: string[]) => {
    for (const name of names) {
      freed.add(name);
      for (const done of held.get(name) ?? []) {
        done();
      }
      held.delete(name);
    }
  };
  freeHeld = () => free(...held.keys());
  return free;
}

for (const [width, size] of [
  ["side by side", desktop],
  ["one at a time", phone],
] as const) {
  test(`${width}, a grouped list loading afresh stays at its top as its sessions answer, the top one last`, async () => {
    try {
      await resize(page, size);
      const free = await holdSessions();
      await page.goto(grouped);
      const [top = "", ...rest] = await sessionHeads();
      free(...rest);
      // The other sessions' rows show while the top one's are held back.
      await expect(page.locator(".list-pane a.thread-link").first()).toBeVisible();
      await page.waitForTimeout(300);
      expect(await scrolled()).toBeLessThan(1);
      free(top);
      await expect(rowLink(`${top} one`)).toBeVisible();
      await settled();
      expect(await scrolled()).toBeLessThan(1);
    } finally {
      freeHeld();
      await page.unrouteAll();
      await resize(page, phone);
    }
  });

  test(`${width}, Show more just under a session's stuck header shows the rows its last page loads`, async () => {
    try {
      await resize(page, size);
      // A session near the top with sessions below it to scroll through,
      // holding four threads or more, paged so that two are left for its
      // last page.
      await page.goto(grouped);
      await sessionHeads();
      const counts = await page.locator(".list-pane section.group").evaluateAll((folds) =>
        folds.map((fold) => ({
          name: /Session (\S+)/.exec(fold.querySelector(".fold-title")?.textContent ?? "")?.[1],
          threads: Number.parseInt(fold.querySelector(".roll-up-count")?.textContent ?? ""),
        })),
      );
      const chosen = counts.slice(0, -2).find((each) => each.threads >= 4);
      const name = chosen?.name ?? "";
      const limit = String((chosen?.threads ?? 4) - 2);
      await page.route(
        (url) => url.pathname === "/api/web/threads" && url.searchParams.has("session"),
        (route) => {
          const url = new URL(route.request().url());
          url.searchParams.set("limit", limit);
          return route.continue({ url: url.toString() });
        },
      );
      await page.goto("/settings");
      await page.goto(grouped);
      const fold = page.locator(".list-pane section.group", {
        has: page.locator(".fold-title", { hasText: `Session ${name}` }),
      });
      const more = fold.getByRole("button", { name: /^Show more of / });
      await expect(more).toBeVisible();
      await settled();
      // The button right under its session's header, stuck at the top
      // beneath anything stuck above it, as the banner on a phone: each step
      // brings the button to the header's foot, which rises with it until
      // the header sticks.
      const placed = await more.evaluate((button) => {
        const section = button.closest("section");
        const header = section?.querySelector(":scope > .fold-head");
        const pane = button.closest<HTMLElement>(".list-pane");
        const scroller = pane !== null && pane.scrollHeight > pane.clientHeight ? pane : null;
        for (let step = 0; step < 20; step += 1) {
          const gap =
            button.getBoundingClientRect().top - (header?.getBoundingClientRect().bottom ?? 0);
          if (Math.abs(gap) < 0.5) {
            break;
          }
          (scroller ?? window).scrollBy(0, gap);
        }
        return {
          gap: button.getBoundingClientRect().top - (header?.getBoundingClientRect().bottom ?? 0),
          above:
            (header?.getBoundingClientRect().top ?? 0) -
            (section?.getBoundingClientRect().top ?? 0),
        };
      });
      // The header stuck, its fold starting above it, and the button just
      // beneath it.
      expect(Math.abs(placed.gap)).toBeLessThan(2);
      expect(placed.above).toBeGreaterThan(1);
      await settled();
      await more.evaluate((button: HTMLButtonElement) => button.click());
      await expect(more).toHaveCount(0);
      await settled();
      await expect(rowLink(`${name} two`)).toBeInViewport();
      await expect(rowLink(`${name} one`)).toBeInViewport();
    } finally {
      freeHeld();
      await page.unrouteAll();
      await resize(page, phone);
    }
  });

  test(`${width}, a session's rows arriving above the screen leave the rows on it where they stand`, async () => {
    try {
      await resize(page, size);
      const free = await holdSessions();
      await page.goto(grouped);
      const [top = "", ...rest] = await sessionHeads();
      const next = rest[0] ?? "";
      free(...rest);
      // The next session's rows on screen, the top one's still loading above.
      const row = rowLink(`${next} one`);
      await expect(row).toBeVisible();
      await row.evaluate((element) => element.scrollIntoView({ block: "start" }));
      await page.waitForTimeout(300);
      expect(await scrolled()).toBeGreaterThan(0);
      const stood = await topOf(row);
      free(top);
      await expect(rowLink(`${top} one`)).toBeAttached();
      await settled();
      expect(Math.abs((await topOf(row)) - stood)).toBeLessThan(2);
    } finally {
      freeHeld();
      await page.unrouteAll();
      await resize(page, phone);
    }
  });

  test(`${width}, at the top of the list, a new thread shows at the top of the flat list`, async () => {
    try {
      await resize(page, size);
      await page.goto("/?sort=latest");
      await expect(page.locator(".list-pane a.thread-link").first()).toBeVisible();
      await settled();
      const title = `f05 new ${size.width}`;
      await write("f05", title);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(rowLink(title)).toBeInViewport();
      await settled();
      expect(await scrolled()).toBeLessThan(1);
      await expect(rowLink(title)).toBeInViewport();
    } finally {
      await resize(page, phone);
    }
  });

  test(`${width}, at the top of the list, a session rising from below the screen shows at the top of the grouped list`, async () => {
    try {
      await resize(page, size);
      await page.goto(grouped);
      await expect(page.locator(".list-pane a.thread-link").first()).toBeVisible();
      await settled();
      const last = (await sessionHeads()).at(-1) ?? "";
      await write(last, `${last} risen ${size.width}`);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expectLifted(last);
      expect(await scrolled()).toBeLessThan(1);
      await expect(page.locator(".list-pane .fold-title").first()).toBeInViewport();
    } finally {
      await resize(page, phone);
    }
  });
}

// A session still loading behind what is stuck at the top, the banner one
// at a time and the agent's header side by side grouped by agent, whose
// fold no one sees, leaves the rows on screen where they stand as its rows
// arrive.
for (const [width, size, list, stuck] of [
  ["side by side", desktop, "/?sort=latest&group=agent", ".list-pane section.group > .fold-head"],
  ["one at a time", phone, grouped, ".banner"],
] as const) {
  test(`${width}, a session loading behind what is stuck at the top leaves the rows on screen where they stand`, async () => {
    try {
      await resize(page, size);
      const free = await holdSessions();
      await page.goto(list);
      const [hidden = "", ...rest] = (await sessionHeads()).filter((name) => name !== "");
      const next = rest[0] ?? "";
      free(...rest);
      const fold = (name: string) =>
        page.locator(".list-pane section").filter({
          has: page.locator(":scope > .fold-head .fold-title", { hasText: `Session ${name}` }),
        });
      await expect(fold(hidden)).toBeVisible();
      // The held session's fold starting just below the top of the screen,
      // behind what is stuck there.
      const behind = await fold(hidden).evaluate((section, over) => {
        const pane = section.closest<HTMLElement>(".list-pane");
        const scroller = pane !== null && pane.scrollHeight > pane.clientHeight ? pane : null;
        const screenTop = scroller?.getBoundingClientRect().top ?? 0;
        (scroller ?? window).scrollBy(0, section.getBoundingClientRect().top - screenTop - 1);
        const cover = document.querySelector(over)?.getBoundingClientRect().bottom ?? 0;
        return cover - section.getBoundingClientRect().top;
      }, stuck);
      expect(behind).toBeGreaterThan(1);
      const row = fold(next).locator("a.thread-link").first();
      await expect(row).toBeInViewport();
      await page.waitForTimeout(300);
      const stood = await topOf(row);
      free(hidden);
      await expect(rowLink(`${hidden} one`)).toBeAttached();
      await settled();
      expect(Math.abs((await topOf(row)) - stood)).toBeLessThan(2);
    } finally {
      freeHeld();
      await page.unrouteAll();
      await resize(page, phone);
    }
  });

  test(`${width}, a flat list scrolled down keeps the row on screen where it stands as a thread rises past it`, async () => {
    try {
      await resize(page, size);
      await page.goto("/?sort=latest");
      const rows = page.locator(".list-pane a.thread-link");
      await expect(rows.first()).toBeVisible();
      await settled();
      // A row in the middle of the list, in the middle of the screen, and
      // the list's last, below the screen, which a message lifts to the top.
      const middleId = await rows
        .nth(Math.floor((await rows.count()) / 2))
        .getAttribute("data-thread");
      const middle = page.locator(`.list-pane a.thread-link[data-thread="${middleId}"]`);
      await middle.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await settled();
      const stood = await topOf(middle);
      const last = rows.last();
      await expect(last).not.toBeInViewport();
      const id = (await last.getAttribute("data-thread")) ?? "";
      const session = /f\d\d/.exec((await last.textContent()) ?? "")?.[0] ?? "";
      const agent = agents.get(session);
      const read = await agent?.send<ThreadGetResult>("GET", `/t/${id}`);
      const sent = await agent?.send<WriteResult>("POST", `/t/${id}/messages`, {
        request_id: `r-rise-${id}-${size.width}`,
        seen_through: read?.body.thread.last_seq,
        text: "Rising.",
      });
      expect(sent?.status).toBe(200);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(rows.first()).toHaveAttribute("data-thread", id);
      await settled();
      expect(Math.abs((await topOf(middle)) - stood)).toBeLessThan(2);
    } finally {
      await resize(page, phone);
    }
  });
}

// Grouped by agent, whose header sticks over the sessions under it: one
// session still loading wholly behind that header, and the next, whose fold
// starts there too, loading first, leave the rows of the one after them where
// they stand.
for (const [width, size] of [
  ["side by side", desktop],
  ["one at a time", phone],
] as const) {
  test(`${width}, sessions loading behind a stuck agent header, the later first, leave the rows below where they stand`, async () => {
    try {
      await resize(page, size);
      const free = await holdSessions();
      await page.goto("/?sort=latest&group=agent");
      const [pending = "", growing = "", ...rest] = (await sessionHeads()).filter(
        (name) => name !== "",
      );
      const shown = rest[0] ?? "";
      free(...rest);
      const fold = (name: string) =>
        page.locator(".list-pane section.subgroup").filter({
          has: page.locator(":scope > .fold-head .fold-title", { hasText: `Session ${name}` }),
        });
      await expect(fold(shown).locator("a.thread-link").first()).toBeVisible();
      // The growing session's fold starting just behind the foot of the
      // agent's header, stuck at the top.
      const placed = await fold(growing).evaluate((section, held) => {
        const header = section.closest("section.group")?.querySelector(":scope > .fold-head");
        const pane = section.closest<HTMLElement>(".list-pane");
        const scroller = pane !== null && pane.scrollHeight > pane.clientHeight ? pane : null;
        for (let step = 0; step < 20; step += 1) {
          const gap =
            section.getBoundingClientRect().top - (header?.getBoundingClientRect().bottom ?? 0) + 1;
          if (Math.abs(gap) < 0.5) {
            break;
          }
          (scroller ?? window).scrollBy(0, gap);
        }
        const loading = Array.from(document.querySelectorAll(".list-pane section.subgroup"))
          .find((each) =>
            each.querySelector(".fold-title")?.textContent?.includes(`Session ${held}`),
          )
          ?.querySelector(".session-threads > p");
        const screenTop =
          scroller?.getBoundingClientRect().top ??
          (Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0);
        const foot = header?.getBoundingClientRect().bottom ?? 0;
        return {
          // How far the pending session's Loading reaches below the top of
          // the screen, and below the header's foot; and how far the
          // growing session's fold starts above that foot.
          loadingShows: (loading?.getBoundingClientRect().bottom ?? 0) - screenTop,
          loadingCovered: foot - (loading?.getBoundingClientRect().bottom ?? 0),
          growingCovered: foot - section.getBoundingClientRect().top,
        };
      }, pending);
      expect(placed.loadingShows).toBeGreaterThan(0);
      expect(placed.loadingCovered).toBeGreaterThanOrEqual(0);
      expect(placed.growingCovered).toBeGreaterThan(0);
      const row = fold(shown).locator("a.thread-link").first();
      await expect(row).toBeInViewport();
      await page.waitForTimeout(300);
      const stood = await topOf(row);
      free(growing);
      await expect(rowLink(`${growing} one`)).toBeAttached();
      await page.waitForTimeout(500);
      expect(Math.abs((await topOf(row)) - stood)).toBeLessThan(2);
    } finally {
      freeHeld();
      await page.unrouteAll();
      await resize(page, phone);
    }
  });
}

// Two session groups, the first with a name long enough to wrap its header
// over several lines, holding every session but the last listed, made once.
let groupsMade = false;
async function makeGroups(): Promise<void> {
  if (groupsMade) {
    return;
  }
  groupsMade = true;
  const make = async (name: string) => {
    const made = await callWithKey<{ id: number }>(server, approver, "POST", "/groups", { name });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    return made.body.id;
  };
  const long = await make(
    "A group whose name runs long enough to wrap its header over several lines of the list",
  );
  const other = await make("Other");
  const sessions = [...agents.keys()];
  for (const session of sessions) {
    const group = session === "f01" ? other : long;
    const put = await callWithKey(server, approver, "POST", `/s/filler/${session}/group`, {
      group,
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
  }
}

// Grouped by session group, whose header sticks over the sessions under it,
// and with a page of two threads a session: one session's last row reaching
// just below the top of the screen, its Show more wholly behind that header,
// and the next session, still loading, starting behind it too, leave the
// rows of the one after them where they stand as the next loads.
for (const [width, size] of [
  ["side by side", desktop],
  ["one at a time", phone],
] as const) {
  test(`${width}, a session loading behind a stuck group header, below a Show more it covers, leaves the rows below where they stand`, async () => {
    try {
      await makeGroups();
      await resize(page, size);
      const free = await holdSessions();
      // Registered after, so it runs first: a page of two threads a session.
      await page.route(
        (url) => url.pathname === "/api/web/threads" && url.searchParams.has("session"),
        (route) => {
          const url = new URL(route.request().url());
          url.searchParams.set("limit", "2");
          return route.fallback({ url: url.toString() });
        },
      );
      await page.goto("/?sort=latest&group=session_group");
      // The first three sessions of the long-named group, whose header
      // covers them, freeing every other.
      const all = (await sessionHeads()).filter((name) => name !== "");
      const [paged = "", loading = "", shown = ""] = await page
        .locator(".list-pane section.group", { hasText: "A group whose name" })
        .locator("section.subgroup > .fold-head .fold-title")
        .evaluateAll((titles) =>
          titles.map((title) => /Session (\S+)/.exec(title.textContent ?? "")?.[1] ?? ""),
        );
      free(...all.filter((name) => name !== loading));
      const fold = (name: string) =>
        page.locator(".list-pane section.subgroup").filter({
          has: page.locator(":scope > .fold-head .fold-title", { hasText: `Session ${name}` }),
        });
      await expect(fold(paged).getByRole("button", { name: /^Show more of / })).toBeVisible();
      await expect(fold(shown).locator("a.thread-link").first()).toBeVisible();
      // The loading session's fold starting just behind the foot of the
      // group's header, stuck at the top.
      const placed = await fold(loading).evaluate((section, above) => {
        const header = section.closest("section.group")?.querySelector(":scope > .fold-head");
        const pane = section.closest<HTMLElement>(".list-pane");
        const scroller = pane !== null && pane.scrollHeight > pane.clientHeight ? pane : null;
        for (let step = 0; step < 20; step += 1) {
          const gap =
            section.getBoundingClientRect().top - (header?.getBoundingClientRect().bottom ?? 0) + 1;
          if (Math.abs(gap) < 0.5) {
            break;
          }
          (scroller ?? window).scrollBy(0, gap);
        }
        const pagedFold = Array.from(document.querySelectorAll(".list-pane section.subgroup")).find(
          (each) => each.querySelector(".fold-title")?.textContent?.includes(`Session ${above}`),
        );
        const rows = pagedFold?.querySelectorAll("a.thread-link") ?? [];
        const lastRow = rows[rows.length - 1]?.getBoundingClientRect();
        const more = pagedFold?.querySelector("button.more")?.getBoundingClientRect();
        const screenTop =
          scroller?.getBoundingClientRect().top ??
          (Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0);
        const foot = header?.getBoundingClientRect().bottom ?? 0;
        return {
          // The paged session's last row reaching below the top of the
          // screen, its Show more ending at or above the header's foot, and
          // the loading session's fold starting above that foot.
          rowShows: (lastRow?.bottom ?? 0) - screenTop,
          moreCovered: foot - (more?.bottom ?? Number.POSITIVE_INFINITY),
          loadingCovered: foot - section.getBoundingClientRect().top,
        };
      }, paged);
      expect(placed.rowShows).toBeGreaterThan(0);
      expect(placed.moreCovered).toBeGreaterThanOrEqual(0);
      expect(placed.loadingCovered).toBeGreaterThan(0);
      const row = fold(shown).locator("a.thread-link").first();
      await expect(row).toBeInViewport();
      await page.waitForTimeout(300);
      const stood = await topOf(row);
      free(loading);
      await expect(fold(loading).locator("a.thread-link").first()).toBeAttached();
      await settled();
      expect(Math.abs((await topOf(row)) - stood)).toBeLessThan(2);
    } finally {
      freeHeld();
      await page.unrouteAll();
      await resize(page, phone);
    }
  });
}
