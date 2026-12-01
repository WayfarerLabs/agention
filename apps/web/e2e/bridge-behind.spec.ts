// A session whose Agention bridge is behind the server, in Chromium against
// the real server, on a server of these tests' own: the notice on its row and
// in the session open beside the rows, none on a current session, and none
// once its bridge calls at the server's version.
//
// The built server serves only its own version of the general API, so no
// call can state an older one here. The tests write the version a call from
// an older bridge records into the server's database instead, as that call
// would leave it; the server's HTTP tests prove that such a call records it
// (apps/server/src/http/general-api-older.test.ts).
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { generalApi, type PublicKey } from "@wayfarerlabs/agention-api";
import { registrationCode } from "@wayfarerlabs/agention-api/registration-code";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Agent } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import { type Agention, approve, expect, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
let side: Agent;

test.beforeAll(async ({ browser, bridgeBehindServer: server }) => {
  ({ context, page, agent } = await signIn(browser, server));
  side = new Agent(server);
  const registered = await side.send("POST", "/registrations", {
    agent: "builder",
    session: "side",
  });
  expect(registered.status, JSON.stringify(registered.body)).toBeLessThan(300);
  await approve(page, registrationCode(side.publicKey as PublicKey));
  // Each session calls once, so each records the version its bridge states.
  for (const [each, session] of [
    [agent, "main"],
    [side, "side"],
  ] as const) {
    const listed = await each.send("GET", `/s/builder/${session}/threads`);
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
  }
});

test.afterAll(async () => {
  await context.close();
});

// recordVersion writes the general API version a session's latest call
// stated, as the server records it, into the server's database while it
// runs.
function recordVersion(server: Agention, session: string, version: number): void {
  const db = new DatabaseSync(path.join(server.data, "agention.db"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const { changes } = db
      .prepare(
        `UPDATE sessions SET general_api_version = ?
         WHERE name = ? AND agent_id = (SELECT id FROM agents WHERE name = 'builder')`,
      )
      .run(version, session);
    expect(changes).toBe(1);
  } finally {
    db.close();
  }
}

const row = (session: string): Locator =>
  page
    .locator(".session-row")
    .filter({ has: page.getByRole("button", { name: `Options for builder/${session}` }) });

test("a session whose bridge is behind says so on its row and open beside it, until it calls at the server's version", async ({
  bridgeBehindServer: server,
}) => {
  const open = page.locator(".session-open");
  await page.goto("/sessions");
  await expect(row("main")).toBeVisible();
  await expect(page.locator(".notice.warning")).toHaveCount(0);

  recordVersion(server, "main", generalApi.version - 1);
  await page.goto("/sessions");
  await expect(row("main").locator(":scope > .notice.warning")).toBeVisible();
  await expect(row("side").locator(".notice.warning")).toHaveCount(0);
  // Open beside the rows, the session says it too.
  await page.goto("/sessions/builder/main");
  await expect(open.locator(":scope > .notice.warning")).toBeVisible();

  // Its bridge updated, its calls state the server's version again.
  const listed = await agent.send("GET", threads);
  expect(listed.status, JSON.stringify(listed.body)).toBe(200);
  await page.goto("/sessions/builder/main");
  await expect(open.locator(".session-summary")).toBeVisible();
  await expect(page.locator(".notice.warning")).toHaveCount(0);
});
