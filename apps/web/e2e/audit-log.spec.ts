// The audit log in Chromium against the real server, on a server of these
// tests' own that delivers the log to standard output: the sink shown as
// configured, a key's writes found in Settings' Audit log's table by
// narrowing to the key, and in the key's Recent activity; a retention window
// saved there and found in the log; and the section fitting a phone's width,
// the credential's column giving way.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { callWithKey } from "./agent.ts";
import { type Agention, expect, reportPolicyRefusals, resize, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let server: Agention;
const problems: string[] = [];

const wide = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };

test.beforeAll(async ({ browser, auditServer }) => {
  server = auditServer;
  context = await browser.newContext({ baseURL: server.origin, viewport: wide });
  await reportPolicyRefusals(context);
  page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  const cdp = await context.newCDPSession(page);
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
  // The operator signs in, so the sign-in is recent enough to create keys.
  await page.goto(server.passkeyLink());
  await page.getByLabel("Passkey name").fill("Laptop");
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Threads");
});

test.afterAll(async () => {
  await context.close();
});

const keys = () => page.getByRole("region", { name: "API keys" });
const log = () => page.getByRole("region", { name: "Audit log" });
const events = () => log().getByRole("region", { name: "Events" });
// The events' rows, each found by its header, the action's cell, which holds
// the row's disclosure button.
const eventRows = () =>
  events()
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader") });

// createKey creates a key in Settings with the scopes given, and answers its
// secret.
async function createKey(name: string, scopes: string[]): Promise<string> {
  await page.goto("/settings/api-keys");
  await keys().getByRole("button", { name: "Create an API key" }).click();
  await keys().getByLabel("Name").fill(name);
  for (const scope of scopes) {
    await keys().getByRole("checkbox", { name: scope }).check();
  }
  await keys().getByRole("button", { name: "Create key" }).click();
  const secret = await keys().getByLabel("API key", { exact: true }).inputValue();
  await keys().getByRole("button", { name: "Done" }).click();
  return secret;
}

async function expectNoOverflow() {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("a key's writes are found in the audit log, narrowed to the key, and in its recent activity", async () => {
  const writer = await createKey("Writer", ["sessions:write"]);
  expect((await callWithKey(server, writer, "POST", "/groups", { name: "Infra" })).status).toBe(
    200,
  );

  await page.goto("/settings/audit-log");
  // Standard output is configured, as agention serve gives the operations its
  // sinks, so no hint to forget it shows; and it catches up.
  const stdout = log()
    .getByRole("listitem")
    .filter({ has: page.getByText("Standard output") });
  await expect(stdout).toContainText("Up to date");
  await expect(stdout).not.toContainText("No longer configured");
  const written = eventRows().filter({ hasText: "API key Writer" }).first();
  await expect(written.getByRole("rowheader")).toHaveText("createGroup");

  await written.getByRole("button").click();
  await events().getByRole("button", { name: "Only this credential" }).click();
  await expect(page).toHaveURL(/\?credential_kind=api_key&credential_id=\d+$/);
  // Only the key's own events remain: its first use and its write.
  await expect(eventRows()).toHaveCount(2);
  await expect(eventRows().first().getByRole("rowheader")).toHaveText("createGroup");
  await expect(eventRows().last().getByRole("rowheader")).toHaveText("activateApiKey");

  await page.goto("/settings/api-keys");
  const key = keys().getByRole("article", { name: "API key Writer" });
  await key.getByText("Recent activity").click();
  await expect(
    key.getByRole("table", { name: "Recent activity" }).getByRole("rowheader", {
      name: "createGroup",
    }),
  ).toBeVisible();
  await key.getByRole("link", { name: "All of its activity in the audit log" }).click();
  await expect(eventRows()).toHaveCount(2);
});

test("a window saved in Settings is recorded, a sink holding what it removes", async () => {
  await page.goto("/settings/audit-log");
  const retention = log().getByRole("region", { name: "Retention" });
  const days = retention.getByLabel("Days the database keeps events");
  await expect(days).toHaveValue("365");
  // Standard output holds its place in the log, so the window may shorten.
  await days.fill("30");
  await retention.getByRole("button", { name: "Save" }).click();
  await expect(eventRows().first().getByRole("rowheader")).toHaveText("setAuditSettings");
  await expect(days).toHaveValue("30");
});

test("the audit log fits a phone's width, an event opened", async () => {
  await resize(page, phone);
  try {
    await page.goto("/settings/audit-log");
    await eventRows().first().getByRole("button").click();
    await expect(events().locator("pre")).toBeVisible();
    // The credential's column gives way to the opened row's naming it.
    await expect(events().getByRole("columnheader", { name: "Credential" })).toBeHidden();
    await expect(events().locator("dd.audit-credential-fact")).toBeVisible();
    // The opened row spans only the columns shown, so the outcome's column
    // still reaches the table's edge, with no empty column after it.
    const right = async (cell: Locator) => {
      const box = await cell.boundingBox();
      return box === null ? Number.NaN : box.x + box.width;
    };
    const tableRight = await right(events().getByRole("table"));
    expect(
      Math.abs((await right(eventRows().first().locator("td.audit-outcome"))) - tableRight),
    ).toBeLessThanOrEqual(1);
    await expectNoOverflow();
    await events().getByRole("checkbox", { name: "Failures only" }).check();
    await expect(page).toHaveURL(/outcome=failure/);
    await expectNoOverflow();
    // Each sink not set up opens onto how to set it up, within the width.
    const setups = log().getByText("How to set it up");
    for (let index = 0; index < (await setups.count()); index++) {
      await setups.nth(index).click();
    }
    await expect(log().locator("details[open] pre")).toHaveCount(2);
    await expectNoOverflow();
  } finally {
    await resize(page, wide);
  }
});

test("the pages ran without a console error or a page error", () => {
  expect(problems).toEqual([]);
});
