// The threads above and below in a grouped list, in Chromium against the real
// server, on a server of these tests' own: Thread above and Thread below skip
// a folded group as the list draws it, beside the list and on a phone, where
// no list is mounted, and leave the folds as they are; and Archive all on the
// top row, going to the thread above, finds none there, as the list showed
// it, though its group would move once the thread is gone.
import type { BrowserContext, Page } from "@playwright/test";
import type { PublicKey, WriteResult } from "@wayfarerlabs/agention-api";
import { registrationCode } from "@wayfarerlabs/agention-api/registration-code";
import { Agent } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import { type Agention, approve, expect, resize, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let server: Agention;

// write starts a thread as an agent, failing on anything the server refuses.
async function write(as: Agent, path: string, title: string): Promise<void> {
  const created = await as.send<WriteResult>("POST", path, {
    request_id: `r-${title.replaceAll(" ", "-")}`,
    title,
    text: title,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
}

// register registers and approves a session as a new agent's key.
async function register(agent: string, session: string): Promise<Agent> {
  const key = new Agent(server);
  await key.send("POST", "/registrations", { agent, session });
  await approve(page, registrationCode(key.publicKey as PublicKey));
  return key;
}

test.beforeAll(async ({ browser, navigationServer }) => {
  server = navigationServer;
  let builder: Agent;
  ({ context, page, agent: builder } = await signIn(browser, server));
  const side = await register("builder", "side");
  const reviewer = await register("reviewer", "main");
  // Oldest first, so by latest message builder/main leads the list with
  // Alpha two, its own oldest thread the oldest of all.
  await write(builder, threads, "Alpha one");
  await write(reviewer, "/s/reviewer/main/threads", "Review one");
  await write(side, "/s/builder/side/threads", "Side one");
  await write(builder, threads, "Alpha two");
});

test.afterAll(async () => {
  await context.close();
});

const wide = { width: 1280, height: 720 };
const phone = { width: 390, height: 844 };
// Grouped by session: builder/main's Alpha two and Alpha one, then
// builder/side's Side one, then reviewer/main's Review one.
const grouped = "/?group=session&sort=latest";
const list = () => page.getByRole("region", { name: "Thread list" });
const heading = () => page.getByRole("heading", { level: 1 });
const rowLink = (title: string) =>
  list().getByRole("link", { name: new RegExp(`^#\\d+ ${title}`) });
const sideHeader = () =>
  page.locator(".list-pane").getByRole("button", { name: "Agent builder Session side" });

test("Thread above and Thread below skip a folded group, beside the list and on a phone", async () => {
  await resize(page, wide);
  await page.goto(grouped);
  await expect(rowLink("Side one")).toBeVisible();
  await sideHeader().click();
  await expect(rowLink("Side one")).toHaveCount(0);
  await rowLink("Alpha one").click();
  await expect(heading()).toHaveText(/Alpha one$/);
  await page.keyboard.press("]");
  await expect(heading()).toHaveText(/Review one$/);
  await expect(rowLink("Review one")).toHaveAttribute("aria-current", "page");
  // The fold stays as it was.
  await expect(sideHeader()).toHaveAttribute("aria-expanded", "false");
  // On a phone, with no list beside the thread, the thread above skips it too.
  await resize(page, phone);
  await expect(list()).toHaveCount(0);
  await page.getByRole("button", { name: "Thread above", exact: true }).click();
  await expect(heading()).toHaveText(/Alpha one$/);
  await resize(page, wide);
  await expect(sideHeader()).toHaveAttribute("aria-expanded", "false");
  await sideHeader().click();
  await expect(rowLink("Side one")).toBeVisible();
});

test("Archive all on the top row, going to the thread above, finds none and goes back to the list", async () => {
  await resize(page, wide);
  await page.goto("/settings/threads");
  await page
    .getByRole("combobox", { name: "When you finish a thread, go to" })
    .selectOption("above");
  await page.goto(grouped);
  await rowLink("Alpha two").click();
  await expect(heading()).toHaveText(/Alpha two$/);
  await page.getByRole("button", { name: /^Archive all, then / }).click();
  await expect(heading()).toHaveText("Threads");
  await expect(page.getByRole("status")).not.toBeEmpty();
  await expect(rowLink("Alpha two")).toHaveCount(0);
});
