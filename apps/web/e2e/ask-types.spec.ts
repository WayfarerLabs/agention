// Ask types in Chromium against the real server, on a server of these tests'
// own: at a phone's width a merge and a review say so on their rows and their
// cards and a decision says nothing; the Type filter in the sheet, with its
// counts, narrows the list to merges, one is answered from its page, and the
// list keeps the other alone; and that list, saved as a view, opens again with
// the filter, its chip and its counts.
import type { BrowserContext, Page } from "@playwright/test";
import type { Agent } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import { expect, resize, test, withinTheScreen } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
const problems: string[] = [];

test.beforeAll(async ({ browser, askTypesServer }) => {
  ({ context, page, agent } = await signIn(browser, askTypesServer));
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  await ask("Parser fix", { type: "merge", suggestions: [{ label: "Merged" }] });
  await ask("Release", { type: "merge", impact: "blocking" });
  await ask("Requirements", { type: "review" });
  await ask("Old table", {});
  await resize(page, { width: 390, height: 844 });
});

test.afterAll(async () => {
  await context.close();
  expect(problems).toEqual([]);
});

// ask starts a thread as the agent holding one ask.
async function ask(title: string, fields: object): Promise<void> {
  const answer = await agent.send("POST", threads, {
    request_id: `r-${title.replaceAll(" ", "-")}`,
    title,
    asks: [{ question: "What now?", ...fields }],
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
}

const rowOf = (title: string) =>
  page.locator("ul.threads > li").filter({ has: page.getByRole("heading", { name: title }) });
const rows = () => page.locator("ul.threads > li");
const sheet = () => page.getByRole("dialog", { name: "Filters" });
const typeBox = (name: string) =>
  sheet()
    .getByRole("group", { name: "Type" })
    .getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });
// The card of the one ask of the thread open.
const card = () => page.getByRole("region", { name: /^Ask 1: / });
const chip = () => page.getByRole("button", { name: "Remove filter: Type: Merge" });

// counted checks how many threads the open sheet says a type keeps.
const counted = (name: string, threads: string) =>
  expect(typeBox(name)).toHaveAccessibleName(`${name}, ${threads}`);

test("a merge and a review say so on the row and the card, and a decision does not", async () => {
  await page.goto("/");
  await expect(rows()).toHaveCount(4);
  for (const [title, type] of [
    ["Parser fix", "Merge"],
    ["Requirements", "Review"],
    ["Old table", undefined],
  ] as const) {
    await page.goto("/");
    const tags = rowOf(title).getByRole("listitem");
    const details = card().locator(".ask-details");
    await expect(tags.first()).toHaveText(type ?? "Normal priority");
    await rowOf(title).getByRole("link").first().click();
    await expect(details).toHaveText(
      type === undefined ? /^Normal priority/ : new RegExp(`^${type}\\b`),
    );
    await withinTheScreen(details);
  }
});

test("the Type filter narrows the list to merges, and one answered leaves it", async () => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Filters/ }).click();
  await counted("Decision", "1 thread");
  await counted("Review", "1 thread");
  await counted("Merge", "2 threads");
  await counted("Action", "0 threads");
  await typeBox("Merge").check();
  await expect(page).toHaveURL("/?ask_type=merge&sort=priority");
  for (const box of await sheet().getByRole("group", { name: "Type" }).locator("label").all()) {
    await withinTheScreen(box);
  }
  await sheet()
    .getByRole("button", { name: /^Show / })
    .click();
  await expect(sheet()).toBeHidden();
  await expect(chip()).toBeVisible();
  await expect(rows()).toHaveCount(2);

  await rowOf("Parser fix").getByRole("link").first().click();
  await card().getByRole("radio", { name: "Merged" }).check();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // Sending goes back to the list, still narrowed, which no longer holds it.
  await expect(page).toHaveURL("/?ask_type=merge&sort=priority");
  await expect(rows()).toHaveCount(1);
  await expect(rowOf("Release")).toBeVisible();
});

test("a view of merges opens with the filter, its chip, and its counts", async () => {
  await page.goto("/?ask_type=merge");
  await page.getByRole("button", { name: /^Saved views/ }).click();
  const views = page.getByRole("dialog", { name: "Saved views" });
  await views.getByRole("button", { name: "Save as new view" }).click();
  await views.getByLabel("New view's name").fill("Merges");
  await views.getByRole("button", { name: "Save view" }).click();
  await expect(views.getByRole("link", { name: "Merges", exact: true })).toBeVisible();

  await page.goto("/");
  await expect(rows()).toHaveCount(4);
  await page.getByRole("button", { name: /^Saved views/ }).click();
  await views.getByRole("link", { name: "Merges", exact: true }).click();
  await expect(page).toHaveURL("/?ask_type=merge&sort=priority");
  await expect(chip()).toBeVisible();
  await expect(rows()).toHaveCount(1);
  await page.getByRole("button", { name: /^Filters/ }).click();
  await expect(typeBox("Merge")).toBeChecked();
  await counted("Merge", "1 thread");
  await counted("Review", "1 thread");
});
