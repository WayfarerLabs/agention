// A thread holding still while the operator writes, and reading meaning seen,
// in Chromium against the real server, on a server of these tests' own:
// messages that arrive while the operator writes wait behind an offer and
// show when asked, an address naming one focusing the offer and then it; an
// ask revised meanwhile keeps the operator's notes waiting to be placed; and
// the read mark moves only through messages the operator had on screen while
// acting on the page, or acted on: opening a thread and waiting reads
// nothing, nor does a jump the page makes, a scroll that never brings a new
// message's end on screen leaves it unread, and scrolling to it and pausing
// reads it. Mark read, and each way of archiving, read the thread from its
// page.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import type { ThreadGetResult, WriteResult } from "@wayfarerlabs/agention-api";
import type { Agent } from "./agent.ts";
import { signIn, threads } from "./files.ts";
import { type Agention, expect, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
let server: Agention;
const problems: string[] = [];

// Longer than a message takes to count as seen, about a second.
const pause = 1_500;

const composer = () => page.getByRole("region", { name: "Reply" });
const messageBox = () => composer().getByLabel(/^(Message|Additional information)$/);
const article = (seq: number) =>
  page.getByRole("article", { name: new RegExp(`^Message ${seq} by`) });

// send sends as the agent, waiting out its key's rate limit, which these
// checks' polling of the operator's read mark can reach.
async function send<T>(method: "GET" | "POST", path: string, body?: unknown) {
  for (;;) {
    const answer = await agent.send<T>(method, path, body);
    if (answer.status !== 429) {
      return answer;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

// start starts a thread as the agent and returns its number.
async function start(title: string, fields: Record<string, unknown> = {}): Promise<number> {
  const created = await send<WriteResult>("POST", threads, {
    request_id: `start-${title.replaceAll(" ", "-")}`,
    title,
    text: title,
    ...fields,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  return created.body.thread_id;
}

const read = async (id: number) => (await send<ThreadGetResult>("GET", `/t/${id}`)).body;

// write writes a message as the agent, as one that has seen the thread's
// latest.
async function write(id: number, fields: Record<string, unknown>): Promise<number> {
  const { thread } = await read(id);
  const written = await send<WriteResult>("POST", `/t/${id}/messages`, {
    request_id: `write-${id}-${thread.last_seq}`,
    seen_through: thread.last_seq,
    ...fields,
  });
  expect(written.status, JSON.stringify(written.body)).toBe(200);
  return written.body.seq;
}

// Taller than the screen, so its end is not on screen while its start is.
const long = (first: string) => `${first}\n\n${"A line.\n\n".repeat(100)}`;

// The operator's read mark, as the agent sees it.
const audience = async (id: number) =>
  (await read(id)).participants.find((each) => each.role === "audience")?.read_through;

// refresh has the page look again now, as it does when the window takes
// focus, rather than at its next interval.
const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));

// wheelTo turns the mouse wheel until the end of what is given is on screen,
// above the thread's bar.
async function wheelTo(target: Locator): Promise<void> {
  const height = page.viewportSize()?.height ?? 800;
  for (let turn = 0; turn < 60; turn += 1) {
    const box = await target.boundingBox();
    if (box !== null && box.y + box.height <= height - 120 && box.y + box.height > 0) {
      return;
    }
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(50);
  }
  throw new Error("the wheel never brought it on screen");
}

test.beforeAll(async ({ browser, holdingServer }) => {
  server = holdingServer;
  ({ context, page, agent } = await signIn(browser, server));
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
});

test.afterAll(async () => {
  await context.close();
  expect(problems).toEqual([]);
});

test("opening a thread and waiting reads nothing", async () => {
  const id = await start("Opened and left");
  await page.goto(`/t/${id}`);
  await expect(article(1)).toBeVisible();
  await page.waitForTimeout(pause);
  expect(await audience(id)).toBe(0);
});

test("a jump the page makes, then waiting, reads nothing", async () => {
  const id = await start("Opened at a message");
  for (let seq = 2; seq <= 12; seq += 1) {
    await write(id, { text: `Note ${seq}.\n\n${"A line of the note.\n\n".repeat(6)}` });
  }
  await page.goto(`/t/${id}.10`);
  await expect(article(10)).toBeFocused();
  await page.waitForTimeout(pause);
  expect(await audience(id)).toBe(0);
});

test("a scroll that never brings a new message on screen leaves it unread, and scrolling to it and pausing reads it", async () => {
  const id = await start("Read as seen");
  await write(id, { text: "Second." });
  await write(id, { text: "Third." });
  await write(id, { text: "Fourth." });
  await page.goto(`/t/${id}`);
  await expect(article(4)).toBeVisible();
  // All four are on screen; a little scroll while they are there, and a
  // pause, reads them.
  await page.mouse.move(640, 300);
  await page.waitForTimeout(pause);
  await page.mouse.wheel(0, 40);
  await expect.poll(() => audience(id)).toBe(4);
  // A long message lands, its end below the screen; a scroll that never
  // brings its end on screen leaves it unread.
  const last = await write(id, { text: long("The newest, its end off screen.") });
  await refresh();
  await expect(article(last)).toBeAttached();
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(pause);
  await page.mouse.wheel(0, 10);
  await page.waitForTimeout(pause);
  expect(await audience(id)).toBe(4);
  // Scrolled to its end, and a pause, reads it.
  await wheelTo(article(last));
  await page.waitForTimeout(pause);
  await expect.poll(() => audience(id)).toBe(last);
});

test("Jump to unread and n, to a message the page has loaded, read it once it has been on screen a second", async () => {
  const id = await start("Jumped to");
  for (let seq = 2; seq <= 6; seq += 1) {
    await write(id, { text: `Note ${seq}.\n\n${"A line of the note.\n\n".repeat(6)}` });
  }
  await page.goto(`/t/${id}`);
  await page.getByRole("button", { name: "Mark read", exact: true }).click();
  await expect.poll(() => audience(id)).toBe(6);
  // More land, and the page opens again with them loaded below the screen:
  // a short one, a long one, and a short one.
  const first = await write(id, { text: "Jumped to by the button." });
  const tall = await write(id, { text: long("Long, its end below the first.") });
  const last = await write(id, { text: "Jumped to by the key." });
  await page.goto(`/t/${id}`);
  await expect(article(last)).toBeAttached();
  await expect(article(first)).not.toBeInViewport();
  await page.getByRole("button", { name: /^Jump to unread/ }).click();
  await expect(article(first)).toBeFocused();
  await page.waitForTimeout(pause);
  await expect.poll(() => audience(id)).toBe(first);
  await page.keyboard.press("n");
  await expect(article(tall)).toBeFocused();
  await page.keyboard.press("n");
  await expect(article(last)).toBeFocused();
  await page.waitForTimeout(pause);
  await expect.poll(() => audience(id)).toBe(last);
});

test("Mark read reads the thread from its page", async () => {
  // The latest message's end is below the screen, so only Mark read reads
  // it.
  const id = await start("Marked read");
  await write(id, { text: long("And more.") });
  await page.goto(`/t/${id}`);
  await expect(article(2)).toBeAttached();
  const markRead = page.getByRole("button", { name: "Mark read", exact: true });
  await page.waitForTimeout(pause);
  expect(await audience(id)).toBe(0);
  await markRead.click();
  await expect.poll(() => audience(id)).toBe(2);
  await expect(markRead).toHaveCount(0);
});

test("an address naming a message that waits focuses the offer, and the message once shown", async () => {
  const id = await start("Held at an address");
  await page.goto(`/t/${id}`);
  await messageBox().fill("Before the news.");
  const news = await write(id, { text: "The news." });
  await page.goto(`/t/${id}.${news}`);
  const offer = page.getByRole("button", { name: "Show 1 new message" });
  await expect(offer).toBeFocused();
  await expect(article(news)).toHaveCount(0);
  await offer.click();
  await expect(article(news)).toBeFocused();
  await messageBox().fill("");
});

test("messages that arrive while the operator writes wait until shown, and the reply then sends", async () => {
  const id = await start("Held while writing");
  await page.goto(`/t/${id}`);
  await messageBox().fill("Thinking it over.");
  await write(id, { text: "One more thing." });
  await refresh();
  const offer = page.getByRole("button", { name: "Show 1 new message" });
  await expect(offer).toBeVisible();
  await expect(page.getByText("One more thing.")).toHaveCount(0);
  await offer.click();
  await expect(page.getByText("One more thing.")).toBeVisible();
  await composer().getByRole("combobox", { name: "After sending" }).selectOption("stay");
  await composer().getByRole("button", { name: "Send", exact: true }).click();
  await expect(composer().getByRole("status")).toBeVisible();
  const { messages } = await read(id);
  expect(messages.at(-1)).toMatchObject({ author: { kind: "person" }, text: "Thinking it over." });
});

test("an ask revised while the operator answers keeps their notes, which they move to the new ask", async () => {
  const id = await start("Revised meanwhile", {
    asks: [{ question: "Ship it today?", suggestions: [{ label: "Ship" }, { label: "Hold" }] }],
  });
  await page.goto(`/t/${id}`);
  const first = page.getByRole("region", { name: /^Ask 1/ });
  await first.getByRole("radio", { name: "Hold" }).check();
  await first.getByRole("textbox", { name: "Notes" }).fill("Until the fix lands.");
  await write(id, {
    replaces: 1,
    text: "Revised: the fix landed.",
    asks: [{ question: "Ship it now?", suggestions: [{ label: "Ship" }, { label: "Hold" }] }],
  });
  await refresh();
  await page.getByRole("button", { name: "Show 1 new message" }).click();
  // Showing says first what it clears, then keeps the notes waiting.
  await page
    .getByRole("region", { name: "New messages" })
    .getByRole("button", { name: "Show them" })
    .click();
  const waiting = page.getByRole("region", { name: "Words waiting for you to place them" });
  await expect(waiting.getByText("Until the fix lands.")).toBeVisible();
  await expect(composer().getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await waiting.getByRole("button", { name: "Move to ask" }).click();
  await expect(waiting).toHaveCount(0);
  const revised = page.getByRole("region", { name: /^Ask 2/ });
  await revised.getByRole("radio", { name: "Hold" }).check();
  await composer().getByRole("button", { name: "Send", exact: true }).click();
  await expect(composer().getByRole("status")).toBeVisible();
  const { messages } = await read(id);
  expect(messages.at(-1)).toMatchObject({
    answers: [{ ask: 2, picks: [1], text: "Until the fix lands." }],
  });
});

test("each way of archiving from the thread page reads the thread through what it archives", async () => {
  // Archive through here, from a long first message whose end is never on
  // screen, so only archiving reads it.
  const through = await start("Archived through a message", { text: long("First.") });
  await write(through, { text: long("Second.") });
  await page.goto(`/t/${through}`);
  await expect(article(2)).toBeAttached();
  expect(await audience(through)).toBe(0);
  await page.getByRole("button", { name: "Options for message 1" }).click();
  await page.getByRole("button", { name: "Archive through here" }).click();
  await expect(page.getByRole("button", { name: /archived message/ })).toBeFocused();
  await expect.poll(() => audience(through)).toBe(1);
  await page.waitForTimeout(pause);
  expect(await audience(through)).toBe(1);

  // Archive all, with the latest message's end never on screen.
  const all = await start("Archived all");
  await write(all, { text: long("The latest.") });
  await page.goto(`/t/${all}`);
  await expect(article(2)).toBeAttached();
  expect(await audience(all)).toBe(0);
  await page.getByRole("button", { name: "Archive all", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(/Archived all$/);
  await expect.poll(() => audience(all)).toBe(2);

  // After sending's archive, staying on the thread. The write reads only
  // through the message it writes, so the agent writes again once the reply
  // has landed, before the page loads it: Archive all, which After sending
  // runs, shows that message and archives through it, which only its read
  // reads.
  const sent = await start("Archived after sending");
  await page.goto(`/t/${sent}`);
  await expect(article(1)).toBeVisible();
  const after = composer().getByRole("combobox", { name: "After sending" });
  const archives = composer().getByRole("checkbox", { name: "Archive after sending" });
  await after.selectOption("stay");
  await archives.check();
  // Every load once the reply has gone, held until it has landed, finds the
  // agent's message after it.
  const loads = (url: URL) => url.pathname === `/api/web/t/${sent}`;
  const sends = (url: URL) => url.pathname === `/api/web/t/${sent}/messages`;
  let landed: Promise<unknown> | undefined;
  await page.route(sends, async (route) => {
    landed = page.waitForResponse((response) => sends(new URL(response.url())));
    await route.continue();
  });
  let answered: Promise<number> | undefined;
  await page.route(loads, async (route) => {
    if (landed !== undefined) {
      await landed;
      answered ??= write(sent, { text: "Written as the reply landed." });
      await answered;
    }
    // The page may have given up the load meanwhile, as a newer one replaces
    // it.
    await route.continue().catch(() => undefined);
  });
  await messageBox().fill("Done here.");
  await composer().getByRole("button", { name: "Send", exact: true }).click();
  await expect(composer().getByRole("status")).not.toBeEmpty();
  await expect(page.getByRole("button", { name: /archived message/ })).toBeVisible();
  await page.unroute(loads);
  await page.unroute(sends);
  expect(await answered).toBe(3);
  await expect.poll(() => audience(sent)).toBe(3);
  await archives.uncheck();
});
