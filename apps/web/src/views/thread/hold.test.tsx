// The thread page holding still while the operator writes: messages after the
// draft's point wait behind an offer, and showing them moves the point.
import { type Message, type ThreadDraft, threadDraft } from "@wayfarerlabs/agention-api";
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ask,
  failure,
  message,
  operatorMessage,
  type Reply,
  renderAt,
  threadSummary,
} from "../../test-support.tsx";
import type { DraftHolder } from "../../drafts/holder.ts";
import { useHold } from "./hold.ts";
import {
  path,
  range,
  shownMessages,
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
  expect(page.api.unhandled).toEqual([]);
});

const reply = (fields: Partial<ThreadDraft> = {}): ThreadDraft => ({
  text: "Half a reply",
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

// log is a thread of numbered messages from the agent, read through read.
const log = (last: number, read = last): State => ({
  thread: threadSummary({ last_seq: last, unread: last - read }),
  messages: range(1, last).map((seq) => message(seq, { text: `Message ${seq}` })),
});

// arrive lands numbered messages from the agent, which the next refresh
// loads.
function arrive(state: State, ...seqs: number[]) {
  const last = seqs.at(-1) ?? state.thread.last_seq;
  state.thread = { ...state.thread, last_seq: last, unread: state.thread.unread + seqs.length };
  state.messages = [
    ...state.messages,
    ...seqs.map((seq) => message(seq, { text: `Message ${seq}` })),
  ];
  fireEvent.focus(window);
}

const offer = (count: number) =>
  screen.findByRole("button", {
    name: count === 1 ? "Show 1 new message" : `Show ${count} new messages`,
  });

// The point the server's draft was last saved at.
const savedBasis = () => (page.api.drafts.get("t.41")?.draft as ThreadDraft | undefined)?.basis;

// repliedEarly is a thread of 150 messages whose message 10's ask was
// replaced by message 150, and whose message 20's ask is open.
function repliedEarly(): State {
  const state = log(150);
  state.messages[9] = message(10, {
    text: "Message 10",
    asks: [ask({ open: false })],
    live: false,
    replaced_by: 150,
  });
  state.messages[19] = message(20, {
    text: "Message 20",
    asks: [ask({ number: 2, question: "And the cache?" })],
  });
  state.messages[149] = message(150, { text: "Message 150", replaces: 10 });
  return state;
}

// answering gives an ask's first answer to pick, which its card offers only
// while the ask is open as the page shows it.
const answering = (number: number) =>
  screen.queryByRole("region", { name: new RegExp(`^Ask ${number}\\b`) })?.querySelector("input") ??
  null;

describe("a thread with a draft", () => {
  it("holds messages that arrive while the operator writes behind an offer, and shows them when asked", async () => {
    const state = await page.open(log(1));
    fireEvent.change(textBox(), { target: { value: "Thinking" } });
    arrive(state, 2, 3);
    await offer(2);
    expect(shownMessages()).toEqual([1]);
    fireEvent.click(await offer(2));
    await waitFor(() => expect(shownMessages()).toEqual([1, 2, 3]));
    expect(screen.queryByRole("button", { name: /^Show \d+ new message/ })).toBeNull();
    await waitFor(() => expect(savedBasis()).toBe(3));
  });

  it("keeps the operator's own message in view once it lands, with words typed during its send", async () => {
    const state = await page.open(log(1));
    let land = () => {};
    page.api.on(
      "POST",
      `${path}/messages`,
      () =>
        new Promise<Reply>((resolve) => {
          land = () => {
            state.thread = { ...state.thread, last_seq: 2, message_count: 2, unread: 0 };
            state.messages = [...state.messages, operatorMessage(2, { text: "First." })];
            resolve(written(2));
          };
        }),
    );
    fireEvent.change(textBox(), { target: { value: "First." } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/ }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.change(textBox(), { target: { value: "First. And second." } });
    land();
    await within(screen.getByRole("region", { name: "Reply" })).findByRole("status");
    expect(textBox().value).toBe("First. And second.");
    fireEvent.focus(window);
    const own = () => screen.queryByRole("article", { name: /^Message 2 by/ });
    await waitFor(() => expect(own()).not.toBeNull());
    // The server's read of the draft confirms what the send left.
    await waitFor(() => expect(savedBasis()).toBe(2));
    fireEvent.focus(window);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(own()).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Show \d+ new message/ })).toBeNull();
  });

  it("holds what arrived while the operator was away, from the point its draft was written against", async () => {
    page.api.keepDraft("t.41", reply({ basis: 1 }));
    await page.open(log(3));
    await offer(2);
    expect(shownMessages()).toEqual([1]);
    expect(textBox().value).toBe("Half a reply");
  });

  it("shows new messages as they arrive with no draft", async () => {
    const state = await page.open(log(1));
    arrive(state, 2);
    await waitFor(() => expect(shownMessages()).toEqual([1, 2]));
  });

  it("keeps messages behind the offer once the draft empties, and follows the latest once shown", async () => {
    const state = await page.open(log(1));
    fireEvent.change(textBox(), { target: { value: "Thinking" } });
    arrive(state, 2);
    await offer(1);
    fireEvent.change(textBox(), { target: { value: "" } });
    await offer(1);
    expect(shownMessages()).toEqual([1]);
    fireEvent.click(await offer(1));
    await waitFor(() => expect(shownMessages()).toEqual([1, 2]));
    arrive(state, 3);
    await waitFor(() => expect(shownMessages()).toEqual([1, 2, 3]));
  });

  it("holds again from a draft another device saved at an earlier point", async () => {
    await page.open(log(3));
    expect(shownMessages()).toEqual([1, 2, 3]);
    page.api.keepDraft("t.41", reply({ basis: 1 }));
    fireEvent.focus(window);
    await offer(2);
    expect(shownMessages()).toEqual([1]);
  });

  it("moves focus to the offer for an address naming a message that waits", async () => {
    page.api.keepDraft("t.41", reply({ basis: 1 }));
    page.serve(log(3));
    renderAt(`${path}.3`);
    const button = await offer(2);
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(shownMessages()).toEqual([1]);
    // Shown, the message the address names takes focus.
    fireEvent.click(button);
    await waitFor(() => expect(document.activeElement?.id).toBe("message-3"));
  });

  it("forgets the address's message once a draft loaded from elsewhere moves the point past it, focusing what a later Show shows", async () => {
    page.api.keepDraft("t.41", reply({ basis: 1 }));
    const state = page.serve(log(3));
    renderAt(`${path}.3`);
    const first = await offer(2);
    await waitFor(() => expect(document.activeElement).toBe(first));
    page.api.keepDraft("t.41", reply({ basis: 3, text: "Written on the phone" }));
    fireEvent.focus(window);
    fireEvent.click(await screen.findByRole("button", { name: "Load it" }));
    await waitFor(() => expect(shownMessages()).toEqual([1, 2, 3]));
    arrive(state, 4);
    fireEvent.click(await offer(1));
    await waitFor(() => expect(document.activeElement?.id).toBe("message-4"));
  });

  it("waits to show until it holds every message after the point, not just a tail reaching the latest", async () => {
    const state = log(150, 100);
    state.messages[2] = message(3, { text: "Message 3", asks: [ask()], live: false });
    state.messages[4] = message(5, { text: "Message 5", replaces: 3, asks: [ask({ number: 2 })] });
    // The page opens with no draft on the first unread message's page, 101
    // to 150, and loads back to a point only once the test lets it.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.serve(state);
    page.api.on("GET", path, async (call) => {
      if (call.url.searchParams.get("after") === "0") {
        await held;
      }
      return page.threadReply(state, call);
    });
    renderAt(path);
    await screen.findByText("Message 150");
    // Another device's draft, written at message 3, picks on ask 1, which
    // message 5 since revised.
    page.api.keepDraft(
      "t.41",
      reply({
        basis: 3,
        staged: {
          kind: "answers",
          answers: [
            {
              ask: 1,
              seq: 3,
              labels: ["SQLite", "Postgres"],
              answer: { picks: [0], other: false, words: "", declined: false },
            },
          ],
        },
      }),
    );
    fireEvent.focus(window);
    const button = await offer(147);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("region", { name: "New messages" })).toBeNull();
    expect(savedBasis()).toBe(3);
    release();
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(button);
    // Showing says first that ask 1 was revised.
    await screen.findByRole("region", { name: "New messages" });
    expect(savedBasis()).toBe(3);
  });

  it("shows held messages that include a replaced one and archived ones the page folds", async () => {
    page.api.keepDraft("t.41", reply({ basis: 2 }));
    const state = log(6);
    // Message 4 was replaced by 5, and the operator archived through 4 on
    // another device, so 3 and 4 fold away once shown.
    state.messages[3] = message(4, { text: "Message 4", live: false });
    state.messages[4] = message(5, { text: "Message 5", replaces: 4 });
    state.archived = 4;
    await page.open(state);
    const button = await offer(4);
    expect(button.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(button);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Show \d+ new message/ })).toBeNull(),
    );
    await waitFor(() => expect(savedBasis()).toBe(6));
  });

  it("jumps nowhere past the point, nor counts what waits there", async () => {
    page.api.keepDraft("t.41", reply({ basis: 1 }));
    await page.open(log(3, 1));
    await offer(2);
    expect(screen.queryByRole("button", { name: /^Jump to/ })).toBeNull();
  });

  it("keeps the draft's point opened at an earlier address, and shows what arrives through the latest", async () => {
    page.api.keepDraft("t.41", reply({ basis: 100 }));
    const state = page.serve(log(120));
    renderAt(`${path}.5`);
    // The page opens at message 5 and holds the thread at the draft's point,
    // loading through the latest, rather than at the last message it loaded.
    await offer(20);
    expect(savedBasis()).toBe(100);
    arrive(state, 121);
    fireEvent.click(await offer(21));
    await waitFor(() => expect(shownMessages().at(-1)).toBe(121));
    await waitFor(() => expect(savedBasis()).toBe(121));
  });

  it("shows the thread at the point only once it holds every message after it", async () => {
    page.api.keepDraft("t.41", reply({ basis: 100 }));
    // Message 10's ask, replaced by 150 after the point, is live at it.
    const state = log(150);
    state.messages[9] = message(10, {
      text: "Message 10",
      asks: [ask()],
      live: false,
      replaced_by: 150,
    });
    state.messages[149] = message(150, { text: "Message 150", replaces: 10 });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.serve(state);
    // The page's opening loads, the thread's head and 5 to 54, answer at once;
    // the load through the latest waits.
    page.api.on("GET", path, async (call) => {
      if (Number(call.url.searchParams.get("limit")) > 50) {
        await held;
      }
      return page.threadReply(state, call);
    });
    renderAt(`${path}.5`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Until the page holds message 150, it shows nothing of the thread at
    // the point, so message 10 never shows replaced: the page still loads.
    expect(document.getElementById("message-10")).toBeNull();
    expect(screen.queryByRole("region", { name: "Reply" })).toBeNull();
    expect(screen.getByText("Loading…")).toBeTruthy();
    release();
    await offer(50);
    const card = screen.getByRole("region", { name: /^Ask 1\b/ });
    expect(card.closest("#message-10")).not.toBeNull();
  });

  it("keeps the thread as it showed it when writing starts before the rest loads, until shown", async () => {
    const state = repliedEarly();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.serve(state);
    // With no draft, the page opens at message 5 on 5 to 54 at once; the load
    // through the latest that writing starts waits.
    page.api.on("GET", path, async (call) => {
      if (Number(call.url.searchParams.get("limit")) > 50) {
        await held;
      }
      return page.threadReply(state, call);
    });
    renderAt(`${path}.5`);
    await screen.findByText("Message 54");
    expect(answering(1)).toBeNull();
    expect(answering(2)).not.toBeNull();
    fireEvent.change(textBox(), { target: { value: "Half a reply" } });
    // Message 151 replaces message 20 after writing started.
    state.messages[19] = { ...(state.messages[19] as Message), live: false, replaced_by: 151 };
    state.messages.push(message(151, { text: "Message 151", replaces: 20 }));
    state.thread = { ...state.thread, last_seq: 151 };
    release();
    const button = await offer(97);
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
    // The rest has loaded, and both messages stay as the page showed them.
    expect(answering(1)).toBeNull();
    expect(answering(2)).not.toBeNull();
    expect(shownMessages().at(-1)).toBe(54);
    fireEvent.click(button);
    await waitFor(() => expect(shownMessages().at(-1)).toBe(151));
    expect(answering(1)).toBeNull();
    expect(answering(2)).toBeNull();
  });

  it("keeps the thread as the writing page showed it, opened again once its draft is saved", async () => {
    page.serve(repliedEarly());
    renderAt(`${path}.5`);
    await screen.findByText("Message 54");
    fireEvent.change(textBox(), { target: { value: "Half a reply" } });
    await offer(96);
    await waitFor(() => expect(savedBasis()).toBe(54));
    // The page opens again, as after a reload, on the draft it saved.
    cleanup();
    renderAt(`${path}.5`);
    const button = await offer(96);
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
    expect(shownMessages().at(-1)).toBe(54);
    expect(answering(1)).toBeNull();
    expect(answering(2)).not.toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(shownMessages().at(-1)).toBe(150));
    expect(answering(1)).toBeNull();
    // Showing moves the draft to the newest message, which the page now
    // holds all that follows, so it is as of no later time.
    await waitFor(() => expect(savedBasis()).toBe(150));
    expect(page.api.drafts.get("t.41")?.draft).not.toHaveProperty("basis_as_of");
  });

  it("shows the thread as another device's draft was written, as of when, once it loads it", async () => {
    await page.open(repliedEarly());
    expect(answering(1)).toBeNull();
    // Another device wrote against message 54, on a page whose messages
    // stood as at message 150, which had replaced message 10.
    page.api.keepDraft("t.41", reply({ basis: 54, basis_as_of: 150 }));
    fireEvent.focus(window);
    const button = await offer(96);
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
    expect(shownMessages().at(-1)).toBe(54);
    expect(answering(1)).toBeNull();
    expect(answering(2)).not.toBeNull();
  });

  it("keeps the messages it shows while a refused send names ones it has not loaded", async () => {
    const state = await page.open(log(2));
    fireEvent.change(textBox(), { target: { value: "Go ahead." } });
    // The refusal names messages 3 and 4, which the page loads only once
    // the server lists them.
    page.api.on("POST", `${path}/messages`, () =>
      failure("stale", "other messages landed after the latest one you saw", {
        missed: [message(3), message(4)],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("alert");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(shownMessages()).toEqual([1, 2]);
    arrive(state, 3, 4);
    fireEvent.focus(window);
    const button = await offer(2);
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
    expect(shownMessages()).toEqual([1, 2]);
  });

  it("jumps only to the asks open at the point, none after it", async () => {
    page.api.keepDraft("t.41", reply({ basis: 2 }));
    const state = log(3);
    state.messages[0] = message(1, { text: "Message 1", asks: [ask()] });
    state.messages[2] = message(3, { text: "Message 3", asks: [ask({ number: 2 })] });
    state.thread = {
      ...state.thread,
      open_asks: {
        asks: [
          { number: 2, seq: 3 },
          { number: 1, seq: 1 },
        ],
        count: 2,
        blocking: true,
        overdue: false,
        earliest: { number: 1, seq: 1 },
      },
    };
    await page.open(state);
    await offer(1);
    // Ask 1 is the one stop, so the jump comes back to it rather than going
    // on to ask 2, which waits.
    for (let press = 0; press < 2; press += 1) {
      fireEvent.click(screen.getByRole("button", { name: /^Jump to open ask/ }));
      await waitFor(() => expect(document.activeElement?.id).toBe("ask-1"));
      (document.activeElement as HTMLElement).blur();
    }
  });

  it("archives all through the point, waiting only on an ask open at or before it", async () => {
    page.api.keepDraft("t.41", reply({ basis: 1 }));
    const state = log(2);
    state.messages[1] = message(2, { text: "Message 2", asks: [ask()] });
    state.thread = {
      ...state.thread,
      open_asks: {
        asks: [{ number: 1, seq: 2 }],
        count: 1,
        blocking: true,
        overdue: false,
        earliest: { number: 1, seq: 2 },
      },
    };
    await page.open(state);
    await offer(1);
    const bar = screen.getByRole("region", { name: "Thread actions" });
    fireEvent.click(within(bar).getByRole("button", { name: "Archive all" }));
    await waitFor(() => expect(page.archives().map((call) => call.body)).toEqual([{ through: 1 }]));
  });
});

describe("the draft's point and time", () => {
  // holding holds a draft as far as useHold reads and changes it, keeping
  // every draft it held.
  function holding(draft: ThreadDraft) {
    const held = { draft, all: [draft] };
    const holder = {
      change: (next: (current: ThreadDraft) => ThreadDraft) => {
        held.draft = next(held.draft);
        held.all.push(held.draft);
      },
      listen: () => () => {},
      snapshot: () => ({ draft: held.draft }),
    } as unknown as DraftHolder<ThreadDraft>;
    return { held, holder };
  }

  it.each([
    ["adds the time to a draft left at the point without one", undefined, 150],
    ["replaces the time a draft left at the point held", 150, 151],
  ])("%s, as writing starts on part of the thread", (_, before, last) => {
    // A draft emptied at message 54, which the operator writes in again on
    // a page holding 5 to 54 of a thread whose latest is last.
    const left = reply({
      text: "",
      basis: 54,
      ...(before === undefined ? {} : { basis_as_of: before }),
    });
    const { held, holder } = holding(left);
    const fixed = {
      loaded: range(5, 54).map((seq) => message(seq)),
      last,
      shown: 54,
      holder,
      recording: false,
      span: () => {},
    };
    const { rerender } = renderHook((draft: ThreadDraft) => useHold({ ...fixed, draft }), {
      initialProps: left,
    });
    held.draft = { ...left, text: "Half a reply" };
    rerender(held.draft);
    expect(held.draft).toMatchObject({ basis: 54, basis_as_of: last });
  });

  it("shows what arrived at a basis as of no later time, never holding one at or before it", () => {
    const opened = reply({ basis: 54, basis_as_of: 150 });
    const { held, holder } = holding(opened);
    const { result } = renderHook(() =>
      useHold({
        loaded: range(5, 150).map((seq) => message(seq)),
        last: 150,
        shown: 150,
        draft: opened,
        holder,
        recording: false,
        span: () => {},
      }),
    );
    act(() => result.current.show());
    expect(held.draft.basis).toBe(150);
    expect(held.draft).not.toHaveProperty("basis_as_of");
    expect(held.all.filter((draft) => !threadDraft.safeParse(draft).success)).toEqual([]);
  });
});
