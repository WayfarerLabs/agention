// Selecting threads in the list and acting on them together, in Chromium against the real server,
// on a server of these tests' own: with a mouse, a checkbox beside each row and the header's, the
// bar marking the threads read, beside a thread too, and declining their asks before archiving
// them, which the agent reads; the header checkbox unavailable while the list holds more than one
// action takes; the whole list selected with a session folded before it loads, one thread
// unselected, and every other marked read; on a phone, holding a row down to select it, a tap
// selecting another in place of opening it, and the bar fitting the screen as it archives them;
// and the focus ring around a whole row, beside its checkbox and its pull request, which j and k
// bring into view whole, below the header a grouped list keeps at its top; the bars at the foot of
// the list and of a thread's page; and, while typing, a press in the Send row landing on the first
// try.
import type { BrowserContext, CDPSession, Locator, Page } from "@playwright/test";
import type { PublicKey, ThreadGetResult, WriteResult } from "@wayfarerlabs/agention-api";
import { registrationCode } from "@wayfarerlabs/agention-api/registration-code";
import { Agent } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import {
  type Agention,
  approve,
  expect,
  resize,
  rowHoldsStill,
  test,
  totalAtRight,
} from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
let cdp: CDPSession;
let server: Agention;
const problems: string[] = [];

// startThread starts a thread as the agent, with asks if given.
async function startThread(request: string, title: string, asks: string[] = []) {
  const answer = await agent.send("POST", threads, {
    request_id: request,
    title,
    text: "Have a look.",
    ...(asks.length === 0 ? {} : { asks: asks.map((question) => ({ question })) }),
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
}

test.beforeAll(async ({ browser, selectionServer }) => {
  server = selectionServer;
  ({ context, page, agent } = await signIn(browser, selectionServer));
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  cdp = await context.newCDPSession(page);
  await startThread("select-1", "Notes");
  await startThread("select-2", "Ports", ["Open 8080?", "Or 8443?"]);
  await startThread("select-3", "Logs");
});

test.afterAll(async () => {
  await context.close();
});

const list = () => page.getByRole("region", { name: "Thread list" });
const rowOf = (title: string) =>
  page.locator("ul.threads > li").filter({ has: page.getByRole("heading", { name: title }) });
const checkboxOf = (number: number, title: string) =>
  page.getByRole("checkbox", { name: `#${number} ${title}`, exact: true });
// The selection's actions in the bar at the list's foot, a group named by
// how many are selected.
const selected = () => page.getByRole("group", { name: / selected$/ });

// fitsWithin says an element lies within an area's width, and the page has
// nothing to scroll sideways.
async function fitsWithin(element: Locator, area: Locator): Promise<void> {
  const [shown, around] = await Promise.all([element.boundingBox(), area.boundingBox()]);
  expect(shown).not.toBeNull();
  expect(shown?.x ?? -1).toBeGreaterThanOrEqual((around?.x ?? 0) - 1);
  expect((shown?.x ?? 0) + (shown?.width ?? 0)).toBeLessThanOrEqual(
    (around?.x ?? 0) + (around?.width ?? 0) + 1,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

// touch puts a finger on the middle of an element for hold milliseconds,
// then lifts it, as Chromium's touch emulation takes it.
async function touch(element: Locator, hold: number): Promise<void> {
  const box = await element.boundingBox();
  const point = { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + 24 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.waitForTimeout(hold);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("with a mouse, checkboxes select threads, beside a thread too, and the bar marks them read and declines their asks first", async () => {
  // The chips' row ends in the header checkbox, labelled with how many
  // threads the filters keep, standing still as the list loads.
  await rowHoldsStill(page, "/", page.locator(".filter-row"));
  await expect(page.locator("input.row-select")).toHaveCount(3);
  // Each checkbox stands at the start of its row, beside its link.
  const [box, link] = await Promise.all([
    checkboxOf(1, "Notes").boundingBox(),
    rowOf("Notes").getByRole("link").boundingBox(),
  ]);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(link?.x ?? 0);

  await checkboxOf(1, "Notes").check();
  await checkboxOf(3, "Logs").check();
  await selected().getByRole("button", { name: "Mark read", exact: true }).click();
  await expect(selected()).toBeHidden();
  await expect(rowOf("Notes")).not.toHaveClass(/unread/);
  await expect(rowOf("Logs")).not.toHaveClass(/unread/);
  await expect(rowOf("Ports")).toHaveClass(/unread/);

  // Beside a thread, the bar stays within the list's pane, and Escape
  // clears the selection.
  await rowOf("Notes").getByRole("link").click();
  await expect(page.getByRole("region", { name: "Thread", exact: true })).toBeVisible();
  await checkboxOf(2, "Ports").check();
  await expect(selected()).toBeVisible();
  await fitsWithin(selected(), list());
  await page.keyboard.press("Escape");
  await expect(selected()).toBeHidden();
  await expect(checkboxOf(2, "Ports")).not.toBeChecked();

  // With more threads than one action takes, as the list's answers are made
  // to say until the page next loads, the header checkbox selects nothing
  // and says why, while rows still select, and the count, with how many are
  // shown beside it, stays at the right end of the chips' row.
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await original(input, init);
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname !== "/api/web/threads") {
        return response;
      }
      const answer = (await response.json()) as { total: number };
      return new Response(JSON.stringify({ ...answer, total: answer.total + 600 }), {
        status: response.status,
        headers: response.headers,
      });
    };
  });
  await page.getByRole("combobox", { name: "Sort" }).selectOption("Created");
  await expect(page).toHaveURL(/sort=created/);
  const tooMany = page.getByRole("checkbox", { name: /^\d+ threads?, select all$/ });
  await expect(tooMany).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("label.select-all")).toHaveAttribute("title", /.+/);
  // Described by why, and by how many are shown.
  await expect(tooMany).toHaveAccessibleDescription(/shown/);
  // Playwright waits for an aria-disabled control to be enabled, so the
  // press is forced, as a person's goes through.
  await tooMany.click({ force: true });
  await expect(tooMany).not.toBeChecked();
  await expect(selected()).toBeHidden();
  await expect(page.locator(".select-all .list-shown")).toBeVisible();
  await totalAtRight(page.locator(".filter-row"), page.locator(".select-all"));
  await checkboxOf(1, "Notes").check();
  await expect(page.getByRole("group", { name: "1 selected" })).toBeVisible();

  // The header checkbox selects every thread; declining asks first.
  await page.goto("/");
  await page.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }).check();
  await selected().getByRole("button", { name: "Decline, mark read and archive" }).click();
  // Its Confirm waits until the list has loaded under the selection.
  await page
    .locator(".bar-confirm")
    .getByRole("button", { name: "Decline, mark read and archive" })
    .click();
  await expect(page.getByText("No threads to show.")).toBeVisible();
  const read = await agent.send<ThreadGetResult>("GET", "/t/2");
  expect(read.body.messages.at(-1)).toMatchObject({
    author: { kind: "person" },
    answers: [
      { ask: 1, declined: true },
      { ask: 2, declined: true },
    ],
  });
});

test("on a phone, the header checkbox shows with nothing selected, labelled with the count, and selects the whole list; holding a row selects it, a tap selects another, and the bar's actions fit as they archive them", async () => {
  await startThread("select-4", "Phone one");
  await startThread("select-5", "Phone two");
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  await resize(page, { width: 390, height: 844 });
  try {
    await page.goto("/");
    await expect(rowOf("Phone one")).toBeVisible();
    await expect(page.locator("input.row-select")).toHaveCount(0);

    // The header checkbox, labelled with the count, ends the row above the
    // list's first thread, taking no row of its own, and selects every
    // thread shown, each row then showing its checkbox, until it is cleared.
    const selectAll = page.getByRole("checkbox", { name: /^\d+ threads?, select all$/ });
    const row = page.locator(".filter-row");
    await totalAtRight(row, row.locator(".select-all"));
    await selectAll.check();
    const rows = page.locator("ul.threads > li");
    await expect(page.locator("input.row-select")).toHaveCount(await rows.count());
    for (const box of await page.locator("input.row-select").all()) {
      await expect(box).toBeChecked();
    }
    await expect(selected()).toBeVisible();
    await selectAll.uncheck();
    await expect(selected()).toBeHidden();
    await expect(page.locator("input.row-select")).toHaveCount(0);

    await touch(rowOf("Phone one").getByRole("link"), 900);
    await expect(checkboxOf(4, "Phone one")).toBeChecked();
    await expect(selected()).toBeVisible();
    await touch(rowOf("Phone two").getByRole("link"), 50);
    await expect(checkboxOf(5, "Phone two")).toBeChecked();
    // Neither opened its thread.
    expect(new URL(page.url()).pathname).toBe("/");
    await fitsWithin(selected(), page.locator("main"));

    await selected().getByRole("button", { name: "Mark read and archive", exact: true }).click();
    await expect(page.getByText("No threads to show.")).toBeVisible();
    // Focus the action left goes to the page's heading as the list empties.
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  } finally {
    await resize(page, wide);
  }
});

// The bars at the foot of the list and of a thread's page.
const listBar = () => page.getByRole("region", { name: "List actions" });
const threadBar = () => page.getByRole("region", { name: "Thread actions" });
const sendRow = () => page.locator(".composer .actions");

// boxOf is where an element is on screen.
async function boxOf(element: Locator) {
  const box = await element.boundingBox();
  expect(box).not.toBeNull();
  return box ?? { x: 0, y: 0, width: 0, height: 0 };
}

// oneRow says a bar's buttons and links stand on one row, within the
// screen's width, each a fingertip tall, with nothing to scroll sideways.
async function oneRow(bar: Locator, count: number): Promise<void> {
  const controls = bar.locator(".bar-button");
  await expect(controls).toHaveCount(count);
  const width = page.viewportSize()?.width ?? 0;
  const boxes = await Promise.all((await controls.all()).map(boxOf));
  for (const box of boxes) {
    expect(Math.abs(box.y - (boxes[0]?.y ?? 0))).toBeLessThanOrEqual(1);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  }
  await fitsWithin(bar, page.locator("main"));
}

// notCovered says the element with focus is the one on top at its middle.
async function notCovered(): Promise<void> {
  const [name, shown] = await page.evaluate(() => {
    const focused = document.activeElement as HTMLElement;
    const at = focused.getBoundingClientRect();
    const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
    return [focused.outerHTML.slice(0, 80), hit !== null && focused.contains(hit)];
  });
  expect(shown, `${name} is covered`).toBe(true);
}

test("on a phone, down to the narrowest, the list's bar holds its buttons on one row in both states, and the thread's bar its ways off the page, which work", async () => {
  test.setTimeout(120_000);
  const long = Array.from(
    { length: 12 },
    (_, index) => `Line ${index + 1} of what the agent found, long enough to wrap on a phone.`,
  ).join("\n\n");
  for (const [request, title, asks] of [
    ["bar-1", "Bar one", []],
    ["bar-2", "Bar two", ["Keep it?"]],
    ["bar-3", "Bar three", []],
  ] as const) {
    const answer = await agent.send("POST", threads, {
      request_id: request,
      title,
      text: long,
      ...(asks.length === 0 ? {} : { asks: asks.map((question) => ({ question })) }),
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  }
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  const heading = page.getByRole("heading", { level: 1 });
  try {
    // Mark all read from the foot of a list scrolled down leaves the list
    // where it is, its rows where they stood as the status above them says
    // what it did, focus going to Select all above the list without
    // scrolling to it.
    await resize(page, { width: 390, height: 500 });
    await page.goto("/");
    await expect(rowOf("Bar two")).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    const lastRow = page.locator("a.thread-link").last();
    const topOf = () => lastRow.evaluate((row) => row.getBoundingClientRect().top);
    const stood = await topOf();
    const markAll = listBar().getByRole("button", { name: "Mark all read" });
    await markAll.click();
    await expect(markAll).toBeDisabled();
    await expect(page.getByRole("checkbox", { name: /^\d+ threads?, select all$/ })).toBeFocused();
    expect(Math.abs((await topOf()) - stood)).toBeLessThan(2);

    for (const width of [390, 320]) {
      await resize(page, { width, height: 844 });
      await page.goto("/");
      await expect(rowOf("Bar two")).toBeVisible();
      await oneRow(listBar(), 2);
      await touch(rowOf("Bar one").getByRole("link"), 900);
      await expect(selected()).toBeVisible();
      await oneRow(listBar(), 5);
      await selected().getByRole("button", { name: "Clear selection" }).click();
      await expect(selected()).toBeHidden();

      // On the thread holding an ask, its bar holds four on one row, and
      // Archive all waits, saying why when pressed.
      await rowOf("Bar two").getByRole("link").click();
      await expect(heading).toHaveText(/Bar two/);
      await oneRow(threadBar(), 4);
      const archiveAll = threadBar().getByRole("button", { name: "Archive all", exact: true });
      await expect(archiveAll).toHaveAttribute("aria-disabled", "true");
      const why = threadBar().locator(".bar-caption");
      await expect(why).toBeHidden();
      await archiveAll.focus();
      await page.keyboard.press("Enter");
      await expect(why).toBeVisible();
      await expect(heading).toHaveText(/Bar two/);

      // A control in the messages focused from the keyboard is never under
      // the bar.
      await heading.focus();
      const messages = page.getByRole("region", { name: "Messages" });
      const inMessages = () =>
        messages.evaluate((region) => region.contains(document.activeElement));
      let reached = 0;
      for (let step = 0; step < 30; step += 1) {
        await page.keyboard.press("Tab");
        if (await inMessages()) {
          reached += 1;
          await notCovered();
        } else if (reached > 0) {
          break;
        }
      }
      expect(reached).toBeGreaterThan(0);

      // With the composer on screen, its Send row stands just above the
      // bar.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.getByRole("heading", { name: "Reply" }).scrollIntoViewIfNeeded();
      const [row, bar] = await Promise.all([boxOf(sendRow()), boxOf(threadBar())]);
      expect(row.y + row.height).toBeLessThanOrEqual(bar.y + 1);

      // Below, Above and Threads go where they say.
      await threadBar().getByRole("button", { name: "Thread below" }).click();
      await expect(heading).toHaveText(/Bar (one|three)/);
      await threadBar().getByRole("button", { name: "Thread above" }).click();
      await expect(heading).toHaveText(/Bar two/);
      await threadBar().getByRole("link", { name: "Back to threads" }).click();
      await expect(listBar()).toBeVisible();
    }

    // Writing on a short screen, as a phone's keyboard leaves it, the bar
    // rests under the composer, so the Send row holds the foot of the
    // screen, and floats again once the box is left.
    await resize(page, { width: 320, height: 520 });
    await rowOf("Bar three").getByRole("link").click();
    await expect(heading).toHaveText(/Bar three/);
    const box = page.getByLabel("Message", { exact: true });
    await box.focus();
    await box.evaluate((element) => element.scrollIntoView({ block: "end" }));
    await page.keyboard.type("Backfill them.");
    const row = await boxOf(sendRow());
    expect(row.y).toBeGreaterThanOrEqual(0);
    expect(row.y + row.height).toBeLessThanOrEqual(520);
    // The bar has stepped aside, below the screen, so the row stands at the
    // foot of the screen itself.
    const resting = await boxOf(threadBar());
    expect(resting.y).toBeGreaterThanOrEqual(520 - 1);
    expect(row.y + row.height).toBeGreaterThan(520 - resting.height / 2);
    await page.keyboard.press("Escape");
    await expect(threadBar()).toHaveCSS("position", "sticky");
    await box.fill("");

    // On a phone held sideways, too short for the Send row and the bar
    // together, the bar rests after the composer, and Send is never under
    // it.
    await resize(page, { width: 844, height: 390 });
    await expect(threadBar()).toHaveCSS("position", "static");
    await page.getByRole("heading", { name: "Reply" }).scrollIntoViewIfNeeded();
    const send = page.getByRole("button", { name: "Send", exact: true });
    const sendBox = await boxOf(send);
    expect(sendBox.y + sendBox.height).toBeLessThanOrEqual(390);
    expect(
      await send.evaluate((button) => {
        const at = button.getBoundingClientRect();
        const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
        return hit !== null && button.contains(hit);
      }),
    ).toBe(true);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const [sideRow, sideBar] = await Promise.all([boxOf(sendRow()), boxOf(threadBar())]);
    expect(sideBar.y).toBeGreaterThanOrEqual(sideRow.y + sideRow.height - 1);
  } finally {
    await resize(page, wide);
  }
});

test("side by side, each pane's bar keeps to its pane, the list's on the screen before the page scrolls", async () => {
  await resize(page, { width: 1280, height: 800 });
  await page.goto("/");
  await rowOf("Bar one").getByRole("link").click();
  await expect(threadBar()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const [bar, pane] of [
    [listBar(), list()],
    [threadBar(), page.getByRole("region", { name: "Thread", exact: true })],
  ] as const) {
    await fitsWithin(bar, pane);
    const shown = await boxOf(bar);
    expect(shown.y + shown.height).toBeLessThanOrEqual(800 + 1);
  }
  // The list's bar covers the pane's foot, so no row shows beneath it.
  const [bar, pane] = await Promise.all([boxOf(listBar()), boxOf(list())]);
  expect(bar.y + bar.height).toBeGreaterThanOrEqual(pane.y + pane.height - 1);
});

// ringsRow says the one focus ring that the row or an element in it draws
// outlines the row's card, as far beyond it on every side.
async function ringsRow(row: Locator): Promise<void> {
  const { rings, card } = await row.evaluate((shown) => {
    const box = (element: Element) => element.getBoundingClientRect();
    const rings = [shown, ...shown.querySelectorAll("*")].flatMap((element) => {
      const style = getComputedStyle(element);
      if (style.outlineStyle === "none" || parseFloat(style.outlineWidth) === 0) {
        return [];
      }
      const out = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
      const { left, top, right, bottom } = box(element);
      return [{ left: left - out, top: top - out, right: right + out, bottom: bottom + out }];
    });
    const { left, top, right, bottom } = box(shown);
    return { rings, card: { left, top, right, bottom } };
  });
  expect(rings).toHaveLength(1);
  const ring = rings[0] ?? card;
  const beyond = [
    card.left - ring.left,
    card.top - ring.top,
    ring.right - card.right,
    ring.bottom - card.bottom,
  ];
  expect(beyond[0]).toBeGreaterThan(0);
  for (const side of beyond) {
    expect(Math.abs(side - (beyond[0] ?? 0))).toBeLessThanOrEqual(0.5);
  }
}

test("side by side, the focus ring outlines the whole row, the current one and a selected one too, and j and k bring the ring into view within the pane, above its bar", async () => {
  // Rows with a pull request beneath their link, enough to fill the pane.
  for (let index = 1; index <= 6; index += 1) {
    const answer = await agent.send("POST", threads, {
      request_id: `ring-${index}`,
      title: `Ring ${index}`,
      text: "Have a look.",
      pull_requests: [{ repo: "acme/agention", number: 100 + index }],
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  }
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  try {
    await resize(page, { width: 1280, height: 600 });
    await page.goto("/");
    const rows = page.locator("ul.threads > li");
    const first = rows.first();
    await first.locator("a.thread-link").click();
    await expect(first.locator("a.thread-link")).toHaveAttribute("aria-current", "page");
    await first.locator("input.row-select").focus();
    await page.keyboard.press("Tab");
    await expect(first.locator("a.thread-link")).toBeFocused();
    await ringsRow(first);
    await page.keyboard.press("x");
    await expect(first).toHaveClass(/selected/);
    await ringsRow(first);

    // Each row j and then k reach shows its whole ring in the pane, above
    // its bar.
    const focused = page.locator("ul.threads > li:has(> a.thread-link:focus)");
    const count = await rows.count();
    const steps = [
      ...Array.from({ length: count - 1 }, (_, index) => ["j", index + 1] as const),
      ...Array.from({ length: count - 1 }, (_, index) => ["k", count - 2 - index] as const),
    ];
    for (const [key, step] of steps) {
      await page.keyboard.press(key);
      await expect(rows.nth(step).locator("a.thread-link")).toBeFocused();
      await ringsRow(focused);
      const [card, pane, bar] = await Promise.all([
        boxOf(focused),
        boxOf(list()),
        boxOf(listBar()),
      ]);
      expect(card.y - 5).toBeGreaterThanOrEqual(pane.y);
      expect(card.y + card.height + 5).toBeLessThanOrEqual(bar.y);
    }
  } finally {
    await resize(page, wide);
  }
});

// belowHeader says how far the focus ring of what has focus, the row's
// around a row whose link has it, lies below its group's header, stuck at
// the top of the list or in its place; and whether that header is stuck, its
// group's top scrolled away above it.
async function belowHeader(): Promise<{ header: number; stuck: boolean }> {
  return page.evaluate(() => {
    const focus = document.activeElement;
    if (!(focus instanceof HTMLElement)) {
      throw new Error("nothing has focus");
    }
    const ringed = focus.closest(".thread-row:has(> .thread-link:focus-visible)") ?? focus;
    const style = getComputedStyle(ringed);
    const reach = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    const ring = ringed.getBoundingClientRect().top - reach;
    const group = focus.closest(".group");
    const head = group?.querySelector(":scope > .fold-head")?.getBoundingClientRect();
    return {
      header: ring - (head?.bottom ?? -Infinity),
      stuck: group !== null && head !== undefined && group.getBoundingClientRect().top < head.top,
    };
  });
}

test("grouped, j, k, and Shift+Tab keep the rows and headers they reach clear of the header stuck at the top, beside a thread and one at a time", async () => {
  // A session's threads under two topics, so the list folds topics under the
  // session, and the keys cross both.
  for (let index = 1; index <= 6; index += 1) {
    const answer = await agent.send("POST", threads, {
      request_id: `sticky-${index}`,
      title: `Sticky ${index}`,
      text: "Have a look.",
      topic: index % 2 === 0 ? "even" : "odd",
      pull_requests: [{ repo: "acme/agention", number: 200 + index }],
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  }
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  const clear = async () => {
    const below = await belowHeader();
    expect(below.header).toBeGreaterThanOrEqual(0);
    return below.stuck ? 1 : 0;
  };
  try {
    // How many controls a row holds for Shift+Tab: with a mouse, its link,
    // checkbox, and pull request; on a phone, which resize gives a touch
    // screen, its link and pull request, since a row's checkbox shows there
    // only once a held row starts a selection.
    for (const { controls, ...size } of [
      { width: 1280, height: 600, controls: 3 },
      { width: 360, height: 600, controls: 2 },
    ]) {
      await resize(page, size);
      await page.goto("/?group=topic");
      const links = page.locator("ul.threads > li > a.thread-link");
      await expect(links).not.toHaveCount(0);
      const count = await links.count();
      // What j and k stop at: the headers' buttons and the rows' links.
      const stops = page.locator(".list-pane :is(.fold-toggle, a.thread-link)");
      const stopCount = await stops.count();
      // A stop under a header stuck at the top stays clear of it; an outer
      // header is the one that sticks.
      const clearOf = async (index: number) =>
        (await stops.nth(index).evaluate((stop) => stop.closest(".group > .fold-body") !== null))
          ? await clear()
          : 0;

      // Down with j to the last stop, then up with k to the first.
      await stops.first().focus();
      for (let index = 1; index < stopCount; index += 1) {
        await page.keyboard.press("j");
        await expect(stops.nth(index)).toBeFocused();
        await clearOf(index);
      }
      let stuck = 0;
      for (let index = stopCount - 2; index >= 0; index -= 1) {
        await page.keyboard.press("k");
        await expect(stops.nth(index)).toBeFocused();
        stuck += await clearOf(index);
      }
      expect(stuck).toBeGreaterThan(0);

      // Back with Shift+Tab from the last row's pull request until focus
      // leaves the groups, through each row's controls and the topics'
      // headers.
      await links.last().locator("..").locator(".row-code-links a").focus();
      let reached = 0;
      stuck = 0;
      for (let presses = 0; presses < 10 * count; presses += 1) {
        await page.keyboard.press("Shift+Tab");
        const where = await page.evaluate(() => {
          const focus = document.activeElement;
          return focus?.closest(".group > .fold-body")
            ? "body"
            : focus?.closest(".group")
              ? "head"
              : "out";
        });
        if (where === "out") {
          break;
        }
        if (where === "body") {
          reached += 1;
          stuck += await clear();
        }
      }
      expect(reached).toBeGreaterThanOrEqual(controls * count - 1);
      expect(stuck).toBeGreaterThan(0);
    }
  } finally {
    await resize(page, wide);
  }
});

test("on a desktop, pressing Send while typing sends at the first press, the Send row holding still under the pointer", async () => {
  const long = Array.from(
    { length: 12 },
    (_, index) => `Line ${index + 1} of what the agent found, long enough to fill the screen.`,
  ).join("\n\n");
  const started = await agent.send<WriteResult>("POST", threads, {
    request_id: "press-1",
    title: "Press once",
    text: long,
  });
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  try {
    await resize(page, { width: 1280, height: 500 });
    await page.goto("/");
    await rowOf("Press once").getByRole("link").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Press once/);
    const box = page.getByLabel("Message", { exact: true });
    // typeAtFoot types in the message box, focused at the foot of the screen,
    // where the bar rests after the composer and the Send row holds the foot.
    const typeAtFoot = async (words: string) => {
      await box.focus();
      await box.evaluate((element) => element.scrollIntoView({ block: "end" }));
      await page.keyboard.type(words);
      await expect(threadBar()).toHaveCSS("position", "static");
    };
    // pressCenter presses an element in the middle with the mouse, saying
    // whether it held still through the press.
    const pressCenter = async (element: Locator) => {
      const at = await boxOf(element);
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await page.mouse.down();
      const still = (await boxOf(element)).y === at.y;
      await page.mouse.up();
      return still;
    };
    await typeAtFoot("On its way");
    // A checkbox in the row takes the first press and the focus a press gives.
    const archive = page.getByRole("checkbox", { name: "Archive after sending" });
    expect(await pressCenter(archive)).toBe(true);
    await expect(archive).toBeChecked();
    await expect(archive).toBeFocused();
    // A pick list takes focus at the press, as it needs to open.
    await typeAtFoot(".");
    const after = page.getByRole("combobox", { name: "After sending" });
    await pressCenter(after);
    await expect(after).toBeFocused();
    await page.keyboard.press("Escape");
    await box.focus();
    await box.evaluate((element) => element.scrollIntoView({ block: "end" }));
    await expect(threadBar()).toHaveCSS("position", "static");
    const send = page.getByRole("button", { name: "Send", exact: true });
    const before = await boxOf(send);
    const row = await boxOf(sendRow());
    expect(row.y + row.height).toBeGreaterThan(500 - 2);
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    // Pressing leaves the row where it was, so the release lands on Send too.
    expect((await boxOf(send)).y).toBe(before.y);
    await page.mouse.up();
    await expect
      .poll(async () => {
        const read = await agent.send<ThreadGetResult>("GET", `/t/${started.body.thread_id}`);
        return read.body.messages.at(-1)?.text;
      })
      .toBe("On its way.");
  } finally {
    await resize(page, wide);
  }
});

test("pressing Send while typing in an ask's box sends the answer at the first press", async () => {
  const started = await agent.send<WriteResult>("POST", threads, {
    request_id: "press-ask",
    title: "Press an answer",
    text: Array.from(
      { length: 12 },
      (_, index) => `Line ${index + 1} of what the agent found.`,
    ).join("\n\n"),
    asks: [{ question: "Which port?" }],
  });
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  try {
    await resize(page, { width: 1280, height: 500 });
    await page.goto(`/t/${started.body.thread_id}`);
    const answer = page.locator(".message textarea").first();
    await answer.focus();
    await answer.evaluate((element) => element.scrollIntoView({ block: "end" }));
    await page.keyboard.type("8443");
    // With the composer's top in view and focus still in the ask's box, the
    // bar rests and the Send row holds the foot of the screen.
    await page
      .getByRole("heading", { name: "Reply" })
      .evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect(answer).toBeFocused();
    await expect(threadBar()).toHaveCSS("position", "static");
    const send = page.getByRole("button", { name: "Send", exact: true });
    const before = await boxOf(send);
    expect(before.y + before.height).toBeGreaterThan(500 - 20);
    expect(before.y + before.height).toBeLessThanOrEqual(500);
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    expect((await boxOf(send)).y).toBe(before.y);
    await page.mouse.up();
    await expect
      .poll(async () => {
        const read = await agent.send<ThreadGetResult>("GET", `/t/${started.body.thread_id}`);
        return read.body.messages.at(-1)?.answers?.[0]?.text;
      })
      .toBe("8443");
  } finally {
    await resize(page, wide);
  }
});

test("the header checkbox selects the whole list, a folded session's threads not yet loaded among them, and unselecting one acts on all but that one", async () => {
  // Two sessions of an agent of this test's own, which the list is
  // filtered to: sorter/folded, folded before it ever loads its threads, and
  // sorter/open.
  const register = async (session: string) => {
    const key = new Agent(server);
    await key.send("POST", "/registrations", { agent: "sorter", session });
    await approve(page, registrationCode(key.publicKey as PublicKey));
    return key;
  };
  const folded = await register("folded");
  const open = await register("open");
  const start = async (as: Agent, session: string, title: string) => {
    const answer = await as.send("POST", `/s/sorter/${session}/threads`, {
      request_id: `sorter-${title.replaceAll(" ", "-")}`,
      title,
      text: "Have a look.",
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  };
  for (const title of ["Folded one", "Folded two", "Folded three"]) {
    await start(folded, "folded", title);
  }
  await start(open, "open", "Open one");
  await start(open, "open", "Open two");
  await page.evaluate(() =>
    window.localStorage.setItem(
      "agention.collapsed-groups.session",
      JSON.stringify({ all: "folded", except: ["session:sorter/open"] }),
    ),
  );
  await page.goto("/?agent=sorter&group=session");
  await expect(rowOf("Open two")).toBeVisible();
  const foldedButton = page.getByRole("button", { name: "Agent sorter Session folded" });
  const foldedHead = page.locator(".group-head").filter({ has: foldedButton });
  await expect(foldedButton).toHaveAttribute("aria-expanded", "false");
  const selectAll = page.getByRole("checkbox", { name: "5 threads, select all" });
  await expect(page.locator(".select-all .list-shown")).toHaveText("2 shown");
  await selectAll.check();
  await expect(page.getByRole("group", { name: "5 selected" })).toBeVisible();
  await expect(foldedHead.locator(".roll-up-selected")).toHaveText("3 selected");
  // Unselecting one leaves all but that one, the folded session's threads
  // among them.
  await rowOf("Open one").locator("input.row-select").uncheck();
  await expect(page.getByRole("group", { name: "4 selected" })).toBeVisible();
  expect(await selectAll.evaluate((box) => (box as HTMLInputElement).indeterminate)).toBe(true);
  const acted = page.waitForRequest(
    (request) =>
      request.url().endsWith("/api/web/threads/actions/matching") && request.method() === "POST",
  );
  await selected().getByRole("button", { name: "Mark read", exact: true }).click();
  await page
    .locator(".bar-confirm")
    .getByRole("button", { name: "Mark read", exact: true })
    .click();
  expect((await acted).postDataJSON()).toMatchObject({ expected: 5, except: [{}] });
  await expect(page.getByRole("group", { name: / selected$/ })).toBeHidden();
  // Exactly the thread unselected is still unread.
  await page.goto("/?agent=sorter&unread=true");
  await expect(page.locator("ul.threads > li")).toHaveCount(1);
  await expect(rowOf("Open one")).toBeVisible();
});

test("the pages ran without a console error or a page error", () => {
  expect(problems).toEqual([]);
});
