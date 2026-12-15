// Snoozing in Chromium against the real server, on a server of these tests'
// own: at a phone's width the operator snoozes a blocking ask from its page,
// each choice showing the time it means; the thread leaves the list and the
// Blocking asks view, and the Snoozed filter lists it with its wake time and
// Unsnooze; its page says until when, its ask still answerable, and
// Unsnooze brings it back. Unsnooze on the filter's row takes the row out of
// the list, focus going to the row in its place. On a desktop a picked time
// past a year is refused, a picked time snoozes, and Unsnooze on the
// filter's row ends it.
import type { BrowserContext, Page } from "@playwright/test";
import type { Agent } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import { expect, resize, test, withinTheScreen } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
const problems: string[] = [];

test.beforeAll(async ({ browser, snoozeServer }) => {
  ({ context, page, agent } = await signIn(browser, snoozeServer));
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

// ask starts a thread as the agent holding one blocking ask.
async function ask(request: string, title: string): Promise<void> {
  const answer = await agent.send("POST", threads, {
    request_id: request,
    title,
    asks: [{ question: "Ship it?", impact: "blocking" }],
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
}

const rowOf = (title: string) =>
  page.locator("ul.threads > li").filter({ has: page.getByRole("heading", { name: title }) });
const snoozeSheet = () => page.getByRole("dialog", { name: "Snooze until" });
const snoozedLine = () => page.locator(".thread-header .thread-status.snoozed");

// onlySnoozed shows the list of snoozed threads through the filter sheet.
async function onlySnoozed(): Promise<void> {
  await page.getByRole("button", { name: /^Filters/ }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await sheet.getByRole("group", { name: "Snoozed" }).getByRole("radio", { name: /^Only/ }).check();
  await sheet.getByRole("button", { name: /^Show / }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/[?&]snoozed=only(&|$)/);
}

test("on a phone, a blocking ask snoozed from its page leaves the list and Blocking asks, and comes back on Unsnooze", async () => {
  await ask("phone-1", "Release checklist");
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  try {
    await resize(page, { width: 390, height: 844 });
    await page.goto("/");
    await rowOf("Release checklist").getByRole("link").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Release checklist/);
    // The bar holds Snooze beside Archive all down to the narrowest phone.
    await resize(page, { width: 320, height: 700 });
    for (const name of [/^Snooze, then /, /^Archive all, then /]) {
      await withinTheScreen(page.getByRole("button", { name }));
    }
    await resize(page, { width: 390, height: 844 });

    await page.getByRole("button", { name: /^Snooze, then / }).click();
    await expect(snoozeSheet()).toBeVisible();
    // Each choice shows the time it means, in the browser's time zone.
    const times = await snoozeSheet()
      .locator(".snooze-choices time")
      .evaluateAll((shown) =>
        shown.map((each) => {
          const at = new Date(each.getAttribute("datetime") ?? "");
          return { ahead: at.getTime() - Date.now(), hour: at.getHours(), day: at.getDay() };
        }),
      );
    const [later, morning, week] = times;
    expect(later?.ahead).toBeGreaterThan(3 * 60 * 60 * 1000 - 60_000);
    expect(later?.ahead).toBeLessThanOrEqual(3 * 60 * 60 * 1000);
    expect([morning?.hour, week?.hour, week?.day]).toEqual([9, 9, 1]);
    expect(morning?.ahead).toBeGreaterThan(0);
    expect(week?.ahead).toBeGreaterThan(0);
    await withinTheScreen(snoozeSheet().getByRole("button", { name: /^Next week/ }));

    await snoozeSheet()
      .getByRole("button", { name: /^Tomorrow morning/ })
      .click();
    // Snoozing finishes the thread, as Archive all does: back to the list,
    // which leaves it out, as the Blocking asks view does.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Threads");
    await expect(rowOf("Release checklist")).toHaveCount(0);
    await page.goto("/?impact=blocking");
    await expect(page.locator("ul.threads > li")).toHaveCount(0);

    await onlySnoozed();
    const row = rowOf("Release checklist");
    await expect(row).toHaveCount(1);
    const snoozed = row.locator(".row-snooze");
    await expect(snoozed.locator("time")).toHaveCount(1);
    await withinTheScreen(snoozed.getByRole("button", { name: "Unsnooze" }));

    // Its page says until when, with Unsnooze, its ask still answerable.
    await row.getByRole("link").click();
    await expect(snoozedLine()).toBeVisible();
    await expect(snoozedLine().locator("time")).toHaveCount(1);
    await withinTheScreen(snoozedLine());
    const card = page.getByRole("region", { name: "Ask 1: Ship it?" });
    await expect(card.getByRole("button", { name: "Decline to answer" })).toBeEnabled();
    await snoozedLine().getByRole("button", { name: "Unsnooze" }).click();
    await expect(snoozedLine()).toHaveCount(0);

    await page.goto("/");
    await expect(rowOf("Release checklist")).toHaveCount(1);
  } finally {
    await resize(page, wide);
  }
});

test("on a phone, Unsnooze on the filter's row takes the row out, focus going to the row in its place", async () => {
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  try {
    await resize(page, { width: 390, height: 844 });
    for (const [request, title] of [
      ["phone-2", "Rotate the certificates"],
      ["phone-3", "Renew the domain"],
    ] as const) {
      await ask(request, title);
      await page.goto("/");
      await rowOf(title).getByRole("link").click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(new RegExp(title));
      await page.getByRole("button", { name: /^Snooze, then / }).click();
      await snoozeSheet()
        .getByRole("button", { name: /^Tomorrow morning/ })
        .click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Threads");
    }
    await onlySnoozed();
    const rows = page.locator("ul.threads > li");
    await expect(rows).toHaveCount(2);
    const first = rows.first();
    const title = await first.getByRole("heading").textContent();
    const unsnooze = first.locator(".row-snooze").getByRole("button", { name: "Unsnooze" });
    await unsnooze.focus();
    await page.keyboard.press("Enter");
    // Sooner than the list's own refresh, every 10 seconds, would take it.
    await expect(rows).toHaveCount(1, { timeout: 5_000 });
    await expect(rows.first().getByRole("heading")).not.toHaveText(title ?? "");
    await expect(rows.first().getByRole("link")).toBeFocused();
  } finally {
    await resize(page, wide);
  }
});

test("on a desktop, a picked time snoozes, one past a year is refused, and Unsnooze on the filter's row ends it", async () => {
  await ask("wide-1", "Rotate the keys");
  await page.goto("/");
  await rowOf("Rotate the keys").getByRole("link").click();
  const pane = page.getByRole("region", { name: "Thread", exact: true });
  await expect(pane.getByRole("heading", { level: 1 })).toHaveText(/Rotate the keys/);
  await pane.getByRole("button", { name: /^Snooze, then / }).click();
  const field = snoozeSheet().getByLabel("Pick a date and time");
  const local = (days: number) =>
    page.evaluate((ahead) => {
      const at = new Date(Date.now() + ahead * 24 * 60 * 60 * 1000);
      const two = (value: number) => String(value).padStart(2, "0");
      return (
        `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}` +
        `T${two(at.getHours())}:${two(at.getMinutes())}`
      );
    }, days);
  await field.fill(await local(400));
  await snoozeSheet().getByRole("button", { name: "Snooze", exact: true }).click();
  await expect(snoozeSheet().getByRole("alert")).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill(await local(2));
  await snoozeSheet().getByRole("button", { name: "Snooze", exact: true }).click();
  await expect(snoozeSheet()).toBeHidden();
  await expect(rowOf("Rotate the keys")).toHaveCount(0);

  await onlySnoozed();
  const row = rowOf("Rotate the keys");
  await expect(row).toHaveCount(1);
  await row.locator(".row-snooze").getByRole("button", { name: "Unsnooze" }).click();
  await expect(row).toHaveCount(0);
  await page.goto("/");
  await expect(rowOf("Rotate the keys")).toHaveCount(1);
});
