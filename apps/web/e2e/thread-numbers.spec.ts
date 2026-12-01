// Threads numbered across the system, in Chromium against the real server, on
// a server of these tests' own, where another session starts a thread before
// builder/main starts its own, so each of builder/main's threads has a number
// other than its number within the session: the list, the thread's head, its
// messages and a link to it name it by its number; a thread and a message
// each open at an address made from it, which a message's options copy;
// searching a number finds its thread beside those that mention it; and an
// address from before threads were numbered across the system opens the same
// thread at its own address (Old format (agention#218): that part goes then).
import type { BrowserContext, Page } from "@playwright/test";
import type { WriteResult } from "@wayfarerlabs/agention-api";
import type { Agent } from "./agent.ts";
import { signIn, startOtherThread, threads } from "./files.ts";
import { type Agention, expect, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
let server: Agention;
const problems: string[] = [];
// builder/main's threads, by their numbers: its threads 1 and 2.
let database: number;
let checklist: number;

// start starts a thread as builder/main, answering its number.
async function start(request: string, body: Record<string, unknown>): Promise<number> {
  const created = await agent.send<WriteResult>("POST", threads, { request_id: request, ...body });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  return created.body.thread_id;
}

test.beforeAll(async ({ browser, threadNumbersServer }) => {
  server = threadNumbersServer;
  ({ context, page, agent } = await signIn(browser, server));
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: server.origin,
  });
  page.on("console", (message) => {
    // Old format (agention#218): the old address of a thread the operator has
    // none of is looked up and answered not_found, which the page shows.
    const lookup = /\/api\/web\/s\/[^/]+\/[^/]+\/threads\/\d+\/id$/.test(message.location().url);
    if (message.type() === "error" && !lookup) {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  await startOtherThread(page, server);
  database = await start("database", { title: "Pick a database", text: "SQLite or Postgres?" });
  const answer = await agent.send<WriteResult>("POST", `/t/${database}/messages`, {
    request_id: "database-2",
    seen_through: 1,
    text: "Leaning to SQLite.",
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  checklist = await start("checklist", {
    title: "Release checklist",
    text: `Waits on the database choice in #${database}.`,
    references: [{ label: "The database choice", thread_id: database }],
  });
  // A number that starts with the database thread's is not its number.
  await start("build-log", {
    title: "Build log",
    text: `See #${database}3, ${database}00px wide.`,
  });
});

test.afterAll(async () => {
  await context.close();
  expect(problems).toEqual([]);
});

const heading = () => page.getByRole("heading", { level: 1 });
const article = (seq: number) =>
  page.getByRole("article", { name: `Message ${seq} by builder/main` });

test("the list, a thread's head and its messages name it by its number, and it opens at its address", async () => {
  expect(database).not.toBe(1);
  await page.goto("/");
  await page.getByRole("heading", { name: `#${database} Pick a database`, exact: true }).click();
  await expect(page).toHaveURL(`/t/${database}`);
  await expect(heading()).toHaveText(`#${database} Pick a database`);
  await expect(page).toHaveTitle(new RegExp(`^#${database} Pick a database · `));
  await expect(article(2).locator(".message-head")).toContainText(`#${database}.2`);

  // A link to another thread goes to its address.
  await page.goto(`/t/${checklist}`);
  const link = article(1).getByRole("link", { name: `#${database} The database choice` });
  await expect(link).toHaveAttribute("href", `/t/${database}`);
  await link.click();
  await expect(heading()).toHaveText(`#${database} Pick a database`);
});

test("a message's address opens its thread at it, marked as the address's target", async () => {
  await page.goto(`/t/${database}.1`);
  await expect(heading()).toHaveText(`#${database} Pick a database`);
  await expect(article(1)).toBeFocused();
  await expect(article(1)).toHaveAttribute("aria-current", "location");
  await expect(article(2)).not.toHaveAttribute("aria-current", "location");
});

test("a message's options copy its address, which opens the thread at it", async () => {
  await page.goto(`/t/${checklist}`);
  await page.getByRole("button", { name: "Options for message 1" }).click();
  await page.getByRole("button", { name: "Copy address" }).click();
  const copied = `${server.origin}/t/${checklist}.1`;
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(copied);
  await expect(article(1).getByRole("status")).toBeVisible();
  await page.goto(copied);
  await expect(heading()).toHaveText(`#${checklist} Release checklist`);
  await expect(article(1)).toBeFocused();
});

test("searching a thread's number, or a message's, finds the thread beside those that mention it", async () => {
  const rows = page.locator("ul.threads").getByRole("heading");
  const row = (name: string) => rows.filter({ hasText: name });
  await page.goto(`/?search=${encodeURIComponent(`#${database}`)}`);
  await expect(row(`#${database} Pick a database`)).toHaveCount(1);
  await expect(row(`#${checklist} Release checklist`)).toHaveCount(1);
  // Build log mentions numbers starting with it, which are not its.
  await expect(rows).toHaveCount(2);
  await page.goto(`/?search=${encodeURIComponent(`#${database}.2`)}`);
  await expect(row(`#${database} Pick a database`)).toHaveCount(1);
  // With other words, the thread stays only while they match it too.
  await page.goto(`/?search=${encodeURIComponent(`#${database} SQLite`)}`);
  await expect(row(`#${database} Pick a database`)).toHaveCount(1);
  await expect(rows).toHaveCount(1);
});

// Old format (agention#218): an old address.
test("an address from before threads were numbered across the system opens the same thread at its own", async () => {
  await page.goto("/s/builder/main/threads/1");
  await expect(page).toHaveURL(`/t/${database}`);
  await expect(heading()).toHaveText(`#${database} Pick a database`);
  // One the operator has no thread for says so where the thread would be.
  await page.goto("/s/builder/main/threads/9");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL("/s/builder/main/threads/9");
});
