// The Send strip: while an answer waits and the composer's Send row is off
// screen, it, and an ask's field's Send shortcut, offer to send in place,
// stating how far the operator has read and staying whatever After sending
// says, while the composer's own Send reads the thread through its message
// and goes as After sending says; and its Edit message opens the composer's
// boxes, on the same draft, in a sheet.
import type { ThreadDraft } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hide, rootMargin, show } from "../../test-screen.ts";
import {
  answerTo,
  ask,
  message,
  operatorMessage,
  failure,
  renderAt,
  threadAnswer,
  threadSummary,
} from "../../test-support.tsx";
import { navigate } from "../../router.tsx";
import { archiveAfterSendingChoice } from "./AfterSending.tsx";
import { finishedChoice, moveOnChoice } from "./finishing.ts";
import {
  option,
  path,
  range,
  sendRow,
  sendStrip,
  type State,
  textBox,
  ThreadPageTest,
  written,
} from "./thread-test-support.tsx";

let page: ThreadPageTest;

beforeEach(() => {
  page = new ThreadPageTest();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  expect(page.api.unhandled).toEqual([]);
});

// A long thread whose message 2 asks ask 1, the operator having read message
// 1 alone: the messages after the ask are unread.
async function longThread(): Promise<State> {
  const state = await page.open({
    thread: threadSummary({
      last_seq: 5,
      unread: 4,
      open_asks: { asks: [{ number: 1, seq: 2 }], count: 1, blocking: true, overdue: false },
    }),
    messages: range(1, 5).map((seq) =>
      message(seq, { text: `Message ${seq}`, ...(seq === 2 ? { asks: [ask()] } : {}) }),
    ),
  });
  page.serveWrites(state);
  return state;
}

// keepsMovingOnAndArchiving has this device move on to the list and archive
// after sending, so a send that goes by After sending leaves the thread.
function keepsMovingOnAndArchiving(): void {
  window.localStorage.setItem(moveOnChoice, "true");
  window.localStorage.setItem(finishedChoice, "list");
  window.localStorage.setItem(archiveAfterSendingChoice, "true");
}

// holdWrites answers writes only once released, as landing at 6.
function holdWrites(): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  page.api.on("POST", `${path}/messages`, async () => {
    await held;
    return written(6);
  });
  return () => release();
}

const card = () => screen.getByRole("region", { name: /^Ask 1\b/ });
const answer = () => fireEvent.click(within(card()).getByRole("radio", { name: /^SQLite/ }));
const strip = () => {
  const shown = sendStrip();
  expect(shown).not.toBeNull();
  return within(shown as HTMLElement);
};
const stripSend = () => strip().getByRole<HTMLButtonElement>("button", { name: "Send answers" });
const editMessage = () => strip().getByRole<HTMLButtonElement>("button", { name: "Edit message" });
const sheet = () => screen.queryByRole("dialog", { name: "Reply" });
const openSheet = async () => {
  fireEvent.click(await waitFor(() => editMessage()));
  return within(await waitFor(() => sheet() as HTMLElement));
};
const reply = () => within(screen.getByRole("region", { name: "Reply" }));
const stays = () => {
  expect(page.archives()).toEqual([]);
  expect(window.location.pathname).toBe(path);
};

describe("the Send strip", () => {
  it("shows while an answer waits and the composer's Send row is off screen, and only then", async () => {
    await longThread();
    expect(sendStrip()).toBeNull();
    answer();
    await waitFor(() => expect(sendStrip()).not.toBeNull());
    // The composer's own Send on screen, it stands aside.
    show(sendRow());
    await waitFor(() => expect(sendStrip()).toBeNull());
    hide(sendRow());
    await waitFor(() => expect(sendStrip()).not.toBeNull());
    // Nothing waiting, nothing shows.
    fireEvent.click(within(card()).getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(sendStrip()).toBeNull());
  });

  it("sends the answer and what the composer holds in place, stating how far the operator has read and staying, whatever After sending says", async () => {
    keepsMovingOnAndArchiving();
    await longThread();
    fireEvent.change(textBox(), { target: { value: "One file will do." } });
    answer();
    await waitFor(() => expect(stripSend().disabled).toBe(false));
    fireEvent.click(stripSend());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({
      text: "One file will do.",
      answers: [{ ask: 1, picks: [0] }],
      seen_through: 5,
      read_through: 1,
    });
    // It says what it sent where the operator is, then leaves focus on the
    // card answered rather than lost with the strip's buttons.
    await waitFor(() => expect(strip().getByRole("status").textContent).not.toBe(""));
    expect(strip().queryByRole("button")).toBeNull();
    stays();
    expect(document.activeElement?.id).toBe("ask-1");
  });

  it("leaves the composer's own Send as it was: reading through the message and going as After sending says", async () => {
    keepsMovingOnAndArchiving();
    await longThread();
    show(sendRow());
    answer();
    fireEvent.click(reply().getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).not.toHaveProperty("read_through");
    await waitFor(() => expect(page.archives()).toHaveLength(1));
  });

  it("holds back no way off the page while a send in place is on its way, and Edit message waits for it", async () => {
    keepsMovingOnAndArchiving();
    await longThread();
    const release = holdWrites();
    answer();
    fireEvent.click(await waitFor(() => stripSend()));
    await waitFor(() => expect(editMessage().disabled).toBe(true));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Thread below" }).disabled).toBe(
      false,
    );
    release();
    await waitFor(() => expect(strip().queryByRole("button")).toBeNull());
    stays();
  });

  it.each([
    ["shows, in place, as the strip's Send", false],
    ["is hidden, the composer's Send on screen, as that Send", true],
  ])("sends from an ask's field by Ctrl+Enter while the strip %s", async (_, composerOnScreen) => {
    keepsMovingOnAndArchiving();
    await longThread();
    if (composerOnScreen) {
      show(sendRow());
    }
    answer();
    const notes = within(card()).getByRole("textbox", { name: "Notes" });
    await waitFor(() => expect(sendStrip() === null).toBe(composerOnScreen));
    notes.focus();
    fireEvent.keyDown(notes, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    if (composerOnScreen) {
      expect(page.bodies()[0]).not.toHaveProperty("read_through");
      await waitFor(() => expect(page.archives()).toHaveLength(1));
      return;
    }
    expect(page.bodies()[0]).toMatchObject({ read_through: 1 });
    await waitFor(() => expect(document.activeElement?.id).toBe("ask-1"));
    stays();
  });

  it("lands after the operator moved on to another thread leaving that thread's focus alone", async () => {
    await longThread();
    const release = holdWrites();
    answer();
    fireEvent.click(await waitFor(() => stripSend()));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    // Thread 2 has an ask 1 of its own.
    page.api.on("GET", "/t/2", {
      body: threadAnswer(threadSummary({ id: 2, title: "The next one" }), [
        message(1, { asks: [ask()] }),
      ]),
    });
    act(() => navigate("/t/2"));
    await screen.findByRole("heading", { level: 1, name: /The next one/ });
    await screen.findByRole("region", { name: /^Ask 1\b/ });
    (document.activeElement as HTMLElement | null)?.blur();
    release();
    // Long enough for the send to land and settle its draft.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(document.activeElement).toBe(document.body);
  });

  it("is reached from an ask by its shortcut, a, which moves focus to its Send", async () => {
    await longThread();
    answer();
    await waitFor(() => expect(sendStrip()).not.toBeNull());
    card().focus();
    fireEvent.keyDown(card(), { key: "a" });
    expect(document.activeElement).toBe(stripSend());
  });

  it("is reached by a at Edit message while its Send waits", async () => {
    await longThread();
    // Other with no words yet is no answer to send.
    fireEvent.click(within(card()).getByRole("radio", { name: /^Other/ }));
    await waitFor(() => expect(stripSend().disabled).toBe(true));
    card().focus();
    fireEvent.keyDown(card(), { key: "a" });
    expect(document.activeElement).toBe(editMessage());
  });

  it("sends a change of answers in place, replacing the message that carried them", async () => {
    const sqlite = { picks: [0], labels: ["SQLite"] };
    const state = await page.openWith([
      message(1, { asks: [ask({ open: false, answer: { seq: 2, declined: false, ...sqlite } })] }),
      operatorMessage(2, { answers: [answerTo(sqlite)] }),
      message(3, { text: "Later." }),
    ]);
    page.serveWrites(state);
    fireEvent.click(option(2, "Change answer"));
    await waitFor(() =>
      expect(within(card()).getByRole<HTMLInputElement>("radio", { name: /^SQLite/ }).checked).toBe(
        true,
      ),
    );
    fireEvent.click(within(card()).getByRole("radio", { name: /^Postgres/ }));
    fireEvent.click(await waitFor(() => stripSend()));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({
      answers: [{ ask: 1, picks: [1] }],
      replaces: 2,
      read_through: 3,
    });
  });

  it("measures the strip the composer gives after it opens afresh on another draft", async () => {
    // Each element observed, with what to tell when it changes size.
    const observed = new Map<Element, () => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        readonly #changed: () => void;
        constructor(changed: () => void) {
          this.#changed = changed;
        }
        observe(element: Element) {
          observed.set(element, this.#changed);
        }
        disconnect() {
          for (const [element, changed] of observed) {
            if (changed === this.#changed) {
              observed.delete(element);
            }
          }
        }
      },
    );
    await longThread();
    // Discarding a draft opens the composer afresh, with a strip of its own.
    fireEvent.change(textBox(), { target: { value: "Gone soon." } });
    fireEvent.click(reply().getByRole("button", { name: "Discard draft" }));
    fireEvent.click(reply().getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(textBox().value).toBe(""));
    answer();
    const shown = await waitFor(() => sendStrip() as HTMLElement);
    // It floats above the bar, 60 pixels up from the screen's foot.
    shown.getBoundingClientRect = () =>
      new DOMRect(0, document.documentElement.clientHeight - 60, 300, 60);
    act(() => observed.get(shown)?.());
    await waitFor(() => expect(rootMargin()).toBe("-0px 0px -60px 0px"));
  });
});

describe("the strip's Edit message", () => {
  it("opens the composer's boxes in a sheet on the same draft, keeping it as it closes, and sends from there in place", async () => {
    keepsMovingOnAndArchiving();
    await longThread();
    fireEvent.change(textBox(), { target: { value: "Written below." } });
    answer();
    const opened = await openSheet();
    const box = opened.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Additional information",
    });
    expect(box.value).toBe("Written below.");
    fireEvent.change(box, { target: { value: "Written in the sheet." } });
    // Closing it keeps the draft, which the composer shows again.
    fireEvent.click(opened.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(sheet()).toBeNull());
    expect(textBox().value).toBe("Written in the sheet.");

    const again = await openSheet();
    fireEvent.click(again.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({
      text: "Written in the sheet.",
      answers: [{ ask: 1, picks: [0] }],
      read_through: 1,
    });
    await waitFor(() => expect(sheet()).toBeNull());
    expect(document.activeElement?.id).toBe("ask-1");
    stays();
  });

  it("keeps what the git control's field holds as the boxes move into the sheet", async () => {
    await longThread();
    fireEvent.click(reply().getByRole("button", { name: "Add pull requests and branches" }));
    fireEvent.change(reply().getByRole("textbox", { name: "Pull request or branch" }), {
      target: { value: "acme/agention#1" },
    });
    answer();
    const opened = await openSheet();
    expect(
      opened.getByRole<HTMLInputElement>("textbox", { name: "Pull request or branch" }).value,
    ).toBe("acme/agention#1");
  });

  it("closes with focus on the message box once the last answer goes in it, the strip gone", async () => {
    await longThread();
    answer();
    const opened = await openSheet();
    fireEvent.click(opened.getByRole("button", { name: "Remove the answer to ask 1" }));
    await waitFor(() => expect(sendStrip()).toBeNull());
    fireEvent.click(opened.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(sheet()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(textBox()));
  });

  it("refused for an answer's own words, closes and moves focus to their field on the card, which says why", async () => {
    await longThread();
    answer();
    const notes = within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Behind a pool." } });
    page.api.on(
      "POST",
      `${path}/messages`,
      failure("invalid_input", "must be at most 4000 characters", { field: "answers.0.text" }),
    );
    const opened = await openSheet();
    fireEvent.click(opened.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sheet()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(notes));
    expect(notes.getAttribute("aria-invalid")).toBe("true");
  });

  it("refused for messages that arrived, closes and moves focus to the strip's offer of them", async () => {
    const state = await longThread();
    answer();
    const opened = await openSheet();
    state.messages = [...state.messages, message(6, { text: "Arrived meanwhile." })];
    state.thread = { ...state.thread, last_seq: 6, message_count: 6, unread: 5 };
    fireEvent.click(opened.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sheet()).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        strip().getByRole("button", { name: "Show 1 new message" }),
      ),
    );
  });
});

describe("what a send in place states as seen", () => {
  // A thread of last messages whose message 2 asks ask 1.
  const asking = (last: number): State => ({
    thread: threadSummary({
      last_seq: last,
      unread: last,
      open_asks: { asks: [{ number: 1, seq: 2 }], count: 1, blocking: true, overdue: false },
    }),
    messages: range(1, last).map((seq) =>
      message(seq, { text: `Message ${seq}`, ...(seq === 2 ? { asks: [ask()] } : {}) }),
    ),
  });

  it("is the thread's latest as writing started on a page short of it, so what arrived since refuses it", async () => {
    // Opened at the ask, the page loads 50 messages from it, short of the
    // thread's 60.
    const state = page.serve(asking(60));
    page.serveWrites(state);
    renderAt(`${path}.2`);
    await screen.findByRole("region", { name: /^Ask 1\b/ });
    answer();
    await waitFor(() => expect(sendStrip()).not.toBeNull());
    // The agent writes again, and the page learns of it.
    state.messages = [...state.messages, message(61, { text: "Arrived meanwhile." })];
    state.thread = { ...state.thread, last_seq: 61, message_count: 61, unread: 61 };
    fireEvent.focus(window);
    await screen.findByRole("button", { name: "Show 10 new messages" });
    fireEvent.click(stripSend());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ seen_through: 60 });
    await waitFor(() => expect(strip().getByRole("alert")).toBeTruthy());
  });

  it("is the time a draft from elsewhere was written as of", async () => {
    const draft: ThreadDraft = {
      text: "Half a reply",
      detail: "",
      details_open: false,
      settles: false,
      basis: 3,
      basis_as_of: 6,
      files: [],
      pull_requests: [],
      branches: [],
      waiting: [],
    };
    page.api.keepDraft("t.41", draft);
    // Two messages arrived after the time the draft was written as of.
    page.serveWrites(await page.open(asking(8)));
    answer();
    fireEvent.click(await waitFor(() => stripSend()));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ seen_through: 6 });
  });
});

describe("a send in place refused for messages that arrived", () => {
  it("keeps the draft and offers them in the strip, where it was sent from", async () => {
    const state = await longThread();
    answer();
    // The agent writes again before the send goes.
    state.messages = [...state.messages, message(6, { text: "Arrived meanwhile." })];
    state.thread = { ...state.thread, last_seq: 6, message_count: 6, unread: 5 };
    fireEvent.click(await waitFor(() => stripSend()));
    await waitFor(() => expect(strip().getByRole("alert")).toBeTruthy());
    strip().getByRole("button", { name: "Show 1 new message" });
    expect(reply().queryByRole("alert")).toBeNull();
    expect(within(card()).getByRole<HTMLInputElement>("radio", { name: /^SQLite/ }).checked).toBe(
      true,
    );
  });
});
