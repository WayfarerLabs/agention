// Settled threads in Chromium against the real server, on a server of these
// tests' own: an agent settles a thread, whose row says so in words down to
// the narrowest phone, and whose head says who settled it and when; its row's
// and its head's Settled flag stand out at a phone's width and a desktop's,
// in both themes, and its session's and its agent's counts of Settled threads
// open them; and the operator filters the list to the Settled threads beside
// a thread, selects them all, and reads and archives them together, leaving
// the rest.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import type { ThreadGetResult } from "@wayfarerlabs/agention-api";
import type { Agent } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import { expect, resize, test, withinTheScreen } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
const problems: string[] = [];

// startThread starts a thread as the agent, answering its number.
async function startThread(request: string, title: string): Promise<number> {
  const answer = await agent.send<{ thread_id: number }>("POST", threads, {
    request_id: request,
    title,
    text: "The integration test report.",
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.thread_id;
}

// settle settles a thread as the agent, having read it to its latest
// message.
async function settle(number: number, text: string): Promise<void> {
  const read = await agent.send<ThreadGetResult>("GET", `/t/${number}`);
  const answer = await agent.send("POST", `/t/${number}/messages`, {
    request_id: `settle-${number}-${read.body.thread.last_seq}`,
    seen_through: read.body.thread.last_seq,
    text,
    settles: true,
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
}

// contrastOf measures a flag's contrast in the theme shown: its text's
// against its fill, and its fill against what it sits on, the nearest
// ancestor with a background.
function contrastOf(flag: Locator): Promise<{ text: number; fill: number }> {
  return flag.evaluate((element) => {
    const channels = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
    const luminance = (color: string) => {
      const [r = 0, g = 0, b = 0] = channels(color).map((value) => {
        const unit = value / 255;
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (one: string, other: string) => {
      const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
      return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
    };
    const style = getComputedStyle(element);
    let under = element.parentElement;
    while (under !== null && (channels(getComputedStyle(under).backgroundColor)[3] ?? 1) === 0) {
      under = under.parentElement;
    }
    const behind = getComputedStyle(under ?? document.body).backgroundColor;
    return {
      text: ratio(style.color, style.backgroundColor),
      fill: ratio(style.backgroundColor, behind),
    };
  });
}

// standsOut checks a Settled flag in both themes: led by its icon, its text
// at AA contrast with its fill, and its fill at 3:1 with what it sits on.
async function standsOut(flag: Locator): Promise<void> {
  await expect(flag.locator("svg")).toHaveCount(1);
  try {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      const { text, fill } = await contrastOf(flag);
      expect(text, colorScheme).toBeGreaterThanOrEqual(4.5);
      expect(fill, colorScheme).toBeGreaterThanOrEqual(3);
    }
  } finally {
    await page.emulateMedia({ colorScheme: null });
  }
}

test.beforeAll(async ({ browser, settledServer }) => {
  ({ context, page, agent } = await signIn(browser, settledServer));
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

const heading = () => page.getByRole("heading", { level: 1 });
const rowOf = (title: string) =>
  page.locator("ul.threads > li").filter({ has: page.getByRole("heading", { name: title }) });
const settledLine = () => page.locator(".thread-header .thread-status.settled");

test("on a phone, down to the narrowest, a Settled thread's row and head say who settled it", async () => {
  const number = await startThread("phone-1", "Report on pull request 135, which merged today");
  await settle(number, "Pull request 135 merged, so this report is done.");
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  try {
    for (const width of [390, 320]) {
      await resize(page, { width, height: 844 });
      await page.goto("/");
      const status = rowOf("Report on pull request 135").locator(".row-status");
      await expect(status).toBeVisible();
      await expect(status).toContainText("main");
      await withinTheScreen(status);
    }

    await rowOf("Report on pull request 135").getByRole("link").click();
    await expect(heading()).toHaveText(/Report on pull request 135/);
    await expect(settledLine()).toBeVisible();
    await expect(settledLine()).toContainText("main");
    await expect(settledLine().locator("time")).toHaveCount(1);
    await withinTheScreen(settledLine());
    await expect(page.locator(".event.settles")).toHaveCount(1);
  } finally {
    await resize(page, wide);
  }
});

test("a Settled thread's row and head flag it on a phone and a desktop, and its session's and agent's counts open their Settled threads", async () => {
  const wide = page.viewportSize() ?? { width: 1280, height: 800 };
  try {
    for (const width of [360, 1280]) {
      await resize(page, { width, height: 800 });
      await page.goto("/");
      // The row's mark holds Settled's flag, whole on the status line, which
      // stays one line.
      const row = rowOf("Report on pull request 135");
      const mark = row.locator(".settled-mark");
      await expect(mark).toBeVisible();
      const flag = mark.locator(".flag.settled");
      await withinTheScreen(flag);
      const [line, flagBox] = [
        await row.locator(".row-status").boundingBox(),
        await flag.boundingBox(),
      ];
      expect(line?.height ?? Infinity).toBeLessThan((flagBox?.height ?? 0) * 1.8);
      await standsOut(flag);

      // The thread's head shows the same mark, beside the thread or on its
      // own page.
      await row.getByRole("link").click();
      const headFlag = settledLine().locator(".settled-mark .flag.settled");
      await expect(headFlag).toBeVisible();
      await withinTheScreen(headFlag);
      await standsOut(headFlag);

      // The session's count of Settled threads, on its own page or in its
      // pane beside the rows, opens the list on them.
      await page.goto("/sessions/builder/main");
      const detail = page.locator(".session-open");
      const count = detail.getByRole("link", { name: /^1 Settled thread of builder\/main$/ });
      await expect(count).toBeVisible();
      await withinTheScreen(count);
      await standsOut(count.locator(".flag.settled"));
      await count.click();
      await expect(page).toHaveURL(/[?&]settled=only(&|$)/);
      await expect(page).toHaveURL(/[?&]session=builder(%2F|\/)main(&|$)/);
      await expect(page.locator("ul.threads > li")).toHaveCount(1);
      await expect(rowOf("Report on pull request 135")).toHaveCount(1);

      // The agent's header rolls them up too, whole on its bar, opening the
      // list on the agent's Settled threads.
      await page.goto("/sessions");
      const header = page.getByRole("link", { name: /^1 Settled thread of builder$/ });
      await expect(header).toBeVisible();
      await withinTheScreen(header);
      await standsOut(header.locator(".flag.settled"));
      await header.click();
      await expect(page).toHaveURL(/[?&]settled=only(&|$)/);
      await expect(page).toHaveURL(/[?&]agent=builder(&|$)/);
      await expect(rowOf("Report on pull request 135")).toHaveCount(1);
    }
  } finally {
    await resize(page, wide);
  }
});

test("beside a thread, the operator filters to Settled threads, selects them all, and reads and archives them together", async () => {
  const kept = await startThread("wide-1", "Still needs a look");
  for (const [request, title] of [
    ["wide-2", "Merged report"],
    ["wide-3", "Answered elsewhere"],
  ] as const) {
    await settle(await startThread(request, title), `${title}, so done.`);
  }
  const list = page.getByRole("region", { name: "Thread list" });
  const pane = page.getByRole("region", { name: "Thread", exact: true });
  await page.goto("/");
  await rowOf("Still needs a look").getByRole("link").click();
  await expect(pane.getByRole("heading", { level: 1 })).toHaveText(/Still needs a look/);
  // The list beside the thread marks the Settled rows in words within its
  // pane.
  for (const title of ["Merged report", "Answered elsewhere"]) {
    await expect(
      list.locator("ul.threads > li", { hasText: title }).locator(".row-status"),
    ).toBeVisible();
  }

  await list.getByRole("button", { name: /^Filters/ }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await sheet
    .getByRole("group", { name: "Settled" })
    .getByRole("radio", { name: /^Only, 3 threads$/ })
    .check();
  await sheet.getByRole("button", { name: "Show 3 threads" }).click();
  await expect(sheet).toBeHidden();
  await expect(list.locator("button.chip")).toHaveCount(1);
  const rows = list.locator("ul.threads > li");
  // The thread the phone test settled is among them.
  await expect(rows).toHaveCount(3);

  await list.getByRole("checkbox", { name: /^\d+ threads?, select all$/ }).check();
  const selected = page.getByRole("group", { name: / selected$/ });
  // Acting on the whole list asks first.
  await selected.getByRole("button", { name: "Mark read and archive", exact: true }).click();
  await list
    .locator(".bar-confirm")
    .getByRole("button", { name: "Mark read and archive", exact: true })
    .click();
  await expect(rows).toHaveCount(0);

  // Without the filter the list holds the thread the agent never settled,
  // and not those archived.
  await list.locator("button.chip").click();
  await expect(rowOf("Still needs a look")).toHaveCount(1);
  await expect(rowOf("Merged report")).toHaveCount(0);
  await expect(rowOf("Answered elsewhere")).toHaveCount(0);
  const read = await agent.send<ThreadGetResult>("GET", `/t/${kept}`);
  expect(read.body.thread).not.toHaveProperty("settled_by");
});
