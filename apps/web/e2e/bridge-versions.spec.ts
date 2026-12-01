// Sessions whose Agention bridge speaks an API version the server refuses, in
// Chromium against the real server, on a server of these tests' own: a bridge
// too old and one too new, each refused on a call, the danger notice on its
// row and in the session open beside the rows, the Sessions tab counting
// them, and none of it once each calls at the server's version. The built
// server serves one version of the general API, so no bridge is behind it
// here; the component tests show that warning.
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

test("a session whose bridge the server refuses says so on its row and open beside it, counted on its tab, until it calls at the server's version", async ({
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
  await expect(page.locator(".notice")).toHaveCount(0);
  await expect(badge()).toHaveCount(0);

  // builder/main's bridge is too old for the server, builder/side's too new.
  expect(await list(server, main, "main", generalApi.oldest - 1)).toBe(400);
  expect(await list(server, side, "side", generalApi.version + 1)).toBe(400);
  await page.goto("/sessions");
  for (const session of ["main", "side"]) {
    await expect(row(session).locator(":scope > .notice.danger")).toBeVisible();
  }
  await expect(badge()).toHaveText("2");
  // Open beside the rows, the session says it too.
  await page.goto("/sessions/builder/main");
  await expect(open.locator(":scope > .notice.danger")).toBeVisible();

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
  await expect(badge()).toHaveCount(0);
});
