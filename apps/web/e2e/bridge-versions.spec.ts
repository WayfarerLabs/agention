// Sessions whose Agention bridge speaks an API version other than the
// server's, in Chromium against the real server, on a server of these tests'
// own: a bridge behind the server, served, one too old and one too new, each
// refused on a call. Each row is marked with the problem in its tone, its
// agent's header counts them in the worst one's, the open session alone
// says what each costs and how to fix it, and the Sessions tab counts the
// errors alone; none of it once each calls at the server's version.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { generalApi, generalApiHeader, type PublicKey } from "@wayfarerlabs/agention-api";
import { registrationCode } from "@wayfarerlabs/agention-api/registration-code";
import { Agent, type AgentServer, callServer } from "./agent.ts";
import { signIn } from "./files.ts";
import { approve, expect, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let main: Agent;
let side: Agent;

test.beforeAll(async ({ browser, bridgeVersionsServer: server }) => {
  ({ context, page, agent: main } = await signIn(browser, server));
  side = new Agent(server);
  const registered = await side.send("POST", "/registrations", {
    agent: "builder",
    session: "side",
  });
  expect(registered.status, JSON.stringify(registered.body)).toBeLessThan(300);
  await approve(page, registrationCode(side.publicKey as PublicKey));
});

test.afterAll(async () => {
  await context.close();
});

// list has builder/<session> list its threads, as its bridge does, stating
// the general API version given, and answers the status.
async function list(
  server: AgentServer,
  agent: Agent,
  session: string,
  version: number,
): Promise<number> {
  const path = `/api/s/builder/${session}/threads`;
  const answer = await callServer(
    server,
    "GET",
    path,
    `Bearer ${agent.token("GET", path)}`,
    undefined,
    { [generalApiHeader]: String(version) },
  );
  return answer.status;
}

const row = (session: string): Locator =>
  page
    .locator(".session-row")
    .filter({ has: page.getByRole("button", { name: `Options for builder/${session}` }) });

// The count the Sessions tab's badge shows, if any.
const badge = () =>
  page
    .getByRole("navigation", { name: "Views" })
    .getByRole("link", { name: /^Sessions/ })
    .locator('.badge [aria-hidden="true"]');

// The problem mark on a session's row, in either tone.
const problemMark = (session: string): Locator =>
  row(session).locator(".session-head .mark:is(.warning, .danger)");

// The problem mark on builder's header, in either tone.
const rolledUp = (): Locator =>
  page
    .locator(".group-head, .subgroup-head")
    .filter({ has: page.getByRole("button", { name: /^Agent builder/ }) })
    .locator(".mark:is(.warning, .danger)");

test("a session's bridge problem is marked on its row and its agent, said open, and its errors counted on the tab, until it calls at the server's version", async ({
  bridgeVersionsServer: server,
}) => {
  const open = page.locator(".session-open");
  for (const [agent, session] of [
    [main, "main"],
    [side, "side"],
  ] as const) {
    expect(await list(server, agent, session, generalApi.version)).toBe(200);
  }
  await page.goto("/sessions");
  await expect(row("side")).toBeVisible();
  await expect(page.locator(".session-head .mark:is(.warning, .danger)")).toHaveCount(0);
  await expect(badge()).toHaveCount(0);

  // builder/main's bridge is too old for the server, and builder/side's
  // behind it, which the server still serves.
  expect(generalApi.oldest).toBeLessThan(generalApi.version);
  expect(await list(server, main, "main", generalApi.oldest - 1)).toBe(400);
  expect(await list(server, side, "side", generalApi.oldest)).toBe(200);
  await page.goto("/sessions");
  await expect(problemMark("main")).toHaveClass(/\bdanger\b/);
  await expect(problemMark("side")).toHaveClass(/\bwarning\b/);
  await expect(rolledUp()).toHaveClass(/\bdanger\b/);
  await expect(rolledUp().locator(':scope > span[aria-hidden="true"]')).toHaveText("2");
  await expect(page.locator(".session-row .notice")).toHaveCount(0);
  await expect(badge()).toHaveText("1");
  // Open beside the rows, each says what its problem costs.
  await page.goto("/sessions/builder/main");
  await expect(open.locator(":scope > .notice.danger")).toBeVisible();
  await page.goto("/sessions/builder/side");
  await expect(open.locator(":scope > .notice.warning")).toBeVisible();

  // builder/side's bridge is too new for the server: two errors.
  expect(await list(server, side, "side", generalApi.version + 1)).toBe(400);
  await page.goto("/sessions");
  await expect(problemMark("side")).toHaveClass(/\bdanger\b/);
  await expect(badge()).toHaveText("2");

  // Its bridge fixed, each calls at the server's version again.
  for (const [agent, session] of [
    [main, "main"],
    [side, "side"],
  ] as const) {
    expect(await list(server, agent, session, generalApi.version)).toBe(200);
  }
  await page.goto("/sessions/builder/main");
  await expect(open.locator(".session-summary")).toBeVisible();
  await expect(page.locator(".notice")).toHaveCount(0);
  await expect(page.locator(".mark:is(.warning, .danger)")).toHaveCount(0);
  await expect(badge()).toHaveCount(0);
});
