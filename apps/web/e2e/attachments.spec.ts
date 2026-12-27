// cspell:ignore filechooser
// Attachments in Chromium against the real server, on a server of these
// tests' own: an agent's files shown in place, an image, a video and audio
// played, text read and Markdown previewed, a PDF opened in its tab and a missing file marked;
// every file downloading under its name; the thread exported as Markdown,
// its files as an archive the Markdown links into, and printed; the
// operator attaching a file and pasting an image, which the agent reads, and
// the thread's files folded in its head; a file left unsent kept with the draft as the page is left; a
// file dropped on the thread, or beneath a short one, attached, a folder
// refused, and one dropped beside the thread not opened;
// Attach's menu on a phone, each item its own picker; and bytes of HTML and
// script declared as each type shown, opened on their own, running nothing.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { BrowserContext, Locator, Page, Request } from "@playwright/test";
import type { ThreadGetResult, WriteResult } from "@wayfarerlabs/agention-api";
import type { Agent } from "./agent.ts";
import { pdf, png, removeContents, signIn, threads, upload, webm } from "./files.ts";
import { type Agention, expect, reportPolicyRefusals, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
let server: Agention;
const problems: string[] = [];

const log = "step 1: built\nstep 2: tested\nstep 3: shipped ✓\n";
const notes =
  "# Release notes\n\n| Step | Done |\n| --- | --- |\n| Build | yes |\n\nSee [the log](attachment:build.log).\n";

// The agent's files on thread 1's first message, by name.
const files = [
  "shot.png",
  "clip.webm",
  "tone.webm",
  "build.log",
  "notes.md",
  "spec.pdf",
  "lost.png",
];

const message = (seq: number) =>
  page.getByRole("article", { name: new RegExp(`^Message ${seq} `) });
const filesOf = (seq: number) => page.getByRole("list", { name: `Files of message ${seq}` });
const entry = (seq: number, name: string) =>
  filesOf(seq)
    .getByRole("listitem")
    .filter({ has: page.getByText(name, { exact: true }) });

test.beforeAll(async ({ browser, filesServer }) => {
  server = filesServer;
  ({ context, page, agent } = await signIn(browser, server));
  page.on("console", (each) => {
    if (each.type() === "error") {
      problems.push(each.text());
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));

  const video = await webm(page);
  const sound = await webm(page, "audio");
  const refs = {
    "shot.png": await upload(agent, "shot.png", png(320, 180), "image/png"),
    "clip.webm": await upload(agent, "clip.webm", video, "video/webm"),
    "tone.webm": await upload(agent, "tone.webm", sound, "audio/webm"),
    "build.log": await upload(agent, "build.log", Buffer.from(log), "text/plain"),
    // Declared as the bridge declares it, by its extension.
    "notes.md": await upload(agent, "notes.md", Buffer.from(notes), "text/plain"),
    "spec.pdf": await upload(agent, "spec.pdf", pdf(), "application/pdf"),
    "lost.png": await upload(agent, "lost.png", png(16, 16), "image/png"),
  };
  const created = await agent.send<WriteResult>("POST", threads, {
    request_id: "files-1",
    title: "Files to look at",
    text: "The run, and [its log](attachment:build.log).",
    attachments: files.map((name) => ({ upload: refs[name as keyof typeof refs] })),
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  removeContents(server, refs["lost.png"]);
});

test.afterAll(async () => {
  await context.close();
});

test("a message shows its image, video, audio, text and Markdown in place, opens its PDF in a tab, and marks a missing file", async () => {
  await page.goto("/t/1");
  await expect(filesOf(1).getByRole("listitem")).toHaveCount(files.length);

  // The image is drawn from its own URL.
  const image = entry(1, "shot.png").getByRole("img", { name: "shot.png" });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBe(320);

  // The video loads nothing until played, then plays in the page.
  const video = entry(1, "clip.webm").locator("video");
  expect(await video.evaluate((element: HTMLVideoElement) => element.readyState)).toBe(0);
  await video.evaluate((element: HTMLVideoElement) => {
    element.muted = true;
    return element.play();
  });
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(0);

  // So does the audio, in its player.
  const audio = entry(1, "tone.webm").locator("audio");
  expect(await audio.evaluate((element: HTMLAudioElement) => element.readyState)).toBe(0);
  await audio.evaluate((element: HTMLAudioElement) => {
    element.muted = true;
    return element.play();
  });
  await expect
    .poll(() => audio.evaluate((element: HTMLAudioElement) => element.currentTime))
    .toBeGreaterThan(0);

  // The text's link shows it in place, and moves focus to it.
  await message(1).getByRole("link", { name: "its log" }).click();
  await expect(entry(1, "build.log").locator("pre")).toHaveText(log);
  await expect(entry(1, "build.log")).toBeFocused();

  // The Markdown previews rendered, and its own link reaches the message's
  // files.
  await entry(1, "notes.md").getByRole("button", { name: "Preview" }).click();
  const preview = entry(1, "notes.md").locator(".file-preview");
  await expect(preview.getByRole("heading", { name: "Release notes" })).toBeVisible();
  await expect(preview.getByRole("cell", { name: "Build" })).toBeVisible();
  await expect(preview.getByRole("link", { name: "the log" })).toHaveAttribute(
    "href",
    /\/api\/web\/t\/1\/messages\/1\/files\/build\.log\?/,
  );

  // The PDF opens in a tab of its own, which navigates to its own URL.
  const opened = context.waitForEvent("page");
  const navigated = context.waitForEvent(
    "request",
    (request) => request.isNavigationRequest() && request.url().includes("/files/spec.pdf"),
  );
  await entry(1, "spec.pdf").getByRole("link", { name: "Open spec.pdf" }).click();
  const tab = await opened;
  const request = await navigated;
  expect(request.frame().page()).toBe(tab);
  expect(new URL(request.url()).pathname).toBe(`/api/web/t/1/messages/1/files/spec.pdf`);
  await tab.close();

  // The missing file is marked, with nothing to open or download.
  const lost = entry(1, "lost.png");
  await expect(lost.locator(".file-missing")).toBeVisible();
  await expect(lost.getByRole("link")).toHaveCount(0);
  await expect(lost.getByRole("img")).toHaveCount(0);
});

test("every file present downloads under its name", async () => {
  for (const name of files.filter((each) => each !== "lost.png")) {
    const downloaded = page.waitForEvent("download");
    await entry(1, name)
      .getByRole("link", { name: `Download ${name}` })
      .click();
    expect((await downloaded).suggestedFilename()).toBe(name);
  }
});

test("the thread exports as Markdown linking its files where the attachments' archive puts them, and prints its messages alone", async () => {
  await page.goto("/t/1");
  const choose = async (name: string) => {
    await page.getByRole("button", { name: "Thread options" }).click();
    await page.getByRole("button", { name }).click();
  };

  const markdown = page.waitForEvent("download");
  await choose("Export as Markdown");
  const exported = await markdown;
  expect(exported.suggestedFilename()).toBe("thread-1.md");
  const text = readFileSync(await exported.path(), "utf8");
  expect(text).toContain("(attachments-1/1/build.log)");
  expect(text).not.toContain("attachments-1/1/lost.png");

  const archive = page.waitForEvent("download");
  await choose("Download attachments");
  const zipped = await archive;
  expect(zipped.suggestedFilename()).toBe("attachments-1.zip");
  const bytes = readFileSync(await zipped.path());
  // Every file present is in it, under its message's folder at its root,
  // and the missing one is not.
  for (const name of files) {
    expect(bytes.includes(`1/${name}`)).toBe(name !== "lost.png");
  }
  expect(bytes.includes("attachments-1/")).toBe(false);
  expect(bytes.includes(Buffer.from(log))).toBe(true);

  // Printing waits for the dialog, here a stand-in that keeps the printed
  // copy, which paper shows in place of the page's messages and composer.
  await page.evaluate(() => {
    window.print = () => document.documentElement.setAttribute("data-printed", "");
  });
  await choose("Print or save as PDF");
  await expect(page.locator("html[data-printed]")).toHaveCount(1);
  const printed = page.getByRole("region", { name: "Printed thread", includeHidden: true });
  await expect(printed).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(printed).toBeVisible();
  await expect(printed.getByText("The run, and")).toBeVisible();
  await expect(page.getByRole("region", { name: "Reply" })).toBeHidden();
  await expect(page.getByRole("region", { name: "Messages" })).toBeHidden();
  await expect(page.getByRole("region", { name: "Thread actions" })).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  // The copy stays, off the screen, until the next print.
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(printed).toBeHidden();
  await expect(printed).toHaveCount(1);
});

test("the operator attaches a file and pastes an image, which arrive with the message and in the thread's files", async () => {
  await page.goto("/t/1");
  const composer = page.getByRole("region", { name: "Reply" });
  // The picker shows only as Attach.
  await expect(composer.locator('input[type="file"]')).toBeHidden();
  const chooser = page.waitForEvent("filechooser");
  await composer.getByRole("button", { name: "Attach files" }).click();
  await (
    await chooser
  ).setFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Notes from the operator.\n"),
  });
  // A screenshot pasted attaches; a paste carrying text beside its picture
  // stays text.
  const box = composer.getByRole("textbox", { name: "Message" });
  const pasted = png(200, 120).toString("base64");
  for (const withText of [false, true]) {
    await box.evaluate(
      (element, { image, withText }) => {
        const bytes = Uint8Array.from(atob(image), (each) => each.charCodeAt(0));
        const data = new DataTransfer();
        if (withText) {
          data.setData("text/plain", "A1\tB1");
        }
        data.items.add(new File([bytes], "image.png", { type: "image/png" }));
        element.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
      },
      { image: pasted, withText },
    );
  }
  const attached = composer.getByRole("list", { name: "Files to send" }).getByRole("listitem");
  await expect(attached).toHaveCount(2);
  await expect(attached.getByText("Uploaded")).toHaveCount(2);
  await box.fill("Here is what I have.");
  // The page stays open after sending, to show what was sent.
  await composer.getByRole("checkbox", { name: "Move on" }).uncheck();
  await composer.getByRole("button", { name: "Send" }).click();

  await expect(filesOf(2).getByRole("listitem")).toHaveCount(2);
  const image = filesOf(2).getByRole("img");
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBe(200);
  // The agent reads both.
  const read = await agent.send<ThreadGetResult>("GET", "/t/1");
  const names = read.body.messages
    .find((each) => each.seq === 2)
    ?.attachments?.map((each) => each.name);
  expect(names?.[0]).toBe("notes.txt");
  expect(names?.[1]).toMatch(/^pasted-\d{8}-\d{6}\.png$/);
  expect(read.body.files.count).toBe(files.length + 2);

  // The thread's head folds its files, which list once unfolded, each
  // linking to its message.
  await page.reload();
  const held = files.length + 2;
  const fold = page.getByRole("button", { name: new RegExp(`^Files \\(${held}, `) });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  const listed = page.getByRole("region", { name: "Files" }).getByRole("listitem");
  await expect(listed).toHaveCount(held);
  await listed.filter({ hasText: "shot.png" }).getByRole("link", { name: "#1" }).click();
  await expect(message(1)).toBeFocused();
});

test("a file left unsent stays with the draft as the page is left, until removed", async () => {
  await page.goto("/t/1");
  const composer = page.getByRole("region", { name: "Reply" });
  const chooser = page.waitForEvent("filechooser");
  await composer.getByRole("button", { name: "Attach files" }).click();
  await (
    await chooser
  ).setFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Unsent.\n") });
  await expect(composer.getByText("Uploaded")).toBeVisible();
  await expect(composer.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
  const removals: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/uploads\/[^/]+\/remove$/.test(request.url())) {
      removals.push(request.url());
    }
  });
  await page.getByRole("link", { name: "Sessions" }).click();
  await expect(page).toHaveURL(/\/sessions\?group=session_group$/);
  await page.goBack();
  await expect(composer.getByText("draft.txt")).toBeVisible();
  expect(removals).toEqual([]);
  // Removed, it leaves the server and nothing pending for the tests after.
  const removed = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && /\/uploads\/[^/]+\/remove$/.test(response.url()),
  );
  await composer.getByRole("button", { name: "Remove draft.txt" }).click();
  expect((await removed).status()).toBe(200);
  await expect(composer.getByText("draft.txt")).toHaveCount(0);
  await draftEnded();
});

// draftEnded waits for a thread's draft, emptied, to end once its save
// lands, leaving nothing for the tests after.
async function draftEnded(thread = 1) {
  await expect
    .poll(
      () =>
        page.evaluate(async (thread) => {
          const answer = await fetch(`/api/web/t/${thread}/draft`);
          return ((await answer.json()) as { live: boolean }).live;
        }, thread),
      { timeout: 10_000 },
    )
    .toBe(false);
}

type Point = { x: number; y: number };
type DragStep = { type: "dragEnter" | "dragOver" | "drop" | "dragCancel"; where: Locator | Point };

// drag drags files from the device over the page to the middle of where,
// or to a point, through the browser's own handling of a drag from outside
// it, as from the device's file manager, and drops them there unless told to
// hold them over the page.
async function drag(where: Locator | Point, files: string | string[], { drop = true } = {}) {
  const steps: DragStep["type"][] = ["dragEnter", "dragOver", ...(drop ? ["drop" as const] : [])];
  await dragThrough(
    files,
    steps.map((type) => ({ type, where })),
  );
}

// dragThrough sends a drag of files from the device through the browser's
// handling step by step, each step at the middle of where or at a point.
async function dragThrough(files: string | string[], steps: DragStep[]) {
  const cdp = await context.newCDPSession(page);
  const data = { items: [], files: [files].flat(), dragOperationsMask: 1 };
  try {
    for (const { type, where } of steps) {
      const box = "x" in where ? { ...where, width: 0, height: 0 } : (await where.boundingBox())!;
      const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await cdp.send("Input.dispatchDragEvent", { type, ...at, data });
    }
  } finally {
    await cdp.detach();
  }
}

test("a file dropped anywhere on the thread joins the reply's files; one dropped on the list beside it does nothing", async () => {
  await page.goto("/t/1");
  const composer = page.getByRole("region", { name: "Reply" });
  const thread = page.locator("article").filter({ has: composer });
  const attached = composer.getByRole("list", { name: "Files to send" }).getByRole("listitem");
  const file = test.info().outputPath("dropped.txt");
  writeFileSync(file, "Dropped by the operator.\n");

  // Over the thread's head, far from the composer, the page shows it takes
  // the file, and dropped there the file uploads into the draft.
  const head = page.getByRole("heading", { level: 1 });
  await drag(head, file, { drop: false });
  await expect(thread.locator(".drop-overlay")).toBeVisible();
  await drag(head, file);
  await expect(thread.locator(".drop-overlay")).toHaveCount(0);
  await expect(attached).toHaveCount(1);
  await expect(attached.getByText("dropped.txt")).toBeVisible();
  await expect(attached.getByText("Uploaded")).toBeVisible();
  await expect(composer.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });

  // Dropped on the list beside the thread, it does nothing: the page stays,
  // and so does the draft. The headless shell opens no file dropped on a
  // page that refuses nothing, so what shows the browser would not open it
  // is the answer the page gave its drag: nothing may drop there, and no
  // drop arrived.
  const list = page.locator(".list-pane");
  await expect(list).toBeVisible();
  await page.evaluate(() => {
    const answers: string[] = [];
    (window as unknown as { dragAnswers: string[] }).dragAnswers = answers;
    for (const type of ["dragover", "drop"]) {
      window.addEventListener(type, (event) => {
        const { dataTransfer, defaultPrevented } = event as DragEvent;
        answers.push(`${type} ${defaultPrevented ? dataTransfer?.dropEffect : "open"}`);
      });
    }
  });
  await drag(list, file);
  const answers = await page.evaluate(
    () => (window as unknown as { dragAnswers: string[] }).dragAnswers,
  );
  expect(answers.length).toBeGreaterThan(0);
  expect(new Set(answers)).toEqual(new Set(["dragover none"]));
  await expect(page).toHaveURL(/\/t\/1$/);
  await expect(attached).toHaveCount(1);
  await expect(composer.getByRole("textbox", { name: "Message" })).toHaveValue("");

  // Removed, it leaves nothing pending for the tests after.
  await composer.getByRole("button", { name: "Remove dropped.txt" }).click();
  await expect(attached).toHaveCount(0);
  await draftEnded();

  // On a short thread the page reaches the foot of the screen, so a file
  // dropped on the room beneath its bar attaches too; a folder dropped with
  // it is refused, saying why, and never uploads.
  const short = await agent.send<WriteResult>("POST", threads, {
    request_id: "files-drop",
    title: "Short thread",
    text: "Drop something here.",
  });
  expect(short.status, JSON.stringify(short.body)).toBe(200);
  await page.goto(`/t/${short.body.thread_id}`);
  const bar = await page.locator("article > .action-bar").boundingBox();
  const height = page.viewportSize()!.height;
  expect(bar!.y + bar!.height).toBeLessThan(height - 40);
  const folder = test.info().outputPath("photos");
  mkdirSync(folder, { recursive: true });
  const uploaded: string[] = [];
  const recordUpload = (request: Request) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname.endsWith("/uploads")) {
      uploaded.push(url.searchParams.get("name") ?? "");
    }
  };
  page.on("request", recordUpload);
  const box = (await thread.boundingBox())!;
  await drag({ x: box.x + box.width / 2, y: height - 20 }, [folder, file]);
  await expect(attached).toHaveCount(2);
  await expect(attached.filter({ hasText: "dropped.txt" }).getByText("Uploaded")).toBeVisible();
  // The folder is refused as it is added: nothing of it uploads, so there is
  // nothing to retry.
  const refused = attached.filter({ hasText: "photos" });
  await expect(refused.getByRole("alert")).toBeVisible();
  await expect(refused.getByRole("button", { name: "Retry photos" })).toHaveCount(0);
  page.off("request", recordUpload);
  expect(uploaded).toEqual(["dropped.txt"]);
  for (const name of ["photos", "dropped.txt"]) {
    await composer.getByRole("button", { name: `Remove ${name}` }).click();
  }
  await expect(attached).toHaveCount(0);
  await draftEnded(short.body.thread_id);
});

test("files dragged over the page never leave it covered, a drop on the message box lands in its files, and the new-thread sheet's backdrop takes none", async () => {
  await page.goto("/t/1");
  const composer = page.getByRole("region", { name: "Reply" });
  const overlay = page.locator(".drop-overlay");
  const file = test.info().outputPath("flicked.txt");
  writeFileSync(file, "Flicked past.\n");

  // A quick flick: the drag enters the thread's head and is over the list
  // beside it at once, then given up there. The overlay goes, and a click
  // after lands where it is aimed.
  const head = page.getByRole("heading", { level: 1 });
  const list = page.locator(".list-pane");
  await dragThrough(file, [{ type: "dragEnter", where: head }]);
  await expect(overlay).toBeVisible();
  await dragThrough(file, [
    { type: "dragOver", where: list },
    { type: "dragCancel", where: list },
  ]);
  await expect(overlay).toHaveCount(0);
  const box = composer.getByRole("textbox", { name: "Message" });
  await box.click();
  await expect(box).toBeFocused();

  // Dropped on the message box, the file attaches, putting nothing in the
  // box, and the page stays. Chromium sends a dragover where a drop lands
  // just before it, so a drop with none between, once the overlay went, is
  // the unit tests' (drop.test.tsx).
  const attached = composer.getByRole("list", { name: "Files to send" }).getByRole("listitem");
  await dragThrough(file, [
    { type: "dragEnter", where: box },
    { type: "dragOver", where: box },
  ]);
  await expect(overlay).toBeVisible();
  await dragThrough(file, [{ type: "drop", where: box }]);
  await expect(overlay).toHaveCount(0);
  await expect(attached).toHaveCount(1);
  await expect(box).toHaveValue("");
  await expect(attached.getByText("Uploaded")).toBeVisible();
  await expect(page).toHaveURL(/\/t\/1$/);
  await composer.getByRole("button", { name: "Remove flicked.txt" }).click();
  await expect(attached).toHaveCount(0);
  await draftEnded();

  // The new-thread sheet takes files dropped on it, but not on its
  // backdrop: a drag over that covers nothing, and dropped there, the file
  // attaches nowhere.
  await page.goto("/sessions");
  await page.getByRole("button", { name: "Options for builder/main" }).click();
  await page.getByRole("button", { name: "New thread", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "New thread" });
  const panel = (await sheet.boundingBox())!;
  const backdrop = { x: panel.x / 2, y: panel.y + panel.height / 2 };
  await drag(backdrop, file, { drop: false });
  // Two frames on, the overlay would show were it to.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(await overlay.count()).toBe(0);
  await drag(backdrop, file);
  await expect(sheet.getByRole("list", { name: "Files to send" })).toHaveCount(0);
  await drag(sheet.getByLabel("Title"), file, { drop: false });
  await expect(sheet.locator(".drop-overlay")).toBeVisible();
  await dragThrough(file, [{ type: "dragCancel", where: sheet.getByLabel("Title") }]);
  await expect(overlay).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
});

test("on a phone, Attach opens a menu of where files come from, each its own picker", async ({
  browser,
}) => {
  // A phone, signed in as the operator is: its pointer a finger, at a
  // phone's width.
  const phone = await browser.newContext({
    baseURL: server.origin,
    storageState: await context.storageState(),
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await reportPolicyRefusals(phone);
    const tab = await phone.newPage();
    tab.on("console", (each) => {
      if (each.type() === "error") {
        problems.push(each.text());
      }
    });
    tab.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
    await tab.goto("/t/1");
    const composer = tab.getByRole("region", { name: "Reply" });
    const attach = composer.getByRole("button", { name: "Attach files" });
    const items = composer.locator(".options-menu").getByRole("button");
    await attach.tap();
    await expect(items).toHaveText([
      "Take a photo",
      "Record a video",
      "Photos and videos",
      "Other files",
    ]);
    // The menu shows whole within the screen, above the Send row.
    const box = await composer.locator(".options-menu").boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(box!.y + box!.height).toBeLessThanOrEqual((await attach.boundingBox())!.y);
    await tab.keyboard.press("Escape");
    await expect(items).toHaveCount(0);
    await expect(attach).toBeFocused();

    // Photos and videos opens a picker of those alone, and what it gives
    // uploads.
    await attach.tap();
    const chooser = tab.waitForEvent("filechooser");
    await items.filter({ hasText: "Photos and videos" }).tap();
    const picker = await chooser;
    expect(await picker.element().getAttribute("accept")).toBe("image/*,video/*");
    expect(picker.isMultiple()).toBe(true);
    await picker.setFiles({ name: "beach.png", mimeType: "image/png", buffer: png(64, 48) });
    // The list is that file alone, compared whole, so a failure names any other.
    const attached = composer.getByRole("list", { name: "Files to send" }).getByRole("listitem");
    await expect(attached).toHaveText([/^beach\.png.*Uploaded/]);
    await expect(attach).toBeFocused();
    // Removed, it leaves nothing pending for the tests after.
    await composer.getByRole("button", { name: "Remove beach.png" }).tap();
    await expect(attached).toHaveCount(0);
  } finally {
    await phone.close();
  }
});

test("bytes of HTML and script, declared as each type, run nothing in the page or on their own", async () => {
  const html = Buffer.from(
    '<!doctype html><title>file</title><script>document.title = "ran"; fetch("/ran")</script>' +
      '<img src="/ran-image">',
  );
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">' +
      '<script>document.title = "ran"</script><image href="/ran-image"/></svg>',
  );
  // Each declared type, the type it is served as and its disposition.
  const cases = [
    {
      name: "page.html",
      bytes: html,
      type: "text/html",
      served: "text/plain; charset=utf-8",
      inline: true,
    },
    { name: "page-image.png", bytes: html, type: "image/png", served: "image/png", inline: true },
    {
      name: "page.pdf",
      bytes: html,
      type: "application/pdf",
      served: "application/pdf",
      inline: true,
    },
    { name: "page.webm", bytes: html, type: "video/webm", served: "video/webm", inline: true },
    {
      name: "page.xhtml",
      bytes: html,
      type: "application/xhtml+xml",
      served: "application/octet-stream",
      inline: false,
    },
    {
      name: "drawing.svg",
      bytes: svg,
      type: "image/svg+xml",
      served: "image/svg+xml",
      inline: false,
    },
  ];
  const refs: string[] = [];
  for (const each of cases) {
    refs.push(await upload(agent, each.name, each.bytes, each.type));
  }
  const created = await agent.send<WriteResult>("POST", threads, {
    request_id: "files-2",
    title: "Hostile files",
    text: "Nothing here should run.",
    attachments: refs.map((ref) => ({ upload: ref })),
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  const thread = created.body.thread_id;

  const ran: string[] = [];
  context.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/ran")) {
      ran.push(request.url());
    }
  });

  // In the page: shown as it is served, text as text.
  await page.goto(`/t/${thread}`);
  await expect(filesOf(1).getByRole("listitem")).toHaveCount(cases.length);
  await entry(1, "page.html").getByRole("button", { name: "Show text" }).click();
  await expect(entry(1, "page.html").locator("pre")).toHaveText(html.toString());
  await expect(entry(1, "drawing.svg").getByRole("img")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.title()).not.toBe("ran");

  for (const [index, each] of cases.entries()) {
    const url = `/api/web/t/${thread}/messages/1/files/${encodeURIComponent(each.name)}?file=${refs[index]}`;
    // The headers every file response carries, read by the page, which
    // shares the browser's resolution of the server's name and its sign-in.
    const { status, headers } = await page.evaluate(async (target) => {
      const response = await fetch(target);
      return { status: response.status, headers: Object.fromEntries(response.headers) };
    }, url);
    expect(status).toBe(200);
    expect(headers["content-type"]).toBe(each.served);
    expect(headers["content-disposition"]).toMatch(each.inline ? /^inline;/ : /^attachment;/);
    expect(headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'; frame-ancestors 'none'",
    );
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["cross-origin-resource-policy"]).toBe("same-origin");

    // Opened on its own, it runs nothing, or it downloads.
    const alone = await context.newPage();
    const downloaded = alone.waitForEvent("download", { timeout: 5_000 }).catch(() => undefined);
    await alone.goto(url).catch(() => undefined);
    if (!each.inline) {
      expect(await downloaded).toBeDefined();
    }
    await alone.waitForTimeout(300);
    expect(await alone.title().catch(() => "")).not.toBe("ran");
    await alone.close();
  }
  expect(ran).toEqual([]);
});

test("the pages ran without a console error or a page error", () => {
  expect(problems).toEqual([]);
});
