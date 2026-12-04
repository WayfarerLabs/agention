import { maxDraftBytes, type ThreadDraft } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changeLanded } from "../api.ts";
import { ask, copyNow, failure, keepAs, message, settle } from "../test-support.tsx";
import { afterSendingChoice } from "../views/thread/AfterSending.tsx";
import { textBox, ThreadPageTest, written } from "../views/thread/thread-test-support.tsx";
import { readCopy, threadKey } from "./device.ts";
import { copyDelay } from "./holder.ts";

// A thread's draft on the thread page: read from the server as the page
// opens, saved as it changes, kept on the device until the server confirms
// it, and met against the server's whenever the two differ.

let page: ThreadPageTest;
const key = "t.41";
const slow = { timeout: 4000 };
// Sooner than a change's save is due (saveDelay), so only a save the page
// made at once meets it.
const atOnce = { timeout: 300 };

beforeEach(() => {
  page = new ThreadPageTest();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  expect(page.api.unhandled).toEqual([]);
});

const reply = (fields: Partial<ThreadDraft> = {}): ThreadDraft => ({
  text: "",
  detail: "",
  details_open: false,
  settles: false,
  basis: 1,
  files: [],
  pull_requests: [],
  branches: [],
  waiting: [],
  ...fields,
});

const composer = () => screen.getByRole("region", { name: "Reply" });
const says = (text: string | RegExp) => within(composer()).findByText(text, undefined, slow);
const saved = () => page.api.drafts.get(key)?.draft;
const saves = () => page.api.callsTo("POST", "/t/41/draft");
const type = (text: string) => fireEvent.change(textBox(), { target: { value: text } });
// refresh has the page read its draft again, as it does on focus.
const refresh = () => act(() => void window.dispatchEvent(new Event("focus")));

describe("opening", () => {
  it("opens with every part of the server's draft", async () => {
    page.api.keepDraft(
      key,
      reply({
        text: "On it.",
        detail: "Notes.",
        details_open: true,
        settles: true,
        staged: {
          kind: "answers",
          answers: [
            {
              ask: 1,
              seq: 1,
              labels: ["Yes", "No"],
              answer: { picks: [1], other: false, words: "Because.", declined: false },
            },
          ],
        },
        files: [
          {
            kind: "uploaded",
            upload: "A".repeat(22),
            name: "old.png",
            size: 3,
            type: "image/png",
            expires_at: "2000-01-01T00:00:00.000Z",
          },
        ],
      }),
    );
    await page.openWith([message(1, { asks: [{ ...ask(), question: "Ship it?" }] })]);
    expect(textBox().value).toBe("On it.");
    expect(
      within(composer()).getByRole<HTMLTextAreaElement>("textbox", { name: "Details" }).value,
    ).toBe("Notes.");
    expect(
      within(composer()).getByRole<HTMLInputElement>("checkbox", { name: "Settle the thread" })
        .checked,
    ).toBe(true);
    expect(within(composer()).getByText(/^Ask 1:/)).toBeDefined();
    // An expired upload the page holds no copy of offers Remove alone.
    const files = within(composer()).getByRole("list", { name: "Files to send" });
    expect(within(files).getByText(/^Expired/)).toBeDefined();
    expect(within(files).queryByRole("button", { name: /Upload again/ })).toBeNull();
    expect(within(files).getByRole("button", { name: "Remove old.png" })).toBeDefined();
  });

  it("saves a copy the device kept, on the revision it builds on", async () => {
    page.api.keepDraft(key, reply({ text: "Before" }));
    keepAs(threadKey(41), { base: 1, draft: reply({ text: "Offline words" }), at: 1 });
    await page.openWith([message(1)]);
    expect(textBox().value).toBe("Offline words");
    await waitFor(() => expect(saved()?.text).toBe("Offline words"), slow);
    await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
  });

  it("merges a copy that holds what the server's draft holds", async () => {
    page.api.keepDraft(key, reply({ text: "Same", basis: 1 }));
    keepAs(threadKey(41), { base: 0, draft: reply({ text: "Same", basis: 0 }), at: 1 });
    await page.openWith([message(1)]);
    await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
    expect(saves()).toEqual([]);
  });
});

describe("saving", () => {
  it("saves a second after typing, saying so, and says it is saved", async () => {
    await page.openWith([message(1)]);
    type("Half a reply");
    await says("Saving draft");
    await waitFor(() => expect(saved()?.text).toBe("Half a reply"), slow);
    await says("Draft saved");
    expect(saves()[0]?.body).toMatchObject({ revision: 0 });
  });

  it("tells the page a change landed when a save starts a draft, and not as it goes on", async () => {
    await page.openWith([message(1)]);
    let landed = 0;
    const count = () => (landed += 1);
    window.addEventListener(changeLanded, count);
    try {
      type("Started");
      await waitFor(() => expect(saved()?.text).toBe("Started"), slow);
      expect(landed).toBe(1);
      type("Started, and more");
      await waitFor(() => expect(saved()?.text).toBe("Started, and more"), slow);
      expect(landed).toBe(1);
    } finally {
      window.removeEventListener(changeLanded, count);
    }
  });

  it("keeps a draft it cannot save on the device, saying so, and saves it once back online", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", "/t/41/draft", failure("internal", "internal error"));
    type("Offline words");
    await says(/^Not saved yet/);
    expect(copyNow(threadKey(41))?.draft.text).toBe("Offline words");
    expect(saved()).toBeUndefined();
    page.api.on("POST", "/t/41/draft", () => ({
      body: page.api.keepDraft(key, reply({ text: "Offline words" })),
    }));
    act(() => void window.dispatchEvent(new Event("online")));
    await says("Draft saved");
    expect(copyNow(threadKey(41))).toBeUndefined();
  });

  it("opens with a copy too large to save, saying it is kept on the device only", async () => {
    const long = "x".repeat(maxDraftBytes + 1);
    page.api.keepDraft(key, reply({ text: "Older" }));
    keepAs(threadKey(41), { base: 1, draft: reply({ text: long }), at: 1 });
    page.api.on(
      "POST",
      "/t/41/draft",
      failure("invalid_input", "is larger than the bytes a draft holds", { field: "draft" }),
    );
    await page.openWith([message(1)]);
    expect(textBox().value).toHaveLength(maxDraftBytes + 1);
    await says(/too large to save/);
    expect(copyNow(threadKey(41))?.draft.text).toHaveLength(maxDraftBytes + 1);
  });

  it("says a draft too large to save is kept on the device only", async () => {
    await page.openWith([message(1)]);
    page.api.on(
      "POST",
      "/t/41/draft",
      failure("invalid_input", "is larger than the bytes a draft holds", { field: "draft" }),
    );
    type("Very long");
    await says(/too large to save/);
    expect(copyNow(threadKey(41))?.draft.text).toBe("Very long");
  });

  it("keeps the copy at once and sends the save as the page is hidden", async () => {
    await page.openWith([message(1)]);
    type("Leaving");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(copyNow(threadKey(41))?.draft.text).toBe("Leaving");
    await waitFor(() => expect(saves().length).toBeGreaterThan(0), atOnce);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });

  it("sends that save once as the page is hidden and then goes", async () => {
    await page.openWith([message(1)]);
    type("Leaving");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    act(() => void window.dispatchEvent(new Event("pagehide")));
    await waitFor(() => expect(saves()).toHaveLength(1));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    expect(saves()).toHaveLength(1);
  });
});

describe("meeting the server's draft", () => {
  it("offers the draft changed elsewhere, keeping the page's words until the operator chooses", async () => {
    await page.openWith([message(1)]);
    type("Desktop words");
    await waitFor(() => expect(saved()?.text).toBe("Desktop words"), slow);
    page.api.keepDraft(key, reply({ text: "Phone words" }));
    type("Desktop words, more");
    await screen.findByRole("button", { name: "Keep mine" }, slow);
    expect(textBox().value).toBe("Desktop words, more");
    expect(saved()?.text).toBe("Phone words");
    fireEvent.click(screen.getByRole("button", { name: "Load it" }));
    expect(textBox().value).toBe("Phone words");
    expect(copyNow(threadKey(41))).toBeUndefined();
  });

  it("saves the page's words over the other draft on Keep mine", async () => {
    await page.openWith([message(1)]);
    type("Mine");
    await waitFor(() => expect(saved()?.text).toBe("Mine"), slow);
    page.api.keepDraft(key, reply({ text: "Theirs" }));
    type("Mine, more");
    fireEvent.click(await screen.findByRole("button", { name: "Keep mine" }, slow));
    await waitFor(() => expect(saved()?.text).toBe("Mine, more"), slow);
  });

  it("loads a draft started elsewhere into an empty page", async () => {
    await page.openWith([message(1)]);
    page.api.keepDraft(key, reply({ text: "From the phone" }));
    refresh();
    await waitFor(() => expect(textBox().value).toBe("From the phone"));
    await says(/^Loaded the draft/);
  });

  it("empties a saved page whose draft ended elsewhere", async () => {
    await page.openWith([message(1)]);
    type("Sent elsewhere");
    await waitFor(() => expect(saved()?.text).toBe("Sent elsewhere"), slow);
    await says("Draft saved");
    page.api.keepDraft(key, undefined);
    refresh();
    await waitFor(() => expect(textBox().value).toBe(""));
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
  });
});

describe("sending and discarding", () => {
  it("sends from the draft's revision, which ends it", async () => {
    const state = await page.openWith([message(1)]);
    page.serveWrites(state);
    type("Done.");
    await waitFor(() => expect(saved()?.text).toBe("Done."), slow);
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ draft_revision: 1 });
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
  });

  it("leaves nothing to save once it sends a file and the page goes", async () => {
    page.api.keepDraft(
      key,
      reply({
        text: "Here.",
        files: [
          {
            kind: "uploaded",
            upload: "B".repeat(22),
            name: "notes.txt",
            size: 3,
            type: "text/plain",
            expires_at: "2999-01-01T00:00:00.000Z",
          },
        ],
      }),
    );
    // Sending goes back to the list, so the page goes as the send lands.
    window.localStorage.setItem(afterSendingChoice, "list");
    const state = await page.openWith([message(1)]);
    page.serveWrites(state);
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ attachments: [{ upload: "B".repeat(22) }] });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    await settle();
    expect(saves()).toEqual([]);
    expect(page.api.standing(key)).toEqual({ revision: 2, live: false });
  });

  it("discards at the page's revision once asked", async () => {
    page.api.keepDraft(key, reply({ text: "Not needed" }));
    await page.openWith([message(1)]);
    fireEvent.click(within(composer()).getByRole("button", { name: "Discard draft" }));
    fireEvent.click(within(composer()).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
    expect(textBox().value).toBe("");
    expect(page.api.callsTo("POST", "/t/41/draft/discard")[0]?.body).toEqual({ revision: 1 });
  });
});

// Browser drafts (remove 30 days after P1 ships): this describe.
describe("drafts kept before the server kept them", () => {
  const legacy = (text: string) =>
    window.localStorage.setItem(
      "agention.draft.41",
      JSON.stringify({ text, detail: "", basis: 1, leftBehind: false, kept: Date.now() }),
    );

  it("saves one at revision 0", async () => {
    legacy("Old words");
    await page.openWith([message(1)]);
    expect(textBox().value).toBe("Old words");
    await waitFor(() => expect(saved()?.text).toBe("Old words"), slow);
    expect(window.localStorage.getItem("agention.draft.41")).toBeNull();
  });

  it("offers the choice when it meets a draft that ended on the server", async () => {
    page.api.keepDraft(key, reply({ text: "Sent" }));
    page.api.keepDraft(key, undefined);
    legacy("Old words");
    await page.openWith([message(1)]);
    await screen.findByRole("button", { name: "Keep mine" }, slow);
    expect(textBox().value).toBe("Old words");
    expect(page.api.standing(key)).toEqual({ revision: 2, live: false });
  });

  it("offers the choice when the server holds a different draft, keeping the copy until then", async () => {
    page.api.keepDraft(key, reply({ text: "Moved first, elsewhere" }));
    legacy("Old words");
    await page.openWith([message(1)]);
    await screen.findByRole("button", { name: "Keep mine" }, slow);
    expect(textBox().value).toBe("Old words");
    expect(copyNow(threadKey(41))?.draft.text).toBe("Old words");
  });

  it("offers the choice for an ordinary copy on revision 0 meeting a draft that ended", async () => {
    page.api.keepDraft(key, reply({ text: "Sent" }));
    page.api.keepDraft(key, undefined);
    keepAs(threadKey(41), { base: 0, draft: reply({ text: "Unconfirmed" }), at: 1 });
    await page.openWith([message(1)]);
    await screen.findByRole("button", { name: "Keep mine" }, slow);
    expect(page.api.standing(key)).toEqual({ revision: 2, live: false });
  });
});

// An upload a draft holds, by its letter, and the request that removes it.
const upload = (letter: string, name = `${letter}.png`) => ({
  kind: "uploaded" as const,
  upload: letter.repeat(22),
  name,
  size: 3,
  type: "image/png",
  expires_at: "2999-01-01T00:00:00.000Z",
});
const removal = (letter: string) => `/s/builder/main/uploads/${letter.repeat(22)}/remove`;
const listedFiles = () =>
  within(within(composer()).getByRole("list", { name: "Files to send" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
const hide = (state: "hidden" | "visible") => {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
};

describe("a first read that lands after the page showed", () => {
  it("brings the draft's files, and keeps them in the draft", async () => {
    page.api.keepDraft(key, reply({ text: "With a file", files: [upload("A", "old.png")] }));
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("GET", "/t/41/draft", async () => {
      await held;
      const kept = page.api.drafts.get(key);
      return { body: { revision: kept?.revision ?? 0, live: true, draft: kept?.draft } };
    });
    await page.openWith([message(1)]);
    // The page showed once the wait passed, with nothing yet.
    await says(/^Not saved yet/);
    release();
    await waitFor(() => expect(textBox().value).toBe("With a file"));
    expect(listedFiles().some((text) => text.includes("old.png"))).toBe(true);
    await settle();
    expect(saved()?.files).toHaveLength(1);
  }, 10_000);
});

describe("files in a draft", () => {
  it("removes an upload from the server only once the draft is saved without it", async () => {
    page.api.keepDraft(key, reply({ text: "Two", files: [upload("A"), upload("B")] }));
    page.api.on("POST", removal("A"), { body: {} });
    await page.openWith([message(1)]);
    fireEvent.click(within(composer()).getByRole("button", { name: "Remove A.png" }));
    await waitFor(() => expect(page.api.callsTo("POST", removal("A"))).toHaveLength(1), slow);
    const at = page.api.calls.findIndex((call) => call.path === removal("A"));
    const before = page.api.calls.slice(0, at).filter((call) => call.path === "/t/41/draft");
    expect(before.at(-1)?.body).toMatchObject({ draft: { files: [{ name: "B.png" }] } });
  });

  it("keeps the page's files and composer on Keep mine, removing those only the other held once saved", async () => {
    page.api.keepDraft(key, reply({ text: "Mine", files: [upload("A")] }));
    page.api.on("POST", removal("C"), { body: {} });
    await page.openWith([message(1)]);
    const box = textBox();
    page.api.keepDraft(key, reply({ text: "Theirs", files: [upload("C")] }));
    type("Mine, more");
    fireEvent.click(await screen.findByRole("button", { name: "Keep mine" }, slow));
    await waitFor(() => expect(saved()?.text).toBe("Mine, more"), slow);
    expect(textBox()).toBe(box);
    expect(listedFiles().map((text) => text.includes("A.png"))).toEqual([true]);
    await waitFor(() => expect(page.api.callsTo("POST", removal("C"))).toHaveLength(1));
  });

  it("brings the other draft's files on Load it, removing those only the page's held", async () => {
    page.api.keepDraft(key, reply({ text: "Mine", files: [upload("A"), upload("B")] }));
    page.api.on("POST", removal("A"), { body: {} });
    await page.openWith([message(1)]);
    page.api.keepDraft(key, reply({ text: "Theirs", files: [upload("B")] }));
    type("Mine, more");
    fireEvent.click(await screen.findByRole("button", { name: "Load it" }, slow));
    expect(textBox().value).toBe("Theirs");
    expect(listedFiles().map((text) => text.includes("B.png"))).toEqual([true]);
    await waitFor(() => expect(page.api.callsTo("POST", removal("A"))).toHaveLength(1));
    expect(page.api.callsTo("POST", removal("B"))).toEqual([]);
  });

  it("removes nothing when a discard is refused because the draft changed elsewhere", async () => {
    page.api.keepDraft(key, reply({ text: "Mine", files: [upload("A")] }));
    await page.openWith([message(1)]);
    page.api.keepDraft(key, reply({ text: "Newer", files: [upload("A")] }));
    fireEvent.click(within(composer()).getByRole("button", { name: "Discard draft" }));
    fireEvent.click(within(composer()).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(textBox().value).toBe("Newer"));
    await settle();
    expect(page.api.callsTo("POST", removal("A"))).toEqual([]);
  });
});

describe("hiding and leaving the page", () => {
  afterEach(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });

  it("saves as the page is hidden, and saves on from that answer once back", async () => {
    await page.openWith([message(1)]);
    type("Before hiding");
    hide("hidden");
    await waitFor(() => expect(saved()?.text).toBe("Before hiding"), atOnce);
    expect(saves()[0]?.keepalive).toBe(false);
    hide("visible");
    type("Before hiding, and after");
    await waitFor(() => expect(saved()?.text).toBe("Before hiding, and after"), slow);
    expect(saves().map((call) => (call.body as { revision: number }).revision)).toEqual([0, 1]);
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
  });

  it("sends from the revision a save made as the page was hidden left", async () => {
    const state = await page.openWith([message(1)]);
    page.serveWrites(state);
    type("Done.");
    hide("hidden");
    await waitFor(() => expect(saved()?.text).toBe("Done."), atOnce);
    hide("visible");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ draft_revision: 1 });
  });

  it("sends the save with keepalive as the page goes", async () => {
    await page.openWith([message(1)]);
    type("Going");
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(copyNow(threadKey(41))?.draft.text).toBe("Going");
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]?.keepalive).toBe(true);
  });

  it("saves the page's words when it goes, unmounted before the save was due", async () => {
    await page.openWith([message(1)]);
    type("Unmounted");
    cleanup();
    await waitFor(() => expect(saved()?.text).toBe("Unmounted"));
  });

  it("keeps the last words on the device in a conflict, as they change and as the page goes", async () => {
    await page.openWith([message(1)]);
    type("Mine");
    await waitFor(() => expect(saved()?.text).toBe("Mine"), slow);
    page.api.keepDraft(key, reply({ text: "Theirs" }));
    type("Mine, more");
    await screen.findByRole("button", { name: "Keep mine" }, slow);
    type("Mine, more still");
    await waitFor(() => expect(copyNow(threadKey(41))?.draft.text).toBe("Mine, more still"));
    type("Mine, last");
    const posted = saves().length;
    cleanup();
    expect(copyNow(threadKey(41))?.draft.text).toBe("Mine, last");
    await settle();
    expect(saves()).toHaveLength(posted);
  });
});

describe("meeting the server's draft, from a refresh and from a send", () => {
  it("offers the choice when a refresh finds the draft changed while the page holds unsaved words", async () => {
    await page.openWith([message(1)]);
    type("Unsaved");
    page.api.keepDraft(key, reply({ text: "From the phone" }));
    refresh();
    await screen.findByRole("button", { name: "Keep mine" });
    expect(saves()).toEqual([]);
    expect(textBox().value).toBe("Unsaved");
  });

  it("loads a newer draft a send found, which the send left in place", async () => {
    const state = await page.openWith([message(1)]);
    page.serveWrites(state);
    type("Sent here");
    await waitFor(() => expect(saved()?.text).toBe("Sent here"), slow);
    page.api.keepDraft(key, reply({ text: "Written on the phone" }));
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    await waitFor(() => expect(textBox().value).toBe("Written on the phone"));
    expect(page.api.standing(key)).toEqual({ revision: 2, live: true });
    // It read the newer draft, rather than saving over it to learn of it.
    await settle();
    expect(saves()).toHaveLength(1);
  });

  it("saves nothing while a send is on its way, keeping the words on the device", async () => {
    await page.openWith([message(1)]);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("POST", "/t/41/messages", async () => {
      await held;
      return written(2);
    });
    type("On its way");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    hide("hidden");
    expect(copyNow(threadKey(41))?.draft.text).toBe("On its way");
    await settle();
    expect(saves()).toEqual([]);
    hide("visible");
    release();
    await waitFor(() => expect(textBox().value).toBe(""));
    await settle();
    expect(saves()).toEqual([]);
  });
});

describe("the retry of copies", () => {
  it("passes over a copy the open page owns", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", "/t/41/draft", failure("internal", "internal error"));
    type("Offline words");
    await says(/^Not saved yet/);
    // As though written long ago, so only ownership keeps the retry away.
    keepAs(threadKey(41), { base: 0, draft: reply({ text: "Offline words" }), at: 1 });
    const before = saves().length;
    page.api.on("POST", "/t/41/draft", () => ({
      body: page.api.keepDraft(key, reply({ text: "Offline words" })),
    }));
    act(() => void window.dispatchEvent(new Event("online")));
    await says("Draft saved");
    await settle();
    expect(saves().length - before).toBe(1);
  });
});

describe("a page that goes while its send is on its way", () => {
  it("forgets the copy once the send ends the draft, so the words never come back", async () => {
    await page.openWith([message(1)]);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("POST", "/t/41/messages", async () => {
      await held;
      return written(2);
    });
    type("Sent as I left");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    cleanup();
    expect(copyNow(threadKey(41))?.draft.text).toBe("Sent as I left");
    release();
    await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
    // Nothing the page cleared as the answer came keeps a copy afterwards.
    await act(() => new Promise<void>((resolve) => window.setTimeout(resolve, copyDelay * 2)));
    expect(copyNow(threadKey(41))).toBeUndefined();
    expect(saves()).toEqual([]);
  });

  it("forgets the copy whatever order its draft was built in", async () => {
    // A staged answer the page holds after the files, as a page that stages
    // one builds it, where the copy read back holds it before them.
    page.api.keepDraft(
      key,
      reply({
        staged: {
          kind: "answers",
          answers: [
            {
              answer: { declined: false, words: "", other: false, picks: [0] },
              labels: ["Yes", "No"],
              seq: 1,
              ask: 1,
            },
          ],
        },
      }),
    );
    await page.openWith([message(1, { asks: [ask()] })]);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("POST", "/t/41/messages", async () => {
      await held;
      return written(2);
    });
    type("Sent as I left");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    cleanup();
    expect((copyNow(threadKey(41))?.sent as ThreadDraft | undefined)?.staged).toBeDefined();
    release();
    await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
    await settle();
    expect(copyNow(threadKey(41))).toBeUndefined();
  });

  it("forgets the copy of words it sent, though a newer draft written elsewhere stays", async () => {
    await page.openWith([message(1)]);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("POST", "/t/41/messages", async () => {
      await held;
      return written(2);
    });
    type("Sent as I left");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    cleanup();
    page.api.keepDraft(key, reply({ text: "Written on the phone" }));
    release();
    await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
    expect(saved()?.text).toBe("Written on the phone");
  });

  it("forgets on opening a copy kept as its send went, which the send ended", async () => {
    page.api.keepDraft(key, reply({ text: "Sent as the tab closed" }));
    page.api.keepDraft(key, undefined, "send-a");
    keepAs(threadKey(41), {
      base: 1,
      draft: reply({ text: "Sent as the tab closed" }),
      at: 1,
      sent: reply({ text: "Sent as the tab closed" }),
      sends: ["send-a"],
    });
    await page.openWith([message(1)]);
    await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
    expect(textBox().value).toBe("");
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
  });

  it("forgets on opening a copy kept as its send went, which the send ended before a discard elsewhere", async () => {
    page.api.keepDraft(key, reply({ text: "Sent as the tab closed" }));
    page.api.keepDraft(key, undefined, "send-a");
    // Another device discards the ended draft, which moves it on, keeping
    // the send's request id.
    page.api.keepDraft(key, undefined);
    keepAs(threadKey(41), {
      base: 1,
      draft: reply({ text: "Sent as the tab closed" }),
      at: 1,
      sent: reply({ text: "Sent as the tab closed" }),
      sends: ["send-a"],
    });
    await page.openWith([message(1)]);
    await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
    expect(textBox().value).toBe("");
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
  });

  it("forgets on opening a copy kept as a send before the first save went, which the send ended", async () => {
    // The send moved the key, which had no draft, on to revision 1, ended.
    page.api.keepDraft(key, undefined, "send-a");
    keepAs(threadKey(41), {
      base: 0,
      draft: reply({ text: "Sent before any save" }),
      at: 1,
      sent: reply({ text: "Sent before any save" }),
      sends: ["send-a"],
    });
    await page.openWith([message(1)]);
    await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
    expect(textBox().value).toBe("");
    await settle();
    expect(saves()).toEqual([]);
  });

  it("keeps a copy kept as its send went, which never landed, as the draft", async () => {
    page.api.keepDraft(key, reply({ text: "Before" }));
    keepAs(threadKey(41), {
      base: 1,
      draft: reply({ text: "Never sent" }),
      at: 1,
      sent: reply({ text: "Never sent" }),
      sends: ["send-a"],
    });
    await page.openWith([message(1)]);
    expect(textBox().value).toBe("Never sent");
    await waitFor(() => expect(saved()?.text).toBe("Never sent"), slow);
    // The save spends the send, which can then never land as well.
    expect(saves()[0]?.body).toMatchObject({ pending_sends: ["send-a"] });
  });
});

describe("an upload removed while a save naming it is on its way", () => {
  it("goes once the next save, without it, lands", async () => {
    page.api.keepDraft(key, reply({ text: "Two", files: [upload("A"), upload("B")] }));
    page.api.on("POST", removal("A"), { body: {} });
    await page.openWith([message(1)]);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    page.api.on("POST", "/t/41/draft", async (call) => {
      if (first) {
        first = false;
        await held;
      }
      const { draft } = call.body as { draft: ThreadDraft };
      return { body: page.api.keepDraft(key, draft) };
    });
    type("Two, more");
    await waitFor(() => expect(saves()).toHaveLength(1), slow);
    fireEvent.click(within(composer()).getByRole("button", { name: "Remove A.png" }));
    release();
    await waitFor(() => expect(saves()).toHaveLength(2), slow);
    await waitFor(() => expect(page.api.callsTo("POST", removal("A"))).toHaveLength(1));
  });
});

describe("what a send took, and what was written after it", () => {
  it("records what the send took with the copy it keeps meanwhile", async () => {
    await page.openWith([message(1)]);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("POST", "/t/41/messages", async () => {
      await held;
      return written(2);
    });
    type("Sent");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    type("Sent, and written after");
    hide("hidden");
    expect(copyNow(threadKey(41))).toMatchObject({
      draft: { text: "Sent, and written after" },
      sent: { text: "Sent" },
      sends: [page.bodies()[0]?.request_id],
    });
    hide("visible");
    release();
    await waitFor(() => expect(page.writes()).toHaveLength(1));
  });

  it("keeps, on opening, what was written after a send the send ended, as the draft", async () => {
    page.api.keepDraft(key, reply({ text: "Sent" }));
    page.api.keepDraft(key, undefined, "send-a");
    keepAs(threadKey(41), {
      base: 1,
      draft: reply({ text: "Sent", detail: "Written after" }),
      at: 1,
      sent: reply({ text: "Sent" }),
      sends: ["send-a"],
    });
    await page.openWith([message(1)]);
    await waitFor(() => expect(saved()?.detail).toBe("Written after"), slow);
    expect(saved()?.text).toBe("");
    expect(textBox().value).toBe("");
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
  });
});

describe("another page's copy of the same draft", () => {
  it("stays when this page's save, answered late, confirms its own words", async () => {
    await page.openWith([message(1)]);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("POST", "/t/41/draft", async (call) => {
      await held;
      const { draft } = call.body as { draft: ThreadDraft };
      return { body: page.api.keepDraft(key, draft) };
    });
    type("This page's");
    await waitFor(() => expect(saves()).toHaveLength(1), slow);
    // Another tab of the same thread keeps different words in its own place.
    const other = keepAs(
      threadKey(41),
      { base: 0, draft: reply({ text: "The other tab's" }), at: Date.now() + 1 },
      { open: true },
    );
    release();
    await waitFor(() => expect(saved()?.text).toBe("This page's"));
    await settle();
    expect(readCopy(threadKey(41), other)?.draft.text).toBe("The other tab's");
  });
});

describe("answers arriving out of order", () => {
  it("passes over a read older than a discard the page has since made", async () => {
    page.api.keepDraft(key, reply({ text: "Old words" }));
    await page.openWith([message(1)]);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("GET", "/t/41/draft", async () => {
      const then = { revision: 1, live: true, draft: reply({ text: "Old words" }) };
      await held;
      return { body: then };
    });
    refresh();
    await waitFor(() => expect(page.api.callsTo("GET", "/t/41/draft").length).toBeGreaterThan(1));
    fireEvent.click(within(composer()).getByRole("button", { name: "Discard draft" }));
    fireEvent.click(within(composer()).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
    await waitFor(() => expect(textBox().value).toBe(""));
    release();
    await settle();
    expect(textBox().value).toBe("");
  });
});

describe("Keep mine on a page with nothing unsaved", () => {
  it("saves the page's words over the other draft", async () => {
    page.api.keepDraft(key, reply({ text: "Mine" }));
    await page.openWith([message(1)]);
    page.api.keepDraft(key, reply({ text: "Theirs" }));
    refresh();
    fireEvent.click(await screen.findByRole("button", { name: "Keep mine" }, slow));
    await waitFor(() => expect(saved()?.text).toBe("Mine"), slow);
    expect(page.api.standing(key)).toEqual({ revision: 3, live: true });
    await says("Draft saved");
  });
});
