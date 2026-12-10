// The audit log's retention warning in Chromium against the real server, on
// a server of these tests' own that delivers the log to no sink and keeps it
// 3 days, so the warning stands from the first event: above the thread list
// side by side, the list's pane keeping its foot on the screen as the warning
// comes and goes; above the thread list at a phone's width, in the page's
// flow, never covering the list; Settings showing the window as the option
// sets it; and Dismiss hiding it in this browser while another browser still
// shows it.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import type { Agent } from "./agent.ts";
import { signIn } from "./files.ts";
import { type Agention, expect, reportPolicyRefusals, resize, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let server: Agention;
let builder: Agent;
const problems: string[] = [];

const wide = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };

function collectProblems(on: Page): void {
  on.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });
  on.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
}

test.beforeAll(async ({ browser, retentionServer }) => {
  server = retentionServer;
  ({ context, page, agent: builder } = await signIn(browser, server));
  collectProblems(page);
});

test.afterAll(async () => {
  await context.close();
});

const warningOf = (on: Page) => on.locator("main .notices > .audit-warning");
const warning = () => warningOf(page);

// edges answers where an element's top and bottom are on the screen.
async function edges(element: Locator): Promise<{ top: number; bottom: number }> {
  const box = await element.boundingBox();
  if (box === null) {
    throw new Error("not shown");
  }
  return { top: box.y, bottom: box.y + box.height };
}

test("side by side, the list's pane keeps its foot on the screen as the warning comes and goes", async () => {
  // Enough threads that the list is taller than the screen.
  for (let index = 1; index <= 30; index++) {
    const created = await builder.send("POST", "/s/builder/main/threads", {
      request_id: `r-${index}`,
      title: `Report ${index}`,
      text: `Report ${index}`,
    });
    expect(created.status).toBe(200);
  }
  await resize(page, wide);
  await page.goto("/");
  await page
    .getByRole("region", { name: "Thread list" })
    .getByRole("link", { name: /^#\d+ Report 30/ })
    .click();
  await expect(warning()).toBeVisible();
  const pane = page.locator(".list-pane");
  // The pane ends at the screen's foot, below the warning, and again once
  // the warning is gone.
  const atFoot = async () => {
    await expect
      .poll(async () => Math.abs((await edges(pane)).bottom - wide.height))
      .toBeLessThanOrEqual(2);
  };
  await atFoot();
  expect((await edges(pane)).top).toBeGreaterThanOrEqual((await edges(warning())).bottom);
  await warning().getByRole("button", { name: "Dismiss" }).click();
  await expect(warning()).toHaveCount(0);
  await atFoot();
  // The dismissal is this browser's; the tests after start with none.
  await page.evaluate(() => window.localStorage.clear());
});

test("the warning stands above the thread list at a phone's width, in the page's flow", async () => {
  await resize(page, phone);
  try {
    await page.goto("/");
    await expect(warning()).toBeVisible();
    const heading = page.getByRole("heading", { level: 1, name: "Threads" });
    expect((await edges(warning())).bottom).toBeLessThanOrEqual((await edges(heading)).top);
    expect(await warning().evaluate((element) => getComputedStyle(element).position)).toBe(
      "static",
    );
    await warning().getByRole("link", { name: "Set up a sink" }).click();
    await expect(page).toHaveURL(/\/settings\/audit-log$/);
    const retention = page
      .getByRole("region", { name: "Audit log" })
      .getByRole("region", { name: "Retention" });
    await expect(retention).toBeVisible();
    // The option sets the window, so Settings offers no field to change it.
    await expect(retention.getByLabel("Days the database keeps events")).toHaveCount(0);
  } finally {
    await resize(page, wide);
  }
});

test("Dismiss hides the warning in this browser alone", async ({ browser }) => {
  await page.goto("/");
  await warning().getByRole("button", { name: "Dismiss" }).click();
  await expect(warning()).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Threads" })).toBeVisible();
  await expect(warning()).toHaveCount(0);
  // Another browser signs in through a new passkey link, which ends this
  // one's session, so it comes last.
  const other = await browser.newContext({ baseURL: server.origin, viewport: phone });
  try {
    await reportPolicyRefusals(other);
    const otherPage = await other.newPage();
    collectProblems(otherPage);
    const cdp = await other.newCDPSession(otherPage);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    await otherPage.goto(server.passkeyLink());
    await otherPage.getByLabel("Passkey name").fill("Phone");
    await otherPage.getByRole("button", { name: "Create a passkey" }).click();
    await expect(otherPage.getByRole("heading", { level: 1 })).toHaveText("Threads");
    await expect(warningOf(otherPage)).toBeVisible();
  } finally {
    await other.close();
  }
});

test("the pages ran without a console error or a page error", () => {
  expect(problems).toEqual([]);
});
