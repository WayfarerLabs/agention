// cspell:ignore filechooser
// Drafts in Chromium against the real server, on a server of these tests'
// own: a reply with an answer, notes, and a file written in one browser and
// finished in another, which the first then shows ended; two pages of one
// draft, the older offering the newer and keeping its words until chosen;
// two tabs that typed into one draft offline and went without a word, both
// offering their words on reopening; two tabs open on one draft meeting once,
// without trading words; a tab that met a newer draft with nothing unsaved
// leaving nothing to offer back once it closes; words written offline kept on
// the device and saved once back online; the list's Draft filter finding a
// draft on an archived thread; drafts a browser kept before the server kept
// them moved to it from two browsers, the second offering the choice; a new
// thread's draft found on another device, and dropped from the notice
// closing its sheet leaves; and a copy the server never confirmed gone once
// the browser signs out.
import type { Browser, BrowserContext, Page } from "@playwright/test";
import type { ThreadGetResult, WriteResult } from "@wayfarerlabs/agention-api";
import type { Agent } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import { type Agention, expect, reportPolicyRefusals, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
let server: Agention;
const problems: string[] = [];

const composer = (on: Page = page) => on.getByRole("region", { name: "Reply" });
// The composer's text box, named Additional information beside an answer.
const messageBox = (on: Page = page) =>
  composer(on).getByLabel(/^(Message|Additional information)$/);
const saved = (on: Page = page) => composer(on).getByText("Draft saved");

// write starts a thread as the agent, asking what is given, and returns its
// number.
async function write(title: string, fields: Record<string, unknown> = {}): Promise<number> {
  const created = await agent.send<WriteResult>("POST", threads, {
    request_id: `r-${title.replaceAll(" ", "-")}`,
    title,
    text: title,
    ...fields,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  return created.body.thread_id;
}

// elsewhere opens another browser signed in as this one, which holds none of
// this browser's storage, as another device does.
async function elsewhere(browser: Browser): Promise<{ other: BrowserContext; tab: Page }> {
  const other = await browser.newContext({
    baseURL: server.origin,
    viewport: { width: 1280, height: 800 },
  });
  await reportPolicyRefusals(other);
  await other.addCookies(await context.cookies());
  const tab = await other.newPage();
  tab.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  return { other, tab };
}

// Browser drafts (remove 30 days after P1 ships): keepOld and the test that uses it.
// keepOld keeps a draft in a page's storage as browsers did before the server
// kept drafts.
async function keepOld(on: Page, id: number, text: string): Promise<void> {
  await on.goto("/sessions");
  await on.evaluate(
    ([key, value]) => window.localStorage.setItem(key as string, value as string),
    [
      `agention.draft.${id}`,
      JSON.stringify({ text, detail: "", basis: 1, leftBehind: false, kept: Date.now() }),
    ],
  );
}

test.beforeAll(async ({ browser, draftsServer }) => {
  server = draftsServer;
  ({ context, page, agent } = await signIn(browser, server));
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
});

test.afterAll(async () => {
  await context.close();
  expect(problems).toEqual([]);
});

test("a reply written in one browser is finished in another, which the first then shows ended", async ({
  browser,
}) => {
  const id = await write("Ship it", {
    asks: [{ question: "Ship it today?", suggestions: [{ label: "Ship" }, { label: "Hold" }] }],
  });
  await page.goto(`/t/${id}`);
  const ask = page.getByRole("region", { name: /^Ask 1/ });
  await ask.getByRole("radio", { name: "Hold" }).check();
  await ask.getByRole("textbox", { name: "Notes" }).fill("Until Monday.");
  await messageBox().fill("More on Monday.");
  const chooser = page.waitForEvent("filechooser");
  await composer().getByRole("button", { name: "Attach files" }).click();
  await (
    await chooser
  ).setFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Notes.\n"),
  });
  await expect(composer().getByText("Uploaded")).toBeVisible();
  await expect(saved()).toBeVisible({ timeout: 10_000 });

  const { other, tab } = await elsewhere(browser);
  try {
    await tab.goto(`/t/${id}`);
    await expect(messageBox(tab)).toHaveValue("More on Monday.");
    const there = tab.getByRole("region", { name: /^Ask 1/ });
    await expect(there.getByRole("radio", { name: "Hold" })).toBeChecked();
    await expect(composer(tab).getByText(/^Ask 1: /)).toBeVisible();
    await expect(there.getByRole("textbox", { name: "Notes" })).toHaveValue("Until Monday.");
    await expect(composer(tab).getByText("notes.txt")).toBeVisible();
    await composer(tab).getByRole("button", { name: "Send", exact: true }).click();
    await expect(tab.getByRole("heading", { level: 1 })).toHaveText("Threads");
  } finally {
    await other.close();
  }
  const read = await agent.send<ThreadGetResult>("GET", `/t/${id}`);
  const sent = read.body.messages.at(-1);
  expect(sent).toMatchObject({ author: { kind: "person" }, text: "More on Monday." });
  expect(sent?.answers).toHaveLength(1);
  expect(sent?.attachments?.map((each) => each.name)).toEqual(["notes.txt"]);
  // The first browser learns it was sent as it next reads the draft.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(messageBox()).toHaveValue("");
  await expect(composer().getByRole("button", { name: "Keep mine" })).toHaveCount(0);
});

test("of two pages of one draft, the older offers the newer and keeps its words until chosen", async () => {
  const id = await write("Two pages");
  await page.goto(`/t/${id}`);
  await messageBox().fill("First words");
  await expect(saved()).toBeVisible({ timeout: 10_000 });
  const second = await context.newPage();
  try {
    await second.goto(`/t/${id}`);
    await expect(messageBox(second)).toHaveValue("First words");
    await messageBox(second).fill("Newer words");
    await expect(saved(second)).toBeVisible({ timeout: 10_000 });
    await messageBox().fill("First words, and more");
    await expect(composer().getByRole("button", { name: "Keep mine" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(messageBox()).toHaveValue("First words, and more");
    await composer().getByRole("button", { name: "Load it" }).click();
    await expect(messageBox()).toHaveValue("Newer words");
  } finally {
    await second.close();
  }
});

// tabsOn opens pages of one thread in this browser, sharing its storage and
// its Web Locks, as tabs do, with every draft save failing as offline; the
// online it returns lets saves through again.
async function tabsOn(
  id: number,
  count: number,
): Promise<{ tabs: Page[]; online: () => Promise<void> }> {
  const route = `**/api/web/t/${id}/draft`;
  await context.route(route, (handled) =>
    handled.request().method() === "POST" ? handled.abort() : handled.continue(),
  );
  const tabs: Page[] = [];
  for (let at = 0; at < count; at += 1) {
    const tab = await context.newPage();
    tab.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
    await tab.goto(`/t/${id}`);
    await expect(messageBox(tab)).toBeVisible();
    tabs.push(tab);
  }
  return { tabs, online: () => context.unroute(route) };
}

// copiesOf lists the words of the copies this browser keeps of a thread's
// draft, one for each page.
const copiesOf = (on: Page, id: number) =>
  on.evaluate(
    (prefix) =>
      Object.keys(window.localStorage)
        .filter((key) => key.startsWith(prefix))
        .map(
          (key) =>
            (JSON.parse(window.localStorage.getItem(key) ?? "{}") as { draft: { text: string } })
              .draft.text,
        )
        .sort(),
    `agention.draft-pending.t.${id}@`,
  );

test("two tabs that typed offline, closing one by one without a word, both offer their words on reopening", async () => {
  const id = await write("Two tabs crash");
  const { tabs, online } = await tabsOn(id, 2);
  const [first, second] = tabs as [Page, Page];
  await messageBox(first).fill("The first tab's words");
  await expect(composer(first).getByText(/^Not saved yet/)).toBeVisible({ timeout: 10_000 });
  await messageBox(second).fill("The second tab's words");
  await expect(composer(second).getByText(/^Not saved yet/)).toBeVisible({ timeout: 10_000 });
  expect(await copiesOf(second, id)).toEqual(["The first tab's words", "The second tab's words"]);
  // The first tab goes without its page running anything on the way out, as
  // near a crash as the headless shell allows (crashing its renderer takes
  // the browser down with it).
  await first.close({ runBeforeUnload: false });
  await second.close({ runBeforeUnload: false });
  await online();
  const reopened = await context.newPage();
  reopened.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  try {
    await reopened.goto(`/t/${id}`);
    // One tab's words save as the page takes them up; the retry then offers
    // the other's against them, whichever went last.
    await expect(composer(reopened).getByRole("button", { name: "Keep mine" })).toBeVisible({
      timeout: 20_000,
    });
    const mine = await messageBox(reopened).inputValue();
    await composer(reopened).getByRole("button", { name: "Load it" }).click();
    await expect(messageBox(reopened)).not.toHaveValue(mine);
    const theirs = await messageBox(reopened).inputValue();
    expect([mine, theirs].sort()).toEqual(["The first tab's words", "The second tab's words"]);
    await expect.poll(() => copiesOf(reopened, id)).toEqual([]);
  } finally {
    await reopened.close();
  }
});

test("two tabs open on one draft meet once on the server, never trading their words", async () => {
  const id = await write("Two tabs open");
  const { tabs, online } = await tabsOn(id, 2);
  const saves: string[] = [];
  const counting = (request: { method(): string; url(): string }) => {
    if (request.method() === "POST" && request.url().endsWith(`/t/${id}/draft`)) {
      saves.push(request.url());
    }
  };
  context.on("request", counting);
  try {
    const words = ["The first tab's words", "The second tab's words"];
    for (const [at, tab] of tabs.entries()) {
      await messageBox(tab).fill(words[at] as string);
      await expect(composer(tab).getByText(/^Not saved yet/)).toBeVisible({ timeout: 10_000 });
    }
    await online();
    const reconnect = () =>
      Promise.all(tabs.map((tab) => tab.evaluate(() => window.dispatchEvent(new Event("online")))));
    await reconnect();
    const chooses = (tab: Page) => composer(tab).getByRole("button", { name: "Keep mine" });
    await expect
      .poll(async () => (await Promise.all(tabs.map((tab) => chooses(tab).count()))).sort(), {
        timeout: 15_000,
      })
      .toEqual([0, 1]);
    const choosing = (await chooses(tabs[0] as Page).count()) === 1 ? 0 : 1;
    await expect(saved(tabs[1 - choosing] as Page)).toBeVisible();
    const before = saves.length;
    // Retry after retry, each tab reading the draft again, changes nothing,
    // past the retry the app runs a few seconds after each.
    for (let round = 0; round < 3; round += 1) {
      await reconnect();
      await Promise.all(
        tabs.map((tab) => tab.evaluate(() => window.dispatchEvent(new Event("focus")))),
      );
      await tabs[0]?.waitForTimeout(2_000);
    }
    expect(saves).toHaveLength(before);
    for (const [at, tab] of tabs.entries()) {
      await expect(messageBox(tab)).toHaveValue(words[at] as string);
    }
    await expect(chooses(tabs[choosing] as Page)).toBeVisible();
    await expect(saved(tabs[1 - choosing] as Page)).toBeVisible();
    expect(await copiesOf(tabs[0] as Page, id)).toEqual([words[choosing]]);
    // Loading the other tab's words leaves no copy behind.
    await composer(tabs[choosing] as Page)
      .getByRole("button", { name: "Load it" })
      .click();
    await expect(messageBox(tabs[choosing] as Page)).toHaveValue(words[1 - choosing] as string);
    await expect.poll(() => copiesOf(tabs[0] as Page, id)).toEqual([]);
  } finally {
    context.off("request", counting);
    await Promise.all(tabs.map((tab) => tab.close()));
  }
});

test("a tab that met a newer draft with nothing of its own unsaved leaves nothing to offer back", async () => {
  const id = await write("Met a newer draft");
  const tabs = [await context.newPage(), await context.newPage()] as const;
  const [first, second] = tabs;
  for (const tab of tabs) {
    tab.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  }
  try {
    await first.goto(`/t/${id}`);
    await messageBox(first).fill("Hello");
    await expect(saved(first)).toBeVisible({ timeout: 10_000 });
    await second.goto(`/t/${id}`);
    await expect(messageBox(second)).toHaveValue("Hello");
    await messageBox(first).fill("Hello world");
    await expect(saved(first)).toBeVisible({ timeout: 10_000 });
    await second.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(composer(second).getByRole("button", { name: "Keep mine" })).toBeVisible();
    await second.close();
    await first.reload();
    await expect(messageBox(first)).toHaveValue("Hello world");
    // Past the retry the app runs a few seconds after it starts.
    await first.waitForTimeout(6_000);
    await expect(composer(first).getByRole("button", { name: "Keep mine" })).toHaveCount(0);
    await expect(messageBox(first)).toHaveValue("Hello world");
    expect(await copiesOf(first, id)).toEqual([]);
  } finally {
    await Promise.all(tabs.map((tab) => tab.close()));
  }
});

test("words written offline stay on the device and save once back online", async () => {
  const id = await write("Offline");
  await page.goto(`/t/${id}`);
  await expect(messageBox()).toBeVisible();
  await context.setOffline(true);
  await messageBox().fill("Written on a train");
  await expect(composer().getByText(/^Not saved yet/)).toBeVisible({ timeout: 10_000 });
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(saved()).toBeVisible({ timeout: 10_000 });
  await page.reload();
  await expect(messageBox()).toHaveValue("Written on a train");
});

test("the list's Draft filter finds a draft on an archived thread", async () => {
  const id = await write("Archived with a draft");
  await page.goto(`/t/${id}`);
  await messageBox().fill("Kept while archived");
  await expect(saved()).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Archive all", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Threads");
  await expect(page.getByRole("heading", { name: "Archived with a draft" })).toHaveCount(0);
  await page.goto("/?draft=only");
  const row = page.getByRole("link", { name: /Archived with a draft/ });
  await expect(row.getByTitle("Draft")).toBeVisible();
  await expect(row.getByTitle("Archived")).toBeVisible();
});

test("drafts kept before the server kept them move to it, the second browser offering the choice", async ({
  browser,
}) => {
  const id = await write("Kept before");
  await keepOld(page, id, "From this browser");
  await page.goto(`/t/${id}`);
  await expect(messageBox()).toHaveValue("From this browser");
  await expect(saved()).toBeVisible({ timeout: 10_000 });
  const { other, tab } = await elsewhere(browser);
  try {
    await keepOld(tab, id, "From the other browser");
    await tab.goto(`/t/${id}`);
    await expect(composer(tab).getByRole("button", { name: "Keep mine" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(messageBox(tab)).toHaveValue("From the other browser");
  } finally {
    await other.close();
  }
});

test("a new thread's draft follows the operator to another browser", async ({ browser }) => {
  await page.goto("/sessions");
  await page.getByRole("button", { name: "Options for builder/main" }).click();
  await page.getByRole("button", { name: "New thread", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "New thread" });
  await sheet.getByLabel("Title").fill("A plan");
  await expect(sheet.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTitle("New thread draft")).toBeVisible();
  const { other, tab } = await elsewhere(browser);
  try {
    await tab.goto("/sessions");
    await expect(tab.getByTitle("New thread draft")).toBeVisible();
    await tab.getByRole("button", { name: "Options for builder/main" }).click();
    await tab.getByRole("button", { name: "New thread", exact: true }).click();
    await expect(tab.getByRole("dialog", { name: "New thread" }).getByLabel("Title")).toHaveValue(
      "A plan",
    );
  } finally {
    await other.close();
  }
});

test("closing the new-thread sheet on a draft leaves a notice whose Discard draft drops it", async () => {
  await page.goto("/sessions");
  await expect(page.getByTitle("New thread draft")).toBeVisible();
  await page.getByRole("button", { name: "Options for builder/main" }).click();
  await page.getByRole("button", { name: "New thread", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "New thread" });
  await expect(sheet.getByLabel("Title")).toHaveValue("A plan");
  await sheet.getByRole("button", { name: "Close" }).click();
  const notice = page.locator(".kept-draft");
  await expect(notice).toBeVisible();
  await expect(page.getByRole("button", { name: "Options for builder/main" })).toBeFocused();
  await notice.getByRole("button", { name: "Discard draft" }).click();
  await expect(page.getByTitle("New thread draft")).toHaveCount(0);
  // It says so a moment, with no button, focus back where it came from, and
  // goes.
  await expect(notice.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Options for builder/main" })).toBeFocused();
  await expect(notice).toHaveCount(0, { timeout: 5_000 });
});

test("a copy the server never confirmed is gone once the browser signs out", async () => {
  const id = await write("Signing out");
  await page.route("**/api/web/t/*/draft", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await page.goto(`/t/${id}`);
  await messageBox().fill("Never saved");
  await expect(composer().getByText(/^Not saved yet/)).toBeVisible({ timeout: 10_000 });
  const copies = () =>
    page.evaluate(() =>
      Object.keys(window.localStorage).filter((key) => key.startsWith("agention.draft-pending.")),
    );
  expect(await copies()).toHaveLength(1);
  await page.goto("/settings/sign-out");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(await copies()).toEqual([]);
});
