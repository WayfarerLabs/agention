// The divider between the list and the pane beside it, at a desktop's width,
// in Chromium against the real server, on a server of these tests' own:
// dragging it, with the mouse or a finger, gives the list more or less
// width, which this browser keeps across a reload and shares with the
// Sessions tab's rows, while a click alone keeps nothing; the arrow keys
// move it a step, Home and End to the list's narrowest and widest, and Enter
// and a double-click return it to the default, 30% of the width from 20rem
// to 36rem; the list keeps within its minimum and leaves what is open its
// own, as the window narrows too, whatever width is kept; focus from the
// keyboard shows in forced colors too; and at a phone's width there is no
// divider.
import type { BrowserContext, Page } from "@playwright/test";
import { signIn } from "./files.ts";
import { type Agention, expect, resize, test, withinTheScreen } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let server: Agention;
const problems: string[] = [];

// The key the web UI keeps the list's width under (pane-divider.tsx).
const listWidthKey = "agention.list-width";
// A rem at the browser's usual text size, the step an arrow key moves the
// divider, and the panes' minimums, in pixels.
const rem = 16;
const listMinimum = 20 * rem;
const openMinimum = 36 * rem;
const wide = { width: 1280, height: 800 };

test.beforeAll(async ({ browser, listWidthServer }) => {
  server = listWidthServer;
  ({ context, page } = await signIn(browser, server));
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
});

test.afterAll(async () => {
  await context.close();
  expect(problems).toEqual([]);
});

const divider = (list = "Thread list") => page.getByRole("separator", { name: `${list} width` });
const layout = () => page.locator(".side-by-side");
const openPane = () => layout().locator(":scope > section").last();
const kept = () => page.evaluate((key) => window.localStorage.getItem(key), listWidthKey);

// The list's width as laid out: from the layout's edge to the divider.
async function listWidth(list?: string): Promise<number> {
  const [at, box] = await Promise.all([divider(list).boundingBox(), layout().boundingBox()]);
  return (at?.x ?? Number.NaN) - (box?.x ?? Number.NaN);
}

async function openWidth(): Promise<number> {
  return (await openPane().boundingBox())?.width ?? Number.NaN;
}

// The default: 30% of the layout's width, from 20rem to 36rem.
async function defaultWidth(): Promise<number> {
  const width = (await layout().boundingBox())?.width ?? Number.NaN;
  return Math.min(36 * rem, Math.max(listMinimum, 0.3 * width));
}

// drag drags the divider sideways by a number of pixels with the mouse, or
// to the window's edge, short of it.
async function drag(by: number, list?: string): Promise<void> {
  const box = await divider(list).boundingBox();
  expect(box).not.toBeNull();
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const y = Math.min((box?.y ?? 0) + (box?.height ?? 0) / 2, wide.height - 10);
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Within the window, where the pointer can go.
  await page.mouse.move(Math.min(Math.max(x + by, 1), wide.width - 1), y, { steps: 5 });
  await page.mouse.up();
}

const near = async (measured: () => Promise<number>, expected: number) =>
  expect.poll(async () => Math.abs((await measured()) - expected)).toBeLessThanOrEqual(1);

test("dragging the divider widens the list, kept across a reload and for the Sessions tab's rows, until Enter or a double-click returns it to the default", async () => {
  await page.goto("/");
  await expect(divider()).toBeVisible();
  const before = await listWidth();
  expect(Math.abs(before - (await defaultWidth()))).toBeLessThanOrEqual(1);
  expect(await kept()).toBeNull();
  await expect(divider()).toHaveAttribute("aria-valuenow", String(Math.round(before)));

  await expect(divider()).toHaveAttribute("aria-orientation", "vertical");
  const listPane = page.getByRole("region", { name: "Thread list" });
  await expect(divider()).toHaveAttribute(
    "aria-controls",
    (await listPane.getAttribute("id")) ?? "",
  );
  await expect(divider()).toHaveAttribute("aria-valuetext", /\d/);

  // A click alone keeps nothing, so the default stays the default.
  await divider().click();
  await near(listWidth, before);
  expect(await kept()).toBeNull();

  await drag(120);
  await near(listWidth, before + 120);
  const chosen = Math.round(before + 120);
  expect(await kept()).toBe(String(chosen));
  await expect(divider()).toHaveAttribute("aria-valuenow", String(chosen));
  // The mouse leaves no ring of the keyboard's focus behind.
  expect(await divider().evaluate((shown) => shown.matches(":focus-visible"))).toBe(false);

  await page.reload();
  await near(listWidth, chosen);

  await page
    .getByRole("navigation", { name: "Views" })
    .getByRole("link", { name: /^Sessions/ })
    .click();
  await near(() => listWidth("Session list"), chosen);

  await page.goto("/");
  await divider().focus();
  await page.keyboard.press("ArrowRight");
  await near(listWidth, chosen + rem);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await near(listWidth, chosen - rem);
  await page.keyboard.press("Home");
  await near(listWidth, listMinimum);
  expect(await kept()).toBe(String(listMinimum));
  await page.keyboard.press("End");
  const widest = Number(await divider().getAttribute("aria-valuemax"));
  await near(listWidth, widest);
  expect(await openWidth()).toBeGreaterThanOrEqual(openMinimum - 1);
  expect(await kept()).toBe(String(Math.round(widest)));
  await page.keyboard.press("Enter");
  await near(listWidth, before);
  expect(await kept()).toBeNull();

  await drag(-40);
  await near(listWidth, before - 40);
  await divider().dblclick();
  await near(listWidth, before);
  expect(await kept()).toBeNull();
});

test("the list keeps within its minimum and leaves what is open its own, as the window narrows too, whatever width is kept", async () => {
  await page.goto("/");
  try {
    await drag(2000);
    const max = Number(await divider().getAttribute("aria-valuemax"));
    await near(listWidth, max);
    expect(await openWidth()).toBeGreaterThanOrEqual(openMinimum - 1);
    // The widest leaves what is open its 36rem in pixels, and the width kept
    // is the width laid out.
    const [whole, gap] = await Promise.all([layout().boundingBox(), divider().boundingBox()]);
    expect(
      Math.abs(max - ((whole?.width ?? Number.NaN) - (gap?.width ?? Number.NaN) - openMinimum)),
    ).toBeLessThanOrEqual(1);
    expect(await kept()).toBe(String(Math.round(max)));

    // Narrower, the list gives way; wider again, it returns to the width kept.
    const widest = Math.round(max);
    await resize(page, { width: 1100, height: wide.height });
    await expect
      .poll(async () => Number(await divider().getAttribute("aria-valuemax")))
      .toBeLessThan(max);
    const narrower = Number(await divider().getAttribute("aria-valuemax"));
    await near(listWidth, narrower);
    expect(await openWidth()).toBeGreaterThanOrEqual(openMinimum - 1);
    await resize(page, wide);
    await near(listWidth, widest);

    await drag(-2000);
    await near(listWidth, listMinimum);
    await expect(divider()).toHaveAttribute("aria-valuemin", String(listMinimum));
    await page.reload();
    await near(listWidth, listMinimum);

    // A width kept beyond the bounds lays out within them, and one that is
    // not a width leaves the default.
    await page.evaluate((key) => window.localStorage.setItem(key, "99999"), listWidthKey);
    await page.reload();
    await near(listWidth, max);
    expect(await openWidth()).toBeGreaterThanOrEqual(openMinimum - 1);
    await page.evaluate((key) => window.localStorage.setItem(key, "wide"), listWidthKey);
    await page.reload();
    await near(listWidth, await defaultWidth());
  } finally {
    await page.evaluate((key) => window.localStorage.removeItem(key), listWidthKey);
    await resize(page, wide);
  }
});

test("a finger drags the divider on a touch screen at a desktop's width", async () => {
  await resize(page, wide, true);
  const touch = await context.newCDPSession(page);
  try {
    await page.goto("/");
    const before = await listWidth();
    const box = await divider().boundingBox();
    const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
    const y = Math.min((box?.y ?? 0) + (box?.height ?? 0) / 2, wide.height - 10);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let moved = 20; moved <= 100; moved += 20) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + moved, y }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await near(listWidth, before + 100);
    expect(await kept()).toBe(String(Math.round(before + 100)));
  } finally {
    await touch.detach();
    await page.evaluate((key) => window.localStorage.removeItem(key), listWidthKey);
    await resize(page, wide);
  }
});

test("focus from the keyboard shows in forced colors, as a Windows contrast theme has them", async () => {
  await page.emulateMedia({ forcedColors: "active" });
  try {
    await page.goto("/");
    await page.keyboard.press("Shift");
    await divider().focus();
    expect(await divider().evaluate((shown) => shown.matches(":focus-visible"))).toBe(true);
    await expect(divider()).toHaveCSS("outline-style", "solid");
    expect(
      Number.parseFloat(await divider().evaluate((shown) => getComputedStyle(shown).outlineWidth)),
    ).toBeGreaterThan(0);
  } finally {
    await page.emulateMedia({ forcedColors: "none" });
  }
});

test("at a phone's width there is no divider, and the list takes the screen's width, whatever width is kept", async () => {
  await page.evaluate((key) => window.localStorage.setItem(key, "500"), listWidthKey);
  try {
    await resize(page, { width: 390, height: 844 });
    await page.goto("/");
    const list = page.getByRole("heading", { level: 1 });
    await expect(list).toHaveText("Threads");
    await expect(page.getByRole("separator")).toHaveCount(0);
    await expect(layout()).toHaveCount(0);
    await withinTheScreen(page.locator(".list-pane"));
    const pane = await page.locator(".list-pane").boundingBox();
    expect(pane?.width ?? 0).toBeGreaterThan(390 - 2 * rem - 1);
  } finally {
    await page.evaluate((key) => window.localStorage.removeItem(key), listWidthKey);
    await resize(page, wide);
  }
});
