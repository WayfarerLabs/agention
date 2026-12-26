import {
  type Message,
  maxAnswers,
  maxMessageDetail,
  maxMessageText,
} from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiFailure, describeFailure } from "../../api.ts";
import { otherLabel, quoted } from "../../format.tsx";
import { foldAllUnder } from "../../device.ts";
import { listViewOf, navigate, showList } from "../../router.tsx";
import { groupFoldKey } from "../list/group-headers.ts";
import {
  type Ask,
  answerTo,
  ask,
  csrf,
  failure,
  fileDrag,
  message,
  operatorMessage,
  type Reply,
  renderAt,
  threadAnswer,
  threadSummary,
} from "../../test-support.tsx";
import { show } from "../../test-screen.ts";
import { archiveAfterSendingChoice } from "./AfterSending.tsx";
import { finishedChoice, moveOnChoice } from "./finishing.ts";
import { endOfList } from "./leaving.ts";
import {
  actionsPath,
  archiveAllName,
  detailsBox,
  detailsFold,
  openDetails,
  option,
  optionNames,
  path,
  range,
  sendRow,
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

// openAsks says which asks are open: each by its number, on the message of
// the same sequence unless given as [number, seq].
const openAsks = (...asks: (number | [number, number])[]) => ({
  open_asks: {
    asks: asks.map((each) =>
      typeof each === "number" ? { number: each, seq: each } : { number: each[0], seq: each[1] },
    ),
    count: asks.length,
    blocking: true,
    overdue: false,
  },
});

// card finds an ask's card by the number it leads with.
const card = (number = 1) => screen.getByRole("region", { name: new RegExp(`^Ask ${number}\\b`) });
// choice finds a suggested answer, or Other, on a card: a radio button where
// the ask allows one answer, a checkbox where it allows several.
const choice = (name: RegExp | string, number?: number) =>
  within(card(number)).getByRole<HTMLInputElement>(
    within(card(number)).queryAllByRole("checkbox").length > 0 ? "checkbox" : "radio",
    { name },
  );
const choices = (number?: number) => [
  ...within(card(number)).queryAllByRole<HTMLInputElement>("radio"),
  ...within(card(number)).queryAllByRole<HTMLInputElement>("checkbox"),
];
const sendButton = () =>
  within(screen.getByRole("region", { name: "Reply" })).getByRole<HTMLButtonElement>("button", {
    name: "Send",
  });
// The line above the box naming what Send carries besides the text.
const stagedLine = () => document.querySelector(".staged");
// The answers it names one by one, each with its own Remove.
const stagedAnswers = () => Array.from(document.querySelectorAll(".staged > li"));
// removeAnswer removes the answer to one ask from what Send carries.
const removeAnswer = (number: number) =>
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`\\bask ${number}$`) }));
// The hint that closes a card's answer group while its choices are
// unavailable, saying why.
const heldHint = (group: HTMLElement) =>
  group.querySelector<HTMLElement>(":scope > .hint:last-child");
const describedBy = (element: HTMLElement) =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter((id) => id !== "")
    .map((id) => document.getElementById(id));

// opening opens a thread whose message 1 asks ask 1, open to the operator.
function opening(overrides: Partial<Ask> = {}) {
  return page.openWith([message(1, { asks: [ask(overrides)] })], openAsks(1));
}

const three = {
  multiple: true,
  suggestions: [
    { label: "Fast", description: "" },
    { label: "Cheap", description: "" },
    { label: "Good", description: "" },
  ],
};

// The parts of a message the composer has no box for, which a replacement
// carries again.
const kept = {
  references: [{ label: "CI run", url: "https://ci.example.com/runs/7" }],
  pull_requests: [
    { repo: "acme/agention", number: 135, url: "https://github.com/acme/agention/pull/135" },
  ],
  branches: [{ repo: "acme/agention", branch: "feat/links" }],
};
const keptOf = (body: Record<string, unknown> | undefined) => ({
  references: body?.references,
  pull_requests: body?.pull_requests,
  branches: body?.branches,
});

// pressShow presses an offer's Show once it is available: after a refused
// send, the offer shows before the page has loaded what the refusal named,
// and Show waits for that load.
async function pressShow(button: HTMLElement): Promise<void> {
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
  fireEvent.click(button);
}

async function send(): Promise<Record<string, unknown> | undefined> {
  const before = page.writes().length;
  fireEvent.click(sendButton());
  await waitFor(() => expect(page.writes()).toHaveLength(before + 1));
  return page.bodies().at(-1);
}

describe("Send", () => {
  it("is unavailable until there is something to send, then sends the text", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", `${path}/messages`, written(2));
    expect(sendButton().disabled).toBe(true);
    fireEvent.change(textBox(), { target: { value: "  " } });
    expect(sendButton().disabled).toBe(true);
    fireEvent.change(textBox(), { target: { value: "Seen, thanks." } });
    expect(sendButton().disabled).toBe(false);
    expect(await send()).toEqual({
      text: "Seen, thanks.",
      request_id: expect.stringMatching(/^web-/),
      draft_revision: 0,
      seen_through: 1,
    });
    expect(page.writes()[0]?.headers["x-csrf-token"]).toBe(csrf);
    await screen.findByRole("status");
    expect(textBox().value).toBe("");
    expect(sendButton().disabled).toBe(true);
  });

  it("sends text without an answer while an ask is open, without asking to confirm", async () => {
    await opening();
    page.api.on("POST", `${path}/messages`, written(2));
    fireEvent.change(textBox(), { target: { value: "Looking into it." } });
    expect(await send()).toMatchObject({ text: "Looking into it." });
    expect(page.bodies()[0]).not.toHaveProperty("answers");
  });

  it("ties the server's refusal to the box when it names the text", async () => {
    await page.openWith([message(1)]);
    page.api.on(
      "POST",
      `${path}/messages`,
      failure("invalid_input", "must be at most 1000 characters", { field: "text" }),
    );
    fireEvent.change(textBox(), { target: { value: "x" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(textBox().getAttribute("aria-invalid")).toBe("true"));
    expect(describedBy(textBox()).some((hint) => hint?.classList.contains("field-error"))).toBe(
      true,
    );
  });

  it("labels the box apart while an answer is written beside it", async () => {
    await opening();
    const label = () => textBox().labels?.[0]?.textContent;
    const plain = label();
    fireEvent.click(choice(/^Postgres/));
    expect(label()).not.toBe(plain);
    removeAnswer(1);
    expect(label()).toBe(plain);
  });
});

describe("the Details box", () => {
  // saysWhy says whether a box is marked invalid, with why beside it.
  const saysWhy = (box: HTMLElement) =>
    box.getAttribute("aria-invalid") === "true" &&
    describedBy(box).some((hint) => hint?.classList.contains("field-error"));
  // Four bytes of UTF-8 and two UTF-16 code units each, but one code point.
  const astral = (n: number) => "\u{1F600}".repeat(n);

  it("folds under the message box until opened, and goes with the text as one message", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", `${path}/messages`, written(2));
    const fold = detailsFold() as HTMLButtonElement;
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(textBox().compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(fold);
    expect(document.activeElement).toBe(detailsBox());
    fireEvent.change(textBox(), { target: { value: "Go with SQLite." } });
    fireEvent.change(detailsBox(), { target: { value: "## Why\n\nOne file, no server." } });
    expect(await send()).toEqual({
      text: "Go with SQLite.",
      detail: "## Why\n\nOne file, no server.",
      request_id: expect.stringMatching(/^web-/),
      draft_revision: 0,
      seen_through: 1,
    });
    await screen.findByRole("status");
    // Sent, the draft empties and the box folds again.
    expect(textBox().value).toBe("");
    expect(detailsFold()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("sends no detail that is blank", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", `${path}/messages`, written(2));
    fireEvent.change(openDetails(), { target: { value: " \n " } });
    fireEvent.change(textBox(), { target: { value: "Seen." } });
    expect(await send()).not.toHaveProperty("detail");
  });

  it("cuts nothing typed into either box, and holds Send while one is over its bound, saying why there", async () => {
    await page.openWith([message(1)]);
    // Each box counts code points, as the server does.
    fireEvent.change(textBox(), { target: { value: astral(maxMessageText) } });
    expect(sendButton().disabled).toBe(false);
    expect(saysWhy(textBox())).toBe(false);
    const over = astral(maxMessageText + 1);
    fireEvent.change(textBox(), { target: { value: over } });
    expect(textBox().value).toBe(over);
    expect(sendButton().disabled).toBe(true);
    expect(saysWhy(textBox())).toBe(true);
    fireEvent.change(textBox(), { target: { value: "Summary." } });
    fireEvent.change(openDetails(), { target: { value: astral(maxMessageDetail) } });
    expect(sendButton().disabled).toBe(false);
    expect(saysWhy(detailsBox())).toBe(false);
    const overDetail = astral(maxMessageDetail + 1);
    fireEvent.change(detailsBox(), { target: { value: overDetail } });
    expect(detailsBox().value).toBe(overDetail);
    expect(sendButton().disabled).toBe(true);
    expect(saysWhy(detailsBox())).toBe(true);
    expect(saysWhy(textBox())).toBe(false);
    // Neither box sets a length the browser would cut typing or pasting at.
    expect([textBox().maxLength, detailsBox().maxLength]).toEqual([-1, -1]);
  });

  it.each([
    ["alone", () => page.openWith([message(1)])],
    [
      "beside an answer",
      async () => {
        await opening();
        fireEvent.click(choice(/^Postgres/));
      },
    ],
  ])("holds Send while it has detail but no text, %s, saying why there", async (_, start) => {
    await start();
    fireEvent.change(openDetails(), { target: { value: "At length." } });
    expect(sendButton().disabled).toBe(true);
    expect(saysWhy(detailsBox())).toBe(true);
    fireEvent.change(textBox(), { target: { value: " " } });
    expect(sendButton().disabled).toBe(true);
    fireEvent.change(textBox(), { target: { value: "In short." } });
    expect(sendButton().disabled).toBe(false);
    expect(saysWhy(detailsBox())).toBe(false);
  });

  it("ties the server's refusal to the box when it names the detail", async () => {
    await page.openWith([message(1)]);
    page.api.on(
      "POST",
      `${path}/messages`,
      failure("invalid_input", "must contain a character other than white space", {
        field: "detail",
      }),
    );
    fireEvent.change(textBox(), { target: { value: "x" } });
    fireEvent.change(openDetails(), { target: { value: "y" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(saysWhy(detailsBox())).toBe(true));
    expect(saysWhy(textBox())).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("answering on the card", () => {
  it("answers an ask that allows one with a radio button, the box's text going beside it", async () => {
    await opening();
    page.api.on("POST", `${path}/messages`, written(2));
    expect(within(card()).queryAllByRole("checkbox")).toEqual([]);
    fireEvent.click(choice(/^SQLite/));
    fireEvent.click(choice(/^Postgres/));
    expect(choice(/^Postgres/).checked).toBe(true);
    expect(choice(/^SQLite/).checked).toBe(false);
    expect(stagedLine()).not.toBeNull();
    expect(sendButton().disabled).toBe(false);
    fireEvent.change(textBox(), { target: { value: "Room to grow." } });
    expect(await send()).toEqual({
      text: "Room to grow.",
      answers: [{ ask: 1, picks: [1] }],
      request_id: expect.stringMatching(/^web-/),
      draft_revision: 0,
      seen_through: 1,
    });
    await within(screen.getByRole("region", { name: "Reply" })).findByRole("status");
    expect(stagedLine()).toBeNull();
  });

  it("sends notes beside the one pick, showing their field once something is chosen", async () => {
    await opening();
    page.api.on("POST", `${path}/messages`, written(2));
    const notes = () =>
      within(card()).queryByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    expect(notes()).toBeNull();
    choice(/^Postgres/).focus();
    fireEvent.click(choice(/^Postgres/));
    // Picking leaves focus on the choices, and the notes are optional.
    expect(document.activeElement).toBe(choice(/^Postgres/));
    expect(sendButton().disabled).toBe(false);
    fireEvent.change(notes() as HTMLTextAreaElement, { target: { value: "Behind a pool." } });
    expect(stagedLine()?.textContent).toContain(quoted(["Postgres"]));
    expect(stagedLine()?.textContent).not.toContain(otherLabel);
    fireEvent.blur(notes() as HTMLTextAreaElement);
    expect(notes()?.getAttribute("aria-invalid")).toBeNull();
    expect((await send())?.answers).toEqual([{ ask: 1, picks: [1], text: "Behind a pool." }]);
  });

  it("keeps the notes as the choice changes, Other needing them as the whole answer", async () => {
    await opening();
    page.api.on("POST", `${path}/messages`, written(2));
    const notes = () => within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.click(choice(/^SQLite/));
    fireEvent.change(notes(), { target: { value: "Small data." } });
    fireEvent.click(choice(/^Postgres/));
    expect(notes().value).toBe("Small data.");
    // Other takes the notes as the answer, moving to them to write.
    fireEvent.click(choice("Other"));
    expect(document.activeElement).toBe(notes());
    expect(notes().value).toBe("Small data.");
    expect(sendButton().disabled).toBe(false);
    // Without them, Other is an answer started but not complete, and says so
    // once the field is left; a pick needs none.
    fireEvent.change(notes(), { target: { value: " " } });
    expect(sendButton().disabled).toBe(true);
    fireEvent.blur(notes());
    expect(notes().getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(choice(/^SQLite/));
    expect(notes().getAttribute("aria-invalid")).toBeNull();
    expect(sendButton().disabled).toBe(false);
    fireEvent.click(choice("Other"));
    fireEvent.change(notes(), { target: { value: "Neither; files." } });
    expect((await send())?.answers).toEqual([{ ask: 1, text: "Neither; files." }]);
  });

  it("answers an ask that allows several with checkboxes, notes beside the picks and Other in their place", async () => {
    await opening(three);
    page.api.on("POST", `${path}/messages`, written(2));
    expect(within(card()).queryAllByRole("radio")).toEqual([]);
    const words = () => within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.click(choice("Good"));
    fireEvent.click(choice("Fast"));
    fireEvent.change(words(), { target: { value: "And reliable,\nabove all." } });
    expect(words().maxLength).toBe(4_000);
    // Other takes the place of the picks, and a pick the place of Other.
    fireEvent.click(choice("Other"));
    expect([choice("Fast"), choice("Good")].map((input) => input.checked)).toEqual([false, false]);
    fireEvent.click(choice("Cheap"));
    expect(choice("Other").checked).toBe(false);
    fireEvent.click(choice("Cheap"));
    fireEvent.click(choice("Good"));
    fireEvent.click(choice("Fast"));
    expect((await send())?.answers).toEqual([
      { ask: 1, picks: [0, 2], text: "And reliable,\nabove all." },
    ]);
    expect(page.bodies()[0]).not.toHaveProperty("text");
  });

  it("names what is staged in the card's terms: the picks with notes, Other, or an answer written", async () => {
    await opening(three);
    fireEvent.click(choice("Cheap"));
    fireEvent.change(within(card()).getByRole("textbox", { name: "Notes" }), {
      target: { value: "Quietly." },
    });
    expect(stagedLine()?.textContent).toContain(quoted(["Cheap"]));
    expect(stagedLine()?.textContent).not.toContain(otherLabel);
    fireEvent.click(choice("Other"));
    expect(stagedLine()?.textContent).toContain(otherLabel);
    expect(stagedLine()?.textContent).not.toContain(quoted(["Cheap"]));
    cleanup();
    page = new ThreadPageTest();
    await opening({ suggestions: [] });
    fireEvent.change(within(card()).getByRole("textbox"), { target: { value: "Sessions." } });
    expect(stagedLine()?.textContent).not.toContain(otherLabel);
  });

  it("says own words are missing only once their field is left without them", async () => {
    await opening();
    fireEvent.click(choice("Other"));
    const words = within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    // Choosing Other moves to its field, to write in.
    expect(document.activeElement).toBe(words);
    expect(words.getAttribute("aria-invalid")).toBeNull();
    fireEvent.blur(words);
    expect(words.getAttribute("aria-invalid")).toBe("true");
    expect(describedBy(words)[0]?.classList.contains("field-error")).toBe(true);
    fireEvent.change(words, { target: { value: "Files." } });
    expect(words.getAttribute("aria-invalid")).toBeNull();
    expect(sendButton().disabled).toBe(false);
  });

  it("keeps the notes in view when every choice is unchecked, staging nothing only once nothing is left", async () => {
    await opening(three);
    page.api.on("POST", `${path}/messages`, written(2));
    fireEvent.click(choice("Other"));
    const words = () => within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(words(), { target: { value: "Quietly." } });
    choice("Cheap").focus();
    fireEvent.click(choice("Other"));
    // Unchecking Other leaves focus where it was.
    expect(document.activeElement).toBe(choice("Cheap"));
    // Nothing is chosen, but the words are kept in view: the answer stays,
    // not yet sendable, and Clear can remove it.
    expect(words().value).toBe("Quietly.");
    expect(stagedLine()).not.toBeNull();
    expect(sendButton().disabled).toBe(true);
    expect(within(card()).getByRole("button", { name: "Clear" })).toBeTruthy();
    // Choosing again makes it whole, the words going beside the pick.
    fireEvent.click(choice("Cheap"));
    expect(sendButton().disabled).toBe(false);
    fireEvent.click(choice("Cheap"));
    // Emptying the words with nothing chosen stages nothing, and the field goes.
    fireEvent.change(words(), { target: { value: "" } });
    expect(stagedLine()).toBeNull();
    expect(within(card()).queryByRole("textbox", { name: "Notes" })).toBeNull();
    fireEvent.click(choice("Cheap"));
    fireEvent.change(words(), { target: { value: "Quietly." } });
    expect((await send())?.answers).toEqual([{ ask: 1, picks: [1], text: "Quietly." }]);
  });

  it("clears the card, own words included, when the answer is removed, and returns to the box", async () => {
    await opening(three);
    fireEvent.click(choice("Other"));
    fireEvent.change(within(card()).getByRole("textbox", { name: "Notes" }), {
      target: { value: "Quietly." },
    });
    removeAnswer(1);
    expect(stagedLine()).toBeNull();
    expect(document.activeElement).toBe(textBox());
    fireEvent.click(choice("Other"));
    expect(within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe(
      "",
    );
  });

  it("ties the server's refusal of the own words to their field", async () => {
    await opening();
    page.api.on(
      "POST",
      `${path}/messages`,
      failure("invalid_input", "must be at most 4000 characters", { field: "answers.0.text" }),
    );
    fireEvent.click(choice("Other"));
    const words = within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    fireEvent.change(words, { target: { value: "Files." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(words.getAttribute("aria-invalid")).toBe("true"));
    expect(describedBy(words)[0]?.classList.contains("field-error")).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops the refusal of own words once the answer it refused changes or goes", async () => {
    await page.openWith(
      [
        message(1, { asks: [ask({ multiple: true })] }),
        message(2, { asks: [ask({ number: 2, question: "And the cache?", suggestions: [] })] }),
      ],
      openAsks(1, 2),
    );
    page.api.on(
      "POST",
      `${path}/messages`,
      failure("invalid_input", "must not hold control characters", { field: "answers.0.text" }),
    );
    const words = () => within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" });
    const refuse = async () => {
      fireEvent.click(sendButton());
      await waitFor(() => expect(words().getAttribute("aria-invalid")).toBe("true"));
    };
    fireEvent.click(choice("Other"));
    fireEvent.change(words(), { target: { value: "Files." } });
    await refuse();
    // Choosing Other again is a new answer.
    fireEvent.click(choice("Other"));
    fireEvent.click(choice("Other"));
    expect(words().getAttribute("aria-invalid")).toBeNull();
    await refuse();
    // Removed, the refused answer takes its refusal with it.
    removeAnswer(1);
    const cache = within(card(2)).getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(cache, { target: { value: "Files." } });
    expect(cache.getAttribute("aria-invalid")).toBeNull();
  });

  it("answers in the operator's own words with Other, in place of a pick where one is allowed", async () => {
    await opening();
    page.api.on("POST", `${path}/messages`, written(2));
    fireEvent.click(choice(/^SQLite/));
    fireEvent.click(choice("Other"));
    expect(choice(/^SQLite/).checked).toBe(false);
    fireEvent.change(within(card()).getByRole("textbox", { name: "Notes" }), {
      target: { value: "Neither; use files." },
    });
    expect((await send())?.answers).toEqual([{ ask: 1, text: "Neither; use files." }]);
  });

  it("answers an ask without suggested answers in a text field alone", async () => {
    await opening({ suggestions: [] });
    page.api.on("POST", `${path}/messages`, written(2));
    expect(choices()).toEqual([]);
    const field = within(card()).getByRole("textbox");
    fireEvent.change(field, { target: { value: "Sessions only." } });
    expect(stagedLine()).not.toBeNull();
    fireEvent.change(field, { target: { value: "" } });
    expect(stagedLine()).toBeNull();
    fireEvent.change(field, { target: { value: " " } });
    expect(stagedLine()).not.toBeNull();
    expect(sendButton().disabled).toBe(true);
    fireEvent.blur(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(field, { target: { value: "Sessions only." } });
    expect((await send())?.answers).toEqual([{ ask: 1, text: "Sessions only." }]);
  });

  it("declines apart from the choices, setting them aside until undone", async () => {
    await opening();
    page.api.on("POST", `${path}/messages`, written(2));
    const decline = () => within(card()).getByRole("button", { name: "Decline to answer" });
    fireEvent.click(choice(/^SQLite/));
    fireEvent.click(decline());
    expect(choices()).toEqual([]);
    // Saying so, and moving focus to the control that undoes it.
    expect(within(card()).getByRole("status")).toBeTruthy();
    const undo = within(card()).getByRole("button", { name: "Undo" });
    expect(document.activeElement).toBe(undo);
    // Undo names what it undoes, so moving to it says so.
    expect(describedBy(undo)).toEqual([within(card()).getByRole("status")]);
    fireEvent.click(undo);
    expect(choice(/^SQLite/).checked).toBe(true);
    expect(document.activeElement).toBe(decline());
    fireEvent.click(decline());
    const body = await send();
    expect(body?.answers).toEqual([{ ask: 1, declined: true }]);
    expect(body).not.toHaveProperty("text");
  });

  it.each([
    ["a pick where the ask allows one", {}, () => fireEvent.click(choice(/^SQLite/))],
    [
      "picks and notes where it allows several",
      three,
      () => {
        fireEvent.click(choice("Fast"));
        fireEvent.change(within(card()).getByRole("textbox", { name: "Notes" }), {
          target: { value: "Quietly." },
        });
      },
    ],
    [
      "a decline",
      {},
      () => {
        fireEvent.click(choice(/^SQLite/));
        fireEvent.click(within(card()).getByRole("button", { name: "Decline to answer" }));
      },
    ],
  ])(
    "clears %s from the card as Remove does, moving focus to the card",
    async (_, shape, answer) => {
      await opening(shape);
      const clear = () => within(card()).queryByRole("button", { name: "Clear" });
      expect(clear()).toBeNull();
      answer();
      expect(stagedLine()).not.toBeNull();
      fireEvent.click(clear() as HTMLElement);
      expect(stagedLine()).toBeNull();
      expect(clear()).toBeNull();
      expect(document.activeElement).toBe(card());
      // The card is as it was before anything was chosen, own words included.
      expect(choices().length).toBeGreaterThan(0);
      expect(choices().some((input) => input.checked)).toBe(false);
      fireEvent.click(choice("Other"));
      expect(
        within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value,
      ).toBe("");
    },
  );

  it("clears one card, leaving the answers staged on the others", async () => {
    await page.openWith(
      [message(1, { asks: [ask(), ask({ number: 2, question: "And the cache?" })] })],
      openAsks([1, 1], [2, 1]),
    );
    fireEvent.click(choice(/^SQLite/, 1));
    fireEvent.click(choice(/^Postgres/, 2));
    fireEvent.click(within(card(1)).getByRole("button", { name: "Clear" }));
    expect(stagedAnswers()).toHaveLength(1);
    expect(stagedAnswers()[0]?.textContent).toContain("2");
    expect(choice(/^Postgres/, 2).checked).toBe(true);
  });

  it("holds answers on several asks' cards, sending them all with the text as one message", async () => {
    await page.openWith(
      [
        message(1, {
          asks: [ask(), ask({ number: 2, question: "And the cache?" })],
        }),
        message(2, { asks: [ask({ number: 3, question: "Where?", suggestions: [] })] }),
      ],
      openAsks([1, 1], [2, 1], 3),
    );
    page.api.on("POST", `${path}/messages`, written(3));
    fireEvent.change(within(card(3)).getByRole("textbox"), { target: { value: "Close by." } });
    fireEvent.click(choice(/^Postgres/, 1));
    fireEvent.click(within(card(2)).getByRole("button", { name: "Decline to answer" }));
    // Named one by one in ask number order, none holding another.
    expect(stagedAnswers().map((item) => item.textContent)).toEqual([
      expect.stringContaining("1"),
      expect.stringContaining("2"),
      expect.stringContaining("3"),
    ]);
    expect([...choices(1), ...choices(2)].every((input) => !input.disabled)).toBe(true);
    // Removing one clears its card and leaves the others.
    removeAnswer(2);
    expect(stagedAnswers()).toHaveLength(2);
    expect(choices(2).some((input) => input.checked)).toBe(false);
    expect(choices(2).length).toBeGreaterThan(0);
    expect(choice(/^Postgres/, 1).checked).toBe(true);
    fireEvent.change(textBox(), { target: { value: "Both decided." } });
    expect(await send()).toEqual({
      text: "Both decided.",
      answers: [
        { ask: 1, picks: [1] },
        { ask: 3, text: "Close by." },
      ],
      request_id: expect.stringMatching(/^web-/),
      draft_revision: 0,
      seen_through: 2,
    });
  });

  it("is unavailable to send while any answer staged is incomplete", async () => {
    await page.openWith(
      [message(1, { asks: [ask(), ask({ number: 2 })] })],
      openAsks([1, 1], [2, 1]),
    );
    fireEvent.click(choice(/^SQLite/, 1));
    fireEvent.click(choice("Other", 2));
    expect(sendButton().disabled).toBe(true);
    fireEvent.change(within(card(2)).getByRole("textbox", { name: "Notes" }), {
      target: { value: "Files." },
    });
    expect(sendButton().disabled).toBe(false);
  });

  it("holds the other cards once answers fill a message, until one is sent or removed", async () => {
    const numbers = range(1, maxAnswers + 1);
    await page.openWith(
      [message(1, { asks: numbers.map((number) => ask({ number })) })],
      openAsks(...numbers.map((number): [number, number] => [number, 1])),
    );
    for (const number of numbers.slice(0, -1)) {
      fireEvent.click(choice(/^SQLite/, number));
    }
    const last = maxAnswers + 1;
    const group = within(card(last)).getByRole("group");
    expect(choices(last).every((input) => input.disabled)).toBe(true);
    expect(describedBy(group)).toContain(heldHint(group));
    removeAnswer(1);
    expect(choices(last).every((input) => !input.disabled)).toBe(true);
    expect(heldHint(group)).toBeNull();
  });

  it("changes an answer, loading its pick, notes, text and detail, and sends it as a replacement", async () => {
    const answer = { declined: false, picks: [0], labels: ["SQLite"], text: "Also files." };
    await page.openWith([
      message(1, { asks: [ask({ open: false, answer: { seq: 2, ...answer } })] }),
      operatorMessage(2, {
        text: "Small data.",
        detail: "Under a gigabyte a year.",
        answers: [answerTo(answer)],
      }),
    ]);
    // An answered ask shows its answer, and takes no answer until it is changed.
    expect(within(card()).getByText("Also files.")).toBeTruthy();
    expect(choices()).toEqual([]);
    // The answers are changed from the message carrying them, which is not
    // edited as a plain message.
    expect(optionNames(1)).not.toContain("Change answer");
    expect(optionNames(2)).not.toContain("Edit");
    fireEvent.click(option(2, "Change answer"));
    await waitFor(() => expect(textBox().value).toBe("Small data."));
    expect(detailsBox().value).toBe("Under a gigabyte a year.");
    expect(choice(/^SQLite/).checked).toBe(true);
    // Words beside a pick are its notes, not Other.
    expect(choice("Other").checked).toBe(false);
    expect(within(card()).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe(
      "Also files.",
    );
    fireEvent.click(choice(/^Postgres/));
    page.api.on("POST", `${path}/messages`, written(3));
    expect(await send()).toMatchObject({
      text: "Small data.",
      detail: "Under a gigabyte a year.",
      answers: [{ ask: 1, picks: [1], text: "Also files." }],
      replaces: 2,
    });
    await waitFor(() => expect(textBox().value).toBe(""));
  });

  it("changes every answer a message carries at once, holding the other cards, and removes them whole", async () => {
    const sqlite = { picks: [0], labels: ["SQLite"] };
    await page.openWith(
      [
        message(1, {
          asks: [
            ask({ open: false, answer: { seq: 2, declined: false, ...sqlite } }),
            ask({ number: 2, open: false, answer: { seq: 2, declined: true } }),
          ],
        }),
        operatorMessage(2, {
          answers: [answerTo(sqlite), answerTo({ ask: 2, declined: true })],
        }),
        message(3, { asks: [ask({ number: 3 })] }),
      ],
      openAsks(3),
    );
    fireEvent.click(option(2, "Change answer"));
    await waitFor(() => expect(choice(/^SQLite/, 1).checked).toBe(true));
    // Focus moves to the first card turned back into choices, in an effect.
    await waitFor(() => expect(document.activeElement).toBe(card(1)));
    expect(within(card(2)).getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(choices(3).every((input) => input.disabled)).toBe(true);
    // The change goes whole: one Remove, and no answer removed apart, nor
    // cleared from its card.
    expect(stagedAnswers()).toEqual([]);
    expect(within(stagedLine() as HTMLElement).getAllByRole("button")).toHaveLength(1);
    for (const number of [1, 2]) {
      expect(within(card(number)).queryByRole("button", { name: "Clear" })).toBeNull();
    }
    fireEvent.click(within(card(2)).getByRole("button", { name: "Undo" }));
    fireEvent.click(choice(/^Postgres/, 2));
    page.api.on("POST", `${path}/messages`, written(4));
    expect(await send()).toMatchObject({
      answers: [
        { ask: 1, picks: [0] },
        { ask: 2, picks: [1] },
      ],
      replaces: 2,
    });
  });

  it("changes the answers to live asks only, the others staying with the message, and says so", async () => {
    const sqlite = { picks: [0], labels: ["SQLite"] };
    await page.openWith([
      message(1, { asks: [ask({ open: false, answer: { seq: 3, declined: false, ...sqlite } })] }),
      message(2, { live: false, replaced_by: 4, asks: [ask({ number: 2, open: false })] }),
      operatorMessage(3, {
        text: "Small data.",
        answers: [
          answerTo(sqlite),
          answerTo({ ask: 2, ask_seq: 2, declined: true, ask_live: false }),
        ],
      }),
      message(4, { replaces: 2, asks: [ask({ number: 3 })] }),
    ]);
    fireEvent.click(option(3, "Change answer"));
    await waitFor(() => expect(choice(/^SQLite/, 1).checked).toBe(true));
    expect(stagedLine()?.querySelector(".dropped")).not.toBeNull();
    fireEvent.click(choice(/^Postgres/, 1));
    page.api.on("POST", `${path}/messages`, written(5));
    const body = await send();
    expect(body).toMatchObject({
      text: "Small data.",
      answers: [{ ask: 1, picks: [1] }],
      replaces: 3,
    });
  });

  it("edits a message whose every answered ask died, as its text alone, which it needs", async () => {
    await page.openWith([
      message(1, { live: false, replaced_by: 3, asks: [ask({ open: false })] }),
      operatorMessage(2, {
        text: "Small data.",
        answers: [answerTo({ declined: true, ask_live: false })],
      }),
      message(3, { replaces: 1 }),
    ]);
    expect(optionNames(2)).not.toContain("Change answer");
    fireEvent.click(option(2, "Edit"));
    await waitFor(() => expect(textBox().value).toBe("Small data."));
    fireEvent.change(textBox(), { target: { value: " " } });
    expect(sendButton().disabled).toBe(true);
    fireEvent.change(textBox(), { target: { value: "Small data, after all." } });
    page.api.on("POST", `${path}/messages`, written(4));
    const body = await send();
    expect(body).toMatchObject({ text: "Small data, after all.", replaces: 2 });
    expect(body).not.toHaveProperty("answers");
  });

  it("keeps a changed answer staged with every choice taken back, unavailable to send until removed", async () => {
    const both = { declined: false, picks: [0, 1], labels: ["SQLite", "Postgres"] };
    await page.openWith([
      message(1, { asks: [ask({ multiple: true, open: false, answer: { seq: 2, ...both } })] }),
      operatorMessage(2, { text: "Both.", answers: [answerTo(both)] }),
    ]);
    fireEvent.click(option(2, "Change answer"));
    await waitFor(() => expect(textBox().value).toBe("Both."));
    fireEvent.click(choice(/^SQLite/));
    fireEvent.click(choice(/^Postgres/));
    expect(stagedLine()).not.toBeNull();
    expect(sendButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(stagedLine()).toBeNull();
    expect(textBox().value).toBe("");
    expect(option(2, "Change answer")).toHaveProperty("disabled", false);
  });

  it("keeps a changed answer staged with its own words cleared, unavailable to send", async () => {
    const answer = { declined: false, text: "Sessions only." };
    await page.openWith([
      message(1, { asks: [ask({ suggestions: [], open: false, answer: { seq: 2, ...answer } })] }),
      operatorMessage(2, { answers: [answerTo(answer)] }),
    ]);
    fireEvent.click(option(2, "Change answer"));
    const field = await within(card()).findByRole<HTMLTextAreaElement>("textbox");
    await waitFor(() => expect(field.value).toBe("Sessions only."));
    fireEvent.change(field, { target: { value: "" } });
    expect(stagedLine()).not.toBeNull();
    expect(sendButton().disabled).toBe(true);
    fireEvent.blur(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });
});

describe("editing", () => {
  const thread = () =>
    page.openWith([message(1), operatorMessage(2, { text: "Use SQLite." }), message(3)]);

  const edit = () => option(2, "Edit");

  it("stages a replacement of the operator's message with its text loaded", async () => {
    await thread();
    expect(optionNames(1)).not.toContain("Edit");
    fireEvent.click(edit());
    await waitFor(() => expect(textBox().value).toBe("Use SQLite."));
    expect(stagedLine()).not.toBeNull();
    fireEvent.change(textBox(), { target: { value: "Use SQLite for now." } });
    page.api.on("POST", `${path}/messages`, written(4));
    expect(await send()).toMatchObject({ text: "Use SQLite for now.", replaces: 2 });
    await waitFor(() => expect(textBox().value).toBe(""));
  });

  it("sends the references, pull requests and branches of the message it edits unchanged", async () => {
    await page.openWith([message(1), operatorMessage(2, { text: "Use SQLite.", ...kept })]);
    fireEvent.click(edit());
    await waitFor(() => expect(textBox().value).toBe("Use SQLite."));
    fireEvent.change(textBox(), { target: { value: "Use SQLite for now." } });
    page.api.on("POST", `${path}/messages`, written(3));
    const body = await send();
    expect(body).toMatchObject({ text: "Use SQLite for now.", replaces: 2 });
    expect(keptOf(body)).toEqual(kept);
  });

  it("sends the references, pull requests and branches of the message whose answers change unchanged", async () => {
    const sqlite = { picks: [0], labels: ["SQLite"] };
    await page.openWith([
      message(1, { asks: [ask({ open: false, answer: { seq: 2, declined: false, ...sqlite } })] }),
      operatorMessage(2, { text: "Small data.", answers: [answerTo(sqlite)], ...kept }),
    ]);
    fireEvent.click(option(2, "Change answer"));
    await waitFor(() => expect(choice(/^SQLite/).checked).toBe(true));
    fireEvent.click(choice(/^Postgres/));
    page.api.on("POST", `${path}/messages`, written(3));
    const body = await send();
    expect(body).toMatchObject({ answers: [{ ask: 1, picks: [1] }], replaces: 2 });
    expect(keptOf(body)).toEqual(kept);
  });

  it("never sends a replacement without text, which would retract the message", async () => {
    await thread();
    fireEvent.click(edit());
    await waitFor(() => expect(textBox().value).toBe("Use SQLite."));
    fireEvent.change(textBox(), { target: { value: " " } });
    expect(sendButton().disabled).toBe(true);
    fireEvent.click(sendButton());
    expect(page.writes()).toEqual([]);
  });

  it("is unavailable while the composer holds a draft, saying why", async () => {
    await thread();
    fireEvent.change(textBox(), { target: { value: "My draft." } });
    expect(edit()).toHaveProperty("disabled", true);
    expect(describedBy(edit())[0]).not.toBeNull();
    fireEvent.change(textBox(), { target: { value: "" } });
    expect(edit()).toHaveProperty("disabled", false);
    expect(edit().getAttribute("aria-describedby")).toBeNull();
    // Details alone are a draft too.
    fireEvent.change(openDetails(), { target: { value: "At length." } });
    expect(edit()).toHaveProperty("disabled", true);
  });

  it("loads the message's detail with its text, and sends the replacement with both", async () => {
    await page.openWith([
      message(1),
      operatorMessage(2, { text: "Use SQLite.", detail: "One file, no server." }),
      message(3),
    ]);
    expect(detailsFold()).not.toBeNull();
    fireEvent.click(edit());
    await waitFor(() => expect(textBox().value).toBe("Use SQLite."));
    expect(detailsBox().value).toBe("One file, no server.");
    fireEvent.change(detailsBox(), { target: { value: "One file." } });
    page.api.on("POST", `${path}/messages`, written(4));
    expect(await send()).toMatchObject({ text: "Use SQLite.", detail: "One file.", replaces: 2 });
    await waitFor(() => expect(textBox().value).toBe(""));
    expect(detailsFold()).not.toBeNull();
  });

  it("keeps the Details box, and focus in it, when the detail it loaded is emptied", async () => {
    await page.openWith([
      message(1),
      operatorMessage(2, { text: "Use SQLite.", detail: "One file, no server." }),
      message(3),
    ]);
    fireEvent.click(edit());
    await waitFor(() => expect(detailsBox().value).toBe("One file, no server."));
    const box = detailsBox();
    box.focus();
    fireEvent.change(box, { target: { value: "" } });
    expect(detailsBox()).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(detailsFold()).toBeNull();
  });

  it("sends a replacement without the detail emptied from its box, which drops it", async () => {
    await page.openWith([
      message(1),
      operatorMessage(2, { text: "Use SQLite.", detail: "One file, no server." }),
      message(3),
    ]);
    fireEvent.click(edit());
    await waitFor(() => expect(detailsBox().value).toBe("One file, no server."));
    fireEvent.change(detailsBox(), { target: { value: "" } });
    page.api.on("POST", `${path}/messages`, written(4));
    const body = await send();
    expect(body).toMatchObject({ text: "Use SQLite.", replaces: 2 });
    expect(body).not.toHaveProperty("detail");
  });

  it("clears the detail it loaded when removed, folding the box again", async () => {
    await page.openWith([
      message(1),
      operatorMessage(2, { text: "Use SQLite.", detail: "One file, no server." }),
      message(3),
    ]);
    fireEvent.click(edit());
    await waitFor(() => expect(detailsBox().value).toBe("One file, no server."));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(textBox().value).toBe("");
    expect(detailsFold()?.getAttribute("aria-expanded")).toBe("false");
    expect(edit()).toHaveProperty("disabled", false);
  });

  it("holds the composer until sent or removed, and removing it clears what it loaded", async () => {
    await page.openWith(
      [operatorMessage(1, { text: "Use SQLite." }), message(2, { asks: [ask()] })],
      openAsks([1, 2]),
    );
    fireEvent.click(option(1, "Edit"));
    await waitFor(() => expect(textBox().value).toBe("Use SQLite."));
    expect(choices().every((input) => input.disabled)).toBe(true);
    expect(
      within(card()).getByRole<HTMLButtonElement>("button", { name: "Decline to answer" }).disabled,
    ).toBe(true);
    const group = within(card()).getByRole("group");
    expect(describedBy(group)).toContain(heldHint(group));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(textBox().value).toBe("");
    expect(stagedLine()).toBeNull();
    expect(choices().every((input) => !input.disabled)).toBe(true);
  });

  // The ask is on message 1, before the opening page, which starts at the
  // first unread message, 2; the answer is on the page, on message 3.
  const declined = { declined: true };
  const beforeThePage = (open: Message) => [
    message(1, { asks: [ask({ open: false, answer: { seq: 3, ...declined } })] }),
    message(2),
    operatorMessage(3, { text: "Not now.", answers: [answerTo(declined)] }),
    ...range(4, 49).map((seq) => message(seq)),
    open,
    ...range(51, 60).map((seq) => message(seq)),
  ];

  // holdAsks holds the load of the message at seq, an ask's off the page,
  // until the test lets it arrive.
  function holdAsks(state: State, seq: number): () => void {
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    page.api.on("GET", path, async (call) => {
      if (call.url.searchParams.get("after") === String(seq - 1)) {
        await arrived;
      }
      return page.threadReply(state, call);
    });
    return arrive;
  }

  it("holds the composer, Change answer and the other asks while the asks it changes load", async () => {
    const state = await page.openWith(
      beforeThePage(message(50, { asks: [ask({ number: 2, question: "And the cache?" })] })),
      { unread: 59, ...openAsks([2, 50]) },
    );
    const arrive = holdAsks(state, 1);
    fireEvent.click(option(3, "Change answer"));
    await waitFor(() => expect(textBox()).toHaveProperty("disabled", true));
    expect(sendButton()).toHaveProperty("disabled", true);
    // Files dragged over the page meanwhile neither cover it nor attach, as
    // Attach waits too.
    const drag = fileDrag([new File(["notes"], "notes.txt")]);
    const heading = screen.getByRole("heading", { level: 1 });
    fireEvent.dragEnter(heading, drag);
    expect(document.querySelector(".drop-overlay")).toBeNull();
    expect(fireEvent.drop(heading, drag)).toBe(false);
    expect(option(3, "Change answer")).toHaveProperty("disabled", true);
    expect(choices(2).every((input) => input.disabled)).toBe(true);
    arrive();
    await waitFor(() => expect(textBox().value).toBe("Not now."));
    expect(textBox()).toHaveProperty("disabled", false);
    expect(screen.queryByRole("list", { name: "Files to send" })).toBeNull();
    // The page shows the changed ask's card, and moves focus to it.
    await waitFor(() => expect(document.activeElement).toBe(card(1)));
    expect(within(card(1)).getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("judges the asks it loads as they stood at the point the page holds", async () => {
    // The agent revised ask 1 after the point, in message 61, which waits.
    page.api.keepDraft("t.41", {
      text: "Half a reply",
      detail: "",
      details_open: false,
      settles: false,
      basis: 60,
      files: [],
      pull_requests: [],
      branches: [],
      waiting: [],
    });
    const [first, ...rest] = beforeThePage(message(50));
    await page.openWith(
      [
        { ...(first as Message), live: false, replaced_by: 61 },
        ...rest,
        message(61, { replaces: 1, asks: [ask({ number: 2 })] }),
      ],
      { unread: 60 },
    );
    await screen.findByRole("button", { name: "Show 1 new message" });
    fireEvent.change(textBox(), { target: { value: "" } });
    fireEvent.click(option(3, "Change answer"));
    await waitFor(() => expect(textBox().value).toBe("Not now."));
    // Live at the point, its ask takes the change on its card.
    await waitFor(() => expect(document.activeElement).toBe(card(1)));
  });

  it("holds Change answer while words wait to be placed, as for any other draft", async () => {
    page.api.keepDraft("t.41", {
      text: "",
      detail: "",
      details_open: false,
      settles: false,
      basis: 60,
      files: [],
      pull_requests: [],
      branches: [],
      waiting: [{ seq: 7, words: "Words from a change since replaced." }],
    });
    await page.openWith(beforeThePage(message(50)), { unread: 59 });
    await screen.findByRole("region", { name: "Words waiting for you to place them" });
    expect(option(3, "Change answer")).toHaveProperty("disabled", true);
  });

  it("stages nothing over a draft another device saved while the asks it changes load", async () => {
    const state = await page.openWith(beforeThePage(message(50)), { unread: 59 });
    const arrive = holdAsks(state, 1);
    fireEvent.click(option(3, "Change answer"));
    await waitFor(() => expect(textBox()).toHaveProperty("disabled", true));
    // Another device saved a draft naming a pull request alone, which the
    // page takes up as it refreshes.
    const pull = { repo: "acme/app", number: 7 };
    page.api.keepDraft("t.41", {
      text: "",
      detail: "",
      details_open: false,
      settles: false,
      basis: 60,
      files: [],
      pull_requests: [pull],
      branches: [],
      waiting: [],
    });
    const named = () =>
      within(screen.getByRole("region", { name: "Reply" })).queryAllByRole("button", {
        name: "Remove acme/app#7",
      });
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(named()).toHaveLength(1));
    arrive();
    await waitFor(() => expect(textBox()).toHaveProperty("disabled", false));
    // Past the second a change waits before it saves.
    await act(() => new Promise<void>((resolve) => window.setTimeout(resolve, 1500)));
    expect(stagedLine()).toBeNull();
    expect(textBox().value).toBe("");
    expect(named()).toHaveLength(1);
    expect(page.api.drafts.get("t.41")?.draft).toMatchObject({ pull_requests: [pull] });
  });

  it("stages nothing when the asks it changes fail to load, and says so", async () => {
    const state = await page.openWith(beforeThePage(message(50)), { unread: 59 });
    page.api.on("GET", path, (call) =>
      call.url.searchParams.get("after") === "0"
        ? failure("internal", "internal error")
        : page.threadReply(state, call),
    );
    fireEvent.click(option(3, "Change answer"));
    await screen.findByRole("alert");
    expect(stagedLine()).toBeNull();
    expect(textBox().value).toBe("");
  });

  it("stages nothing when a refresh shows, while the asks it changes load, that the message was replaced", async () => {
    // The thread is read to its end, so the page shows its latest messages:
    // the ask is on message 5, off the page, and the answer on message 15.
    const sqlite = { picks: [0], labels: ["SQLite"] };
    const state = await page.openWith(
      [
        ...range(1, 4).map((seq) => message(seq)),
        message(5, {
          asks: [ask({ open: false, answer: { seq: 15, declined: false, ...sqlite } })],
        }),
        ...range(6, 14).map((seq) => message(seq)),
        operatorMessage(15, {
          text: "Small data.",
          answers: [answerTo({ ask_seq: 5, ...sqlite })],
        }),
        ...range(16, 60).map((seq) => message(seq)),
      ],
      { unread: 0 },
    );
    const arrive = holdAsks(state, 5);
    fireEvent.click(option(15, "Change answer"));
    await waitFor(() => expect(textBox()).toHaveProperty("disabled", true));
    // Another device replaced message 15 meanwhile, which a refresh shows.
    state.thread = { ...state.thread, last_seq: 61 };
    state.messages = [
      ...state.messages.map((each) =>
        each.seq === 15 ? { ...each, live: false, replaced_by: 61 } : each,
      ),
      operatorMessage(61, { text: "Elsewhere.", replaces: 15 }),
    ];
    fireEvent.focus(window);
    await screen.findByText("Elsewhere.");
    arrive();
    await waitFor(() => expect(textBox()).toHaveProperty("disabled", false));
    expect(stagedLine()).toBeNull();
    expect(textBox().value).toBe("");
  });

  it("stages nothing when a refresh shows, while the asks it changes load, the message replaced by one beyond the page", async () => {
    const state = await page.openWith(beforeThePage(message(50)), { unread: 59 });
    const arrive = holdAsks(state, 1);
    fireEvent.click(option(3, "Change answer"));
    await waitFor(() => expect(textBox()).toHaveProperty("disabled", true));
    // Another device replaced message 3 with 61, which the page, showing 2
    // to 51, learns only from message 3 itself.
    state.thread = { ...state.thread, last_seq: 61 };
    state.messages = [
      ...state.messages.map((each) =>
        each.seq === 3 ? { ...each, live: false, replaced_by: 61 } : each,
      ),
      operatorMessage(61, { text: "Elsewhere.", replaces: 3 }),
    ];
    fireEvent.focus(window);
    await waitFor(() =>
      expect(document.getElementById("message-3")?.classList.contains("replaced")).toBe(true),
    );
    arrive();
    await waitFor(() => expect(textBox()).toHaveProperty("disabled", false));
    expect(stagedLine()).toBeNull();
    expect(textBox().value).toBe("");
  });

  it.each([
    ["loaded off the page", 1, 2],
    ["shown on the page by a refresh", 2, 1],
  ])(
    "stages a change without the answer to an ask whose message, %s, was revised beyond the page while the asks load",
    async (_, revised, kept) => {
      const sqlite = { picks: [0], labels: ["SQLite"] };
      // Ask 1 is on message 1, before the page; ask 2 on message 2, on it.
      const state = await page.openWith(
        [
          message(1, {
            asks: [ask({ open: false, answer: { seq: 3, declined: false, ...sqlite } })],
          }),
          message(2, {
            asks: [ask({ number: 2, open: false, answer: { seq: 3, declined: false, ...sqlite } })],
          }),
          operatorMessage(3, {
            text: "Small data.",
            answers: [answerTo(sqlite), answerTo({ ask: 2, ask_seq: 2, ...sqlite })],
          }),
          ...range(4, 60).map((seq) => message(seq)),
        ],
        { unread: 59 },
      );
      const arrive = holdAsks(state, 1);
      page.api.on("POST", `${path}/messages`, written(62));
      fireEvent.click(option(3, "Change answer"));
      await waitFor(() => expect(textBox()).toHaveProperty("disabled", true));
      // The agent revised the ask's message with 61, beyond the page.
      state.thread = { ...state.thread, last_seq: 61 };
      state.messages = [
        ...state.messages.map((each) =>
          each.seq === revised ? { ...each, live: false, replaced_by: 61 } : each,
        ),
        message(61, { replaces: revised, asks: [ask({ number: 3 })] }),
      ];
      if (revised === 2) {
        fireEvent.focus(window);
        await waitFor(() =>
          expect(document.getElementById("message-2")?.classList.contains("replaced")).toBe(true),
        );
      }
      arrive();
      await waitFor(() => expect(textBox().value).toBe("Small data."));
      expect(stagedLine()?.querySelector(".dropped")).not.toBeNull();
      expect(await send()).toMatchObject({ answers: [{ ask: kept, picks: [0] }], replaces: 3 });
      expect(page.bodies()[0]?.answers).toHaveLength(1);
    },
  );
});

describe("retries", () => {
  it("retry a write whose answer was lost with the same request id, and a changed one with a new id", async () => {
    await page.openWith([message(1)]);
    let attempts = 0;
    page.api.on("POST", `${path}/messages`, () =>
      attempts++ < 2 ? { status: 502, text: "<h1>Bad gateway</h1>" } : written(2),
    );
    fireEvent.change(textBox(), { target: { value: "Answer" } });
    fireEvent.click(sendButton());
    await screen.findByRole("alert");
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(2));
    fireEvent.change(textBox(), { target: { value: "Answer, revised" } });
    fireEvent.click(sendButton());
    await screen.findByRole("status");
    const ids = page.bodies().map((body) => body.request_id);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
  });

  it("give a retry a new request id once the thread shows messages the attempt had not seen", async () => {
    const state = await page.openWith([message(1)]);
    let attempts = 0;
    page.api.on("POST", `${path}/messages`, () =>
      attempts++ === 0 ? { status: 502, text: "<h1>Bad gateway</h1>" } : written(3),
    );
    fireEvent.change(textBox(), { target: { value: "Answer" } });
    fireEvent.click(sendButton());
    await screen.findByRole("alert");
    state.thread = { ...state.thread, last_seq: 2, unread: 1 };
    state.messages = [...state.messages, message(2, { text: "Agent note" })];
    fireEvent.focus(window);
    // The draft holds the thread still until the operator shows the note.
    await pressShow(await screen.findByRole("button", { name: "Show 1 new message" }));
    await screen.findByText("Agent note");
    fireEvent.click(sendButton());
    await screen.findByRole("status");
    const [first, second] = page.bodies();
    expect(second?.request_id).not.toBe(first?.request_id);
    expect(second?.seen_through).toBe(2);
  });

  it("keep what was typed while a write was under way", async () => {
    await page.openWith([message(1)]);
    let answer: (reply: Reply) => void = () => {};
    page.api.on(
      "POST",
      `${path}/messages`,
      () => new Promise<Reply>((resolve) => (answer = resolve)),
    );
    fireEvent.change(textBox(), { target: { value: "First." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.change(textBox(), { target: { value: "First. And second." } });
    answer(written(2));
    await screen.findByRole("status");
    expect(textBox().value).toBe("First. And second.");
  });

  it("keep a detail typed while a write was under way, in its box still shown", async () => {
    await page.openWith([message(1)]);
    let answer: (reply: Reply) => void = () => {};
    page.api.on(
      "POST",
      `${path}/messages`,
      () => new Promise<Reply>((resolve) => (answer = resolve)),
    );
    fireEvent.change(textBox(), { target: { value: "First." } });
    fireEvent.change(openDetails(), { target: { value: "At length." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.change(detailsBox(), { target: { value: "At length, and more." } });
    answer(written(2));
    await screen.findByRole("status");
    expect(textBox().value).toBe("");
    expect(detailsBox().value).toBe("At length, and more.");
  });
});

describe("a write that lands", () => {
  // holdingFirst holds the first write until the test answers it, and
  // answers a later one as landed at seq next.
  function holdingFirst(next: number): (reply: Reply) => void {
    let answer: (reply: Reply) => void = () => {};
    page.api.on("POST", `${path}/messages`, () =>
      page.writes().length === 1
        ? new Promise<Reply>((resolve) => (answer = resolve))
        : written(next),
    );
    return (reply) => answer(reply);
  }

  it("drops a change of answers picked again while it was under way", async () => {
    const sqlite = { picks: [0], labels: ["SQLite"] };
    await page.openWith([
      message(1, { asks: [ask({ open: false, answer: { seq: 2, declined: false, ...sqlite } })] }),
      operatorMessage(2, { text: "Small data.", answers: [answerTo(sqlite)] }),
    ]);
    const land = holdingFirst(4);
    fireEvent.click(option(2, "Change answer"));
    await waitFor(() => expect(textBox().value).toBe("Small data."));
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.click(choice(/^Postgres/));
    land(written(3));
    await screen.findByRole("status");
    expect(stagedLine()).toBeNull();
    fireEvent.change(textBox(), { target: { value: "One more thing." } });
    expect(await send()).not.toHaveProperty("replaces");
  });

  it("drops the answers to the asks it answered, keeping one staged while it was under way", async () => {
    await page.openWith(
      [message(1, { asks: [ask(), ask({ number: 2 })] })],
      openAsks([1, 1], [2, 1]),
    );
    const land = holdingFirst(3);
    fireEvent.click(choice(/^SQLite/, 1));
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.click(choice(/^Postgres/, 1));
    fireEvent.click(choice(/^Postgres/, 2));
    land(written(2));
    await screen.findByRole("status");
    expect(stagedAnswers()).toHaveLength(1);
    expect((await send())?.answers).toEqual([{ ask: 2, picks: [1] }]);
  });

  it("leaves none of the words it sent waiting", async () => {
    await page.openWith([message(1, { asks: [ask()] })], openAsks([1, 1]));
    page.api.on("POST", `${path}/messages`, written(2));
    fireEvent.click(choice(/^SQLite/));
    fireEvent.change(within(card(1)).getByRole("textbox", { name: "Notes" }), {
      target: { value: "Small data." },
    });
    fireEvent.click(sendButton());
    await within(screen.getByRole("region", { name: "Reply" })).findByRole("status");
    expect(
      screen.queryByRole("region", { name: "Words waiting for you to place them" }),
    ).toBeNull();
    expect(sendButton().disabled).toBe(true);
  });

  it("keeps the words of an answer it answered, written while it was under way, waiting to be placed", async () => {
    await page.openWith(
      [message(1, { asks: [ask(), ask({ number: 2 })] })],
      openAsks([1, 1], [2, 1]),
    );
    const land = holdingFirst(3);
    fireEvent.click(choice(/^SQLite/, 1));
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.click(choice(/^Postgres/, 1));
    fireEvent.change(within(card(1)).getByRole("textbox", { name: "Notes" }), {
      target: { value: "Bigger data after all." },
    });
    land(written(2));
    await screen.findByRole("status");
    const waiting = await screen.findByRole("region", {
      name: "Words waiting for you to place them",
    });
    expect(within(waiting).getByText("Bigger data after all.")).toBeTruthy();
  });

  it("leaves no words waiting that it sent, though the picks beside them changed while it was under way", async () => {
    await page.openWith([message(1, { asks: [ask()] })], openAsks([1, 1]));
    const land = holdingFirst(2);
    fireEvent.click(choice(/^SQLite/));
    fireEvent.change(within(card(1)).getByRole("textbox", { name: "Notes" }), {
      target: { value: "Small data." },
    });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.click(choice(/^Postgres/));
    land(written(2));
    await within(screen.getByRole("region", { name: "Reply" })).findByRole("status");
    await waitFor(() => expect(stagedAnswers()).toEqual([]));
    expect(
      screen.queryByRole("region", { name: "Words waiting for you to place them" }),
    ).toBeNull();
  });

  it("leaves no words waiting that it sent, though showing its own answer moved them there before it landed", async () => {
    const state = await page.openWith([message(1, { asks: [ask()] })], openAsks([1, 1]));
    const land = holdingFirst(2);
    fireEvent.click(choice(/^SQLite/));
    fireEvent.change(within(card(1)).getByRole("textbox", { name: "Notes" }), {
      target: { value: "Small data." },
    });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    // The page sees the answer the send wrote before the send's own answer.
    const sent = answerTo({ picks: [0], labels: ["SQLite"], text: "Small data." });
    state.messages = [...state.messages, operatorMessage(2, { answers: [sent] })];
    state.thread = {
      ...state.thread,
      last_seq: 2,
      open_asks: { ...state.thread.open_asks, asks: [] },
    };
    act(() => void window.dispatchEvent(new Event("focus")));
    await pressShow(await screen.findByRole("button", { name: "Show 1 new message" }));
    const notice = await screen.findByRole("region", { name: "New messages" });
    fireEvent.click(within(notice).getByRole("button", { name: "Show them" }));
    await screen.findByRole("region", { name: "Words waiting for you to place them" });
    land(written(2));
    await within(screen.getByRole("region", { name: "Reply" })).findByRole("status");
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Words waiting for you to place them" }),
      ).toBeNull(),
    );
  });

  it("keeps the notes a decline set aside waiting, restored by Undo and shown before it landed", async () => {
    const state = await page.openWith([message(1, { asks: [ask()] })], openAsks([1, 1]));
    const land = holdingFirst(3);
    fireEvent.click(choice(/^SQLite/));
    fireEvent.change(within(card(1)).getByRole("textbox", { name: "Notes" }), {
      target: { value: "Small data." },
    });
    fireEvent.click(within(card(1)).getByRole("button", { name: "Decline to answer" }));
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]?.["answers"]).toEqual([{ ask: 1, declined: true }]);
    // Undo brings back the answer the decline set aside, notes and all, and
    // the page then sees the decline the send wrote before the send's own
    // answer, and shows it, which moves the notes to wait for an ask.
    fireEvent.click(within(card(1)).getByRole("button", { name: "Undo" }));
    const declined = answerTo({ declined: true });
    state.messages = [...state.messages, operatorMessage(2, { answers: [declined] })];
    state.thread = {
      ...state.thread,
      last_seq: 2,
      open_asks: { ...state.thread.open_asks, asks: [] },
    };
    act(() => void window.dispatchEvent(new Event("focus")));
    await pressShow(await screen.findByRole("button", { name: "Show 1 new message" }));
    const notice = await screen.findByRole("region", { name: "New messages" });
    fireEvent.click(within(notice).getByRole("button", { name: "Show them" }));
    const waiting = await screen.findByRole("region", {
      name: "Words waiting for you to place them",
    });
    expect(within(waiting).getByText("Small data.")).toBeTruthy();
    land(written(2));
    await within(screen.getByRole("region", { name: "Reply" })).findByRole("status");
    expect(
      within(screen.getByRole("region", { name: "Words waiting for you to place them" })).getByText(
        "Small data.",
      ),
    ).toBeTruthy();
  });

  it("keeps an edit of another message staged while it was under way", async () => {
    await page.openWith([
      operatorMessage(1, { text: "First" }),
      operatorMessage(2, { text: "Second" }),
    ]);
    const land = holdingFirst(4);
    fireEvent.click(option(1, "Edit"));
    fireEvent.change(textBox(), { target: { value: "First, edited." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.click(
      within(screen.getByRole("region", { name: "Reply" })).getByRole("button", { name: "Remove" }),
    );
    fireEvent.click(option(2, "Edit"));
    fireEvent.change(textBox(), { target: { value: "Second, edited." } });
    land(written(3));
    await screen.findByRole("status");
    expect(await send()).toMatchObject({ text: "Second, edited.", replaces: 2 });
  });

  it("keeps a change of answers staged as the write lands, before the page shows it", async () => {
    const sqlite = { picks: [0], labels: ["SQLite"] };
    await page.openWith([
      message(1, { asks: [ask({ open: false, answer: { seq: 2, declined: false, ...sqlite } })] }),
      operatorMessage(2, { text: "Small data.", answers: [answerTo(sqlite)] }),
      operatorMessage(3, { text: "Third" }),
    ]);
    const land = holdingFirst(5);
    fireEvent.click(option(3, "Edit"));
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.click(
      within(screen.getByRole("region", { name: "Reply" })).getByRole("button", { name: "Remove" }),
    );
    // The change loads after a wait of its own, so the write's answer comes
    // before the page shows what it staged.
    fireEvent.click(option(2, "Change answer"));
    land(written(4));
    await screen.findByRole("status");
    await waitFor(() => expect(textBox().value).toBe("Small data."));
    expect(stagedLine()).not.toBeNull();
    expect(await send()).toMatchObject({ text: "Small data.", replaces: 2 });
  });
});

describe("the draft's starting point", () => {
  it("ends when the composer is emptied, so a message seen since is not missed", async () => {
    const state = await page.openWith([message(1)]);
    page.serveWrites(state);
    fireEvent.change(textBox(), { target: { value: "Thinking" } });
    fireEvent.change(textBox(), { target: { value: "" } });
    state.thread = { ...state.thread, last_seq: 2, unread: 1 };
    state.messages = [...state.messages, message(2, { text: "Agent note" })];
    fireEvent.focus(window);
    await screen.findByText("Agent note");
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    expect(await send()).toMatchObject({ text: "Noted.", seen_through: 2 });
  });

  it("starts again from the operator's own message once a write lands, the log having shown it first", async () => {
    const state = await page.openWith([message(1)]);
    // The write lands at once, and its answer is held while the log shows it.
    let answer: (reply: Reply) => void = () => {};
    page.api.on("POST", `${path}/messages`, () => {
      state.thread = { ...state.thread, last_seq: 2 };
      state.messages = [...state.messages, operatorMessage(2, { text: "Sent first." })];
      return new Promise<Reply>((resolve) => (answer = resolve));
    });
    fireEvent.change(textBox(), { target: { value: "First." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.change(textBox(), { target: { value: "First. And second." } });
    // The draft holds the thread still, so the log waits for the write.
    fireEvent.focus(window);
    await screen.findByRole("button", { name: "Show 1 new message" });
    answer(written(2));
    await screen.findByRole("status");
    await screen.findByText("Sent first.");
    state.thread = { ...state.thread, last_seq: 3, unread: 1 };
    state.messages = [...state.messages, message(3, { text: "Agent note" })];
    fireEvent.focus(window);
    await screen.findByRole("button", { name: "Show 1 new message" });
    expect(screen.queryByText("Agent note")).toBeNull();
    page.serveWrites(state);
    // The agent's note landed while the second draft was under way, so it
    // was missed.
    expect(await send()).toMatchObject({ text: "First. And second.", seen_through: 2 });
  });

  it.each([
    ["typed after the write lands", false],
    ["typed again before the write lands", true],
  ])(
    "ends with a composer emptied while a write was under way, so a draft %s misses nothing shown",
    async (_, before) => {
      const state = await page.openWith([message(1)]);
      // The write lands at once, and its answer is held while the log shows
      // it and an agent's note after it.
      let answer: (reply: Reply) => void = () => {};
      page.api.on("POST", `${path}/messages`, () => {
        state.thread = { ...state.thread, last_seq: 3, unread: 1 };
        state.messages = [
          ...state.messages,
          operatorMessage(2, { text: "Sent first." }),
          message(3, { text: "Agent note" }),
        ];
        return new Promise<Reply>((resolve) => (answer = resolve));
      });
      fireEvent.change(textBox(), { target: { value: "First." } });
      fireEvent.click(sendButton());
      await waitFor(() => expect(page.writes()).toHaveLength(1));
      fireEvent.change(textBox(), { target: { value: "" } });
      fireEvent.focus(window);
      await screen.findByText("Agent note");
      if (before) {
        fireEvent.change(textBox(), { target: { value: "Noted." } });
      }
      answer(written(2));
      await screen.findByRole("status");
      fireEvent.change(textBox(), { target: { value: "Noted." } });
      page.serveWrites(state);
      expect(await send()).toMatchObject({ text: "Noted.", seen_through: 3 });
    },
  );
});

describe("messages that arrive while the operator writes", () => {
  // landing answers the first write as stale, the agent having written the
  // messages after the draft's point first, and later writes as landed.
  function landing(state: State, arrived: Message[]) {
    page.api.on("POST", `${path}/messages`, (call) => {
      if (
        (call.body as { seen_through: number }).seen_through <
          state.thread.last_seq + arrived.length &&
        arrived.length > 0
      ) {
        const last = arrived.at(-1)?.seq ?? state.thread.last_seq;
        state.thread = {
          ...state.thread,
          last_seq: last,
          unread: last - state.thread.last_seq,
          open_asks: { ...state.thread.open_asks, asks: [] },
        };
        state.messages = arrive(state.messages, arrived);
        const missed = arrived;
        arrived = [];
        return failure("stale", "other messages landed after the latest one you saw", { missed });
      }
      return written(state.thread.last_seq + 1);
    });
  }

  // arrive adds messages, marking those they replace.
  const arrive = (messages: Message[], arrived: Message[]) => {
    const replaced = new Map(arrived.map((each) => [each.replaces, each.seq]));
    return [
      ...messages.map((each) =>
        replaced.has(each.seq)
          ? { ...each, live: false, replaced_by: replaced.get(each.seq) }
          : each,
      ),
      ...arrived,
    ];
  };

  // refused sends, and finds the composer's offer of what arrived.
  async function refused(): Promise<HTMLElement> {
    fireEvent.click(sendButton());
    return screen.findByRole("alert");
  }
  // showFrom shows what arrived from the offer given.
  const showFrom = (offer: HTMLElement) =>
    pressShow(within(offer).getByRole("button", { name: /^Show \d+ new messages?$/ }));
  // The notice saying what showing would change, and its buttons.
  const notice = () => screen.findByRole("region", { name: "New messages" });
  const showThem = async () =>
    fireEvent.click(within(await notice()).getByRole("button", { name: "Show them" }));
  // The words waiting for the operator to place them.
  const waiting = () =>
    screen.queryByRole("region", { name: "Words waiting for you to place them" });

  it("drops the refusal with the draft it refused, leaving the offer at the messages' foot", async () => {
    const state = await page.openWith([message(1)]);
    landing(state, [message(2)]);
    fireEvent.change(textBox(), { target: { value: "Go ahead." } });
    await refused();
    const reply = within(screen.getByRole("region", { name: "Reply" }));
    fireEvent.click(reply.getByRole("button", { name: "Discard draft" }));
    fireEvent.click(reply.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("button", { name: "Show 1 new message" })).toBeTruthy();
  });

  it("keeps the draft, offers what arrived in place of sending, and sends once shown", async () => {
    const state = await page.openWith([message(1)]);
    landing(state, [message(2, { text: "I changed my mind about the timeline." })]);
    fireEvent.change(textBox(), { target: { value: "Go ahead." } });
    fireEvent.change(openDetails(), { target: { value: "Ship it on Friday." } });
    const offer = await refused();
    // Nothing that arrived shows until the operator shows it.
    expect(screen.queryByText("I changed my mind about the timeline.")).toBeNull();
    expect(textBox().value).toBe("Go ahead.");
    expect(detailsBox().value).toBe("Ship it on Friday.");
    await showFrom(offer);
    await screen.findByText("I changed my mind about the timeline.");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(sendButton());
    await screen.findByRole("status");
    const [first, second] = page.bodies();
    expect(first).toMatchObject({
      text: "Go ahead.",
      detail: "Ship it on Friday.",
      seen_through: 1,
    });
    // The stale write was recorded nowhere, so its resend keeps its request
    // id, which the draft it ends keeps.
    expect(second).toEqual({ ...first, seen_through: 2 });
  });

  it("waits to show what a refusal named until the page has loaded it, its offer holding focus meanwhile", async () => {
    const state = await page.openWith([message(1)]);
    landing(state, [message(2, { text: "Arrived meanwhile." })]);
    // The page's loads wait until the test lets them land.
    let load: () => void = () => {};
    page.api.on(
      "GET",
      path,
      (call) =>
        new Promise<Reply>((resolve) => {
          load = () => resolve(page.threadReply(state, call));
        }),
    );
    fireEvent.change(textBox(), { target: { value: "Go ahead." } });
    const offer = await refused();
    const show = within(offer).getByRole("button", { name: "Show 1 new message" });
    expect(show.getAttribute("aria-disabled")).toBe("true");
    show.focus();
    fireEvent.click(show);
    expect(screen.queryByText("Arrived meanwhile.")).toBeNull();
    expect(document.activeElement).toBe(show);
    fireEvent.focus(window);
    load();
    await waitFor(() => expect(show.getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(show);
    await screen.findByText("Arrived meanwhile.");
    // Focus moves to what it showed.
    await waitFor(() => expect(document.activeElement?.id).toBe("message-2"));
  });

  it("moves focus to the refusal's offer for an address naming a message that waits", async () => {
    const state = await page.openWith([message(1)]);
    landing(state, [message(2, { text: "Arrived meanwhile." })]);
    fireEvent.change(textBox(), { target: { value: "Go ahead." } });
    const offer = await refused();
    act(() => navigate(`${path}.2`));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(offer).getByRole("button", { name: "Show 1 new message" }),
      ),
    );
  });

  it("counts every message after the draft's point, not the refusal's page", async () => {
    const state = await page.openWith([message(1)]);
    landing(
      state,
      range(2, 71).map((seq) => message(seq)),
    );
    fireEvent.change(textBox(), { target: { value: "Go ahead." } });
    const offer = await refused();
    await within(offer).findByRole("button", { name: "Show 70 new messages" });
  });

  it("sends the draft as it stands once shown, with what changed since", async () => {
    const state = await opening();
    landing(state, [message(2, { text: "Any news?" })]);
    state.thread = { ...state.thread, ...openAsks(1) };
    fireEvent.change(textBox(), { target: { value: "Looking." } });
    const offer = await refused();
    // Written at the composer, its Send row on screen, so the offer stays
    // there rather than moving to the Send strip.
    show(sendRow());
    fireEvent.change(textBox(), { target: { value: "Looking; Postgres it is." } });
    fireEvent.click(choice(/^Postgres/));
    await showFrom(offer);
    await screen.findByText("Any news?");
    expect(await send()).toMatchObject({
      text: "Looking; Postgres it is.",
      answers: [{ ask: 1, picks: [1] }],
      seen_through: 2,
    });
  });

  it.each([
    ["answered", [operatorMessage(2, { answers: [answerTo({ declined: true })] })]],
    ["revised", [message(2, { replaces: 1, asks: [ask({ number: 2 })] })]],
    ["withdrawn", [message(2, { withdrawals: [{ ask: 1, reason: "Answered elsewhere." }] })]],
  ])(
    "says first that showing clears an answer to an ask %s meanwhile, then clears it, keeping the text",
    async (_, arrived) => {
      const state = await opening();
      landing(state, arrived);
      fireEvent.click(choice(/^SQLite/));
      fireEvent.change(textBox(), { target: { value: "Small data." } });
      await showFrom(await refused());
      await notice();
      // Nothing changed yet: the operator may keep writing.
      expect(choice(/^SQLite/).checked).toBe(true);
      await showThem();
      await waitFor(() => expect(stagedLine()).toBeNull());
      expect(textBox().value).toBe("Small data.");
      // What is left of the draft can still go, as a message.
      expect(await send()).toMatchObject({ text: "Small data.", seen_through: 2 });
      expect(page.bodies()[1]).not.toHaveProperty("answers");
    },
  );

  it("keeps the draft as it was when the operator keeps writing", async () => {
    const state = await opening();
    landing(state, [message(2, { replaces: 1, asks: [ask({ number: 2 })] })]);
    fireEvent.click(choice(/^SQLite/));
    await showFrom(await refused());
    // Focus follows the offer as its buttons change.
    const said = await notice();
    expect(document.activeElement).toBe(within(said).getByRole("button", { name: "Show them" }));
    fireEvent.click(within(said).getByRole("button", { name: "Keep writing" }));
    expect(choice(/^SQLite/).checked).toBe(true);
    expect(screen.queryByRole("region", { name: "New messages" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show 1 new message" }));
  });

  it("keeps the notes of an answer it clears waiting, to move to an ask, and Send waits for them", async () => {
    const state = await opening();
    landing(state, [message(2, { replaces: 1, asks: [ask({ number: 2 })] })]);
    fireEvent.click(choice(/^SQLite/));
    fireEvent.change(within(card()).getByRole("textbox"), {
      target: { value: "Small data, for now." },
    });
    await showFrom(await refused());
    await showThem();
    const words = await screen.findByRole("region", {
      name: "Words waiting for you to place them",
    });
    expect(within(words).getByText("Small data, for now.")).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    // The revised ask, 2, is open on message 2.
    fireEvent.change(within(words).getByRole("combobox"), { target: { value: "2" } });
    fireEvent.click(within(words).getByRole("button", { name: "Ask" }));
    expect(waiting()).toBeNull();
    fireEvent.click(choice(/^Postgres/, 2));
    expect(await send()).toMatchObject({
      answers: [{ ask: 2, picks: [1], text: "Small data, for now." }],
      seen_through: 2,
    });
  });

  it("offers no ask declined on its card to move waiting words to", async () => {
    const state = await opening();
    landing(state, [message(2, { replaces: 1, asks: [ask({ number: 2 })] })]);
    fireEvent.click(choice(/^SQLite/));
    fireEvent.change(within(card()).getByRole("textbox"), { target: { value: "Small data." } });
    await showFrom(await refused());
    await showThem();
    const words = await screen.findByRole("region", {
      name: "Words waiting for you to place them",
    });
    expect(within(words).getByRole("button", { name: "Ask" })).toBeTruthy();
    fireEvent.click(within(card(2)).getByRole("button", { name: "Decline to answer" }));
    await waitFor(() => expect(within(words).queryByRole("button", { name: "Ask" })).toBeNull());
    expect(within(words).getByText("Small data.")).toBeTruthy();
  });

  it("drops only the answers whose asks were answered meanwhile, and keeps the rest", async () => {
    const state = await page.openWith(
      [message(1, { asks: [ask(), ask({ number: 2 })] })],
      openAsks([1, 1], [2, 1]),
    );
    landing(state, [operatorMessage(2, { answers: [answerTo({ declined: true })] })]);
    fireEvent.click(choice(/^SQLite/, 1));
    fireEvent.click(choice(/^Postgres/, 2));
    await showFrom(await refused());
    await showThem();
    await waitFor(() => expect(stagedAnswers()).toHaveLength(1));
    expect(choice(/^Postgres/, 2).checked).toBe(true);
    expect(await send()).toMatchObject({ answers: [{ ask: 2, picks: [1] }], seen_through: 2 });
  });

  it("keeps a staged change of answers without the answer to an ask revised meanwhile", async () => {
    const sqlite = { picks: [0], labels: ["SQLite"] };
    const state = await page.openWith([
      message(1, {
        asks: [
          ask({ open: false, answer: { seq: 3, declined: false, ...sqlite } }),
          ask({ number: 2 }),
        ],
      }),
      message(2, { asks: [ask({ number: 3, open: false, answer: { seq: 3, declined: true } })] }),
      operatorMessage(3, {
        text: "Small data.",
        answers: [answerTo(sqlite), answerTo({ ask: 3, ask_seq: 2, declined: true })],
      }),
    ]);
    landing(state, [message(4, { replaces: 2, asks: [ask({ number: 4 })] })]);
    fireEvent.click(option(3, "Change answer"));
    await waitFor(() => expect(textBox().value).toBe("Small data."));
    await showFrom(await refused());
    await showThem();
    await waitFor(() => expect(stagedLine()?.querySelector(".dropped")).not.toBeNull());
    expect(textBox().value).toBe("Small data.");
    expect(await send()).toMatchObject({
      text: "Small data.",
      answers: [{ ask: 1, picks: [0] }],
      replaces: 3,
      seen_through: 4,
    });
    expect(page.bodies()[1]?.answers).toHaveLength(1);
  });

  it("turns a staged change into an edit when every ask it answers again was revised meanwhile", async () => {
    const sqlite = { picks: [0], labels: ["SQLite"] };
    const state = await page.openWith([
      message(1, { asks: [ask({ open: false, answer: { seq: 2, declined: false, ...sqlite } })] }),
      operatorMessage(2, { text: "Small data.", answers: [answerTo(sqlite)], ...kept }),
    ]);
    landing(state, [message(3, { replaces: 1, asks: [ask({ number: 2 })] })]);
    fireEvent.click(option(2, "Change answer"));
    await waitFor(() => expect(textBox().value).toBe("Small data."));
    await showFrom(await refused());
    await showThem();
    await waitFor(() => expect(stagedAnswers()).toEqual([]));
    expect(stagedLine()).not.toBeNull();
    expect(await send()).toMatchObject({ text: "Small data.", replaces: 2, seen_through: 3 });
    expect(page.bodies()[1]).not.toHaveProperty("answers");
    // The edit carries again what the change carried from the message.
    expect(keptOf(page.bodies()[1])).toEqual(kept);
  });

  it("ends a change of answers whose message was replaced, its words waiting to be placed", async () => {
    const sqlite = { picks: [0], labels: ["SQLite"] };
    const state = await page.openWith([
      message(1, { asks: [ask({ open: false, answer: { seq: 2, declined: false, ...sqlite } })] }),
      operatorMessage(2, { text: "Small data.", answers: [answerTo(sqlite)] }),
    ]);
    landing(state, [operatorMessage(3, { replaces: 2, answers: [answerTo({ declined: true })] })]);
    fireEvent.click(option(2, "Change answer"));
    await waitFor(() => expect(textBox().value).toBe("Small data."));
    await showFrom(await refused());
    await showThem();
    await waitFor(() => expect(stagedLine()).toBeNull());
    expect(textBox().value).toBe("");
    const words = await screen.findByRole("region", {
      name: "Words waiting for you to place them",
    });
    fireEvent.click(within(words).getByRole("button", { name: "Message" }));
    expect(textBox().value).toBe("Small data.");
    expect(await send()).toMatchObject({ text: "Small data.", seen_through: 3 });
    expect(page.bodies()[1]).not.toHaveProperty("replaces");
  });

  it("ends an edit of a message replaced meanwhile, its words waiting until removed", async () => {
    const state = await page.openWith([operatorMessage(1, { text: "Draft." })]);
    landing(state, [operatorMessage(2, { replaces: 1, text: "Edited elsewhere." })]);
    fireEvent.click(option(1, "Edit"));
    fireEvent.change(textBox(), { target: { value: "Edited here." } });
    await showFrom(await refused());
    await showThem();
    await waitFor(() => expect(stagedLine()).toBeNull());
    expect(textBox().value).toBe("");
    const words = await screen.findByRole("region", {
      name: "Words waiting for you to place them",
    });
    expect(within(words).getByText("Edited here.")).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    fireEvent.click(within(words).getByRole("button", { name: "Discard" }));
    expect(waiting()).toBeNull();
  });

  it("ends an edit of a message replaced meanwhile with the pull requests it loaded, keeping those added", async () => {
    const pull = { repo: "acme/app", number: 1 };
    const state = await page.openWith([
      operatorMessage(1, { text: "Draft.", pull_requests: [pull] }),
    ]);
    landing(state, [operatorMessage(2, { replaces: 1, text: "Edited elsewhere." })]);
    fireEvent.click(option(1, "Edit"));
    const composer = within(screen.getByRole("region", { name: "Reply" }));
    const named = () =>
      composer
        .queryAllByRole("button", { name: /^Remove acme\// })
        .map((button) => button.getAttribute("aria-label"));
    await waitFor(() => expect(named()).toEqual(["Remove acme/app#1"]));
    fireEvent.click(composer.getByRole("button", { name: "Add pull requests and branches" }));
    fireEvent.change(composer.getByRole("textbox", { name: "Pull request or branch" }), {
      target: { value: "acme/app#7" },
    });
    fireEvent.click(composer.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(named()).toHaveLength(2));
    await showFrom(await refused());
    await showThem();
    await waitFor(() => expect(stagedLine()).toBeNull());
    expect(textBox().value).toBe("");
    expect(waiting()).not.toBeNull();
    expect(named()).toEqual(["Remove acme/app#7"]);
  });

  it("shows at once what changes nothing the operator wrote", async () => {
    const state = await page.openWith([
      operatorMessage(1, { text: "First" }),
      operatorMessage(2, { text: "Second" }),
    ]);
    landing(state, [operatorMessage(3, { replaces: 1, text: "Elsewhere" })]);
    fireEvent.click(option(2, "Edit"));
    fireEvent.change(textBox(), { target: { value: "Second, edited." } });
    await showFrom(await refused());
    await screen.findByText("Elsewhere");
    expect(screen.queryByRole("region", { name: "New messages" })).toBeNull();
    expect(await send()).toMatchObject({ text: "Second, edited.", replaces: 2, seen_through: 3 });
  });

  it("says what more would change when more arrives while it says what showing changes", async () => {
    const state = await page.openWith(
      [message(1, { asks: [ask(), ask({ number: 2 })] })],
      openAsks([1, 1], [2, 1]),
    );
    landing(state, [operatorMessage(2, { answers: [answerTo({ declined: true })] })]);
    fireEvent.click(choice(/^SQLite/, 1));
    fireEvent.click(choice(/^Postgres/, 2));
    await showFrom(await refused());
    const said = await notice();
    expect(within(said).getAllByRole("listitem")).toHaveLength(1);
    state.thread = { ...state.thread, last_seq: 3 };
    state.messages = arrive(state.messages, [
      operatorMessage(3, { answers: [answerTo({ ask: 2, declined: true })] }),
    ]);
    fireEvent.focus(window);
    await screen.findByRole("button", { name: "Show 2 new messages" }).catch(() => undefined);
    // Asked to show, it says the more it would change, and changes nothing yet.
    fireEvent.click(screen.getByRole("button", { name: "Show them" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "New messages" })).getAllByRole("listitem"),
      ).toHaveLength(2),
    );
    expect(stagedAnswers()).toHaveLength(2);
  });
});

describe("where sending goes", () => {
  // Move on, which goes where finishing goes once checked, and stays once not.
  const after = () =>
    within(screen.getByRole("region", { name: "Reply" })).getByRole<HTMLInputElement>("checkbox", {
      name: /^Move on/,
    });
  const choose = (where: "stay" | "move on") => {
    if (after().checked !== (where === "move on")) {
      fireEvent.click(after());
    }
  };
  const archiving = () =>
    within(screen.getByRole("region", { name: "Reply" })).getByRole<HTMLInputElement>("checkbox", {
      name: "Archive after sending",
    });
  const where = () => `${window.location.pathname}${window.location.search}`;
  const list = "/?unread=true&include_archived=true&sort=priority";
  // What follows a send: staying, or moving on where finishing goes.
  type Choice = "stay" | "list" | "above" | "below";

  // keeps has this device keep where to go after sending, when given, staying
  // or moving on where finishing goes, and whether to archive then, when that
  // is to; with none given, it keeps no choice, as a new browser.
  function keeps(choice: Choice | undefined, archive = false): void {
    if (choice === undefined) {
      window.localStorage.removeItem(moveOnChoice);
      window.localStorage.removeItem(finishedChoice);
    } else {
      window.localStorage.setItem(moveOnChoice, String(choice !== "stay"));
      window.localStorage.setItem(finishedChoice, choice === "stay" ? "list" : choice);
    }
    if (archive) {
      window.localStorage.setItem(archiveAfterSendingChoice, "true");
    } else {
      window.localStorage.removeItem(archiveAfterSendingChoice);
    }
  }

  // opened opens a thread from a list, with this device's choices as given.
  async function opened(choice: Choice | undefined, archive = false): Promise<State> {
    keeps(choice, archive);
    const state = await page.open(
      {
        thread: threadSummary({ unread: 0, ...openAsks(1) }),
        messages: [message(1, { asks: [ask()] })],
      },
      { from: list },
    );
    page.serveWrites(state);
    return state;
  }

  // The thread the server finds beside this one, and where it asks.
  const next = threadSummary({ id: 2, title: "The next one", unread: 0 });
  const neighbors = `${path}/neighbors`;

  // serveNext answers that thread 2 is beside this one, below it unless said
  // otherwise, and serves thread 2.
  function serveNext(side: "above" | "below" = "below"): void {
    page.api.on("GET", neighbors, { body: { [side]: next } });
    page.api.on("GET", "/t/2", { body: threadAnswer(next, [message(1)]) });
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // holdWrites answers writes only once released, as landing at 2, and,
  // given the thread's state, as the thread's latest message there.
  function holdWrites(state?: State) {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("POST", `${path}/messages`, async () => {
      await held;
      if (state !== undefined) {
        state.thread = { ...state.thread, last_seq: 2, message_count: 2 };
        state.messages = [...state.messages, operatorMessage(2)];
      }
      return written(2);
    });
    return () => release();
  }

  // listSays reads what the list's status region says.
  const listSays = () => screen.getByRole("status").textContent;
  // composerSays reads what the composer says beside Send.
  const composerSays = () =>
    within(screen.getByRole("region", { name: "Reply" })).queryByRole("status")?.textContent ?? "";
  // A refusal, and how the page describes it.
  const refusal = (code: "invalid_input" | "internal", message: string) => ({
    reply: failure(code, message),
    described: describeFailure(new ApiFailure(code, message)),
  });

  it.each([
    ["a message", () => fireEvent.change(textBox(), { target: { value: "Noted." } })],
    ["an answer", () => fireEvent.click(choice(/^SQLite/))],
  ])(
    "returns to the list as it was left once the server accepts %s, by default",
    async (_, write) => {
      await opened(undefined);
      expect(after().checked).toBe(true);
      const entries = window.history.length;
      write();
      fireEvent.click(sendButton());
      await waitFor(() => expect(where()).toBe(list));
      // In place of the thread page, so Back does not reopen it, and saying
      // what was sent.
      expect(window.history.length).toBe(entries);
      await waitFor(() => expect(listSays()).not.toBe(""));
    },
  );

  // The calls the page made, as their method and path, in order.
  const calls = () =>
    page.api.calls.map((call) => `${call.method} ${call.url.pathname.replace(/^\/api\/web/, "")}`);

  it.each(["above", "below"] as const)(
    "opens the thread %s in the list once the server accepts the message, as its button does",
    async (side) => {
      serveNext(side);
      await opened(side);
      const entries = window.history.length;
      fireEvent.change(textBox(), { target: { value: "Noted." } });
      fireEvent.click(sendButton());
      await waitFor(() => expect(where()).toBe("/t/2"));
      // Found before the message went, where the thread stood then, and not
      // asked again.
      const made = calls();
      expect(made.filter((call) => call === `GET ${neighbors}`)).toHaveLength(1);
      expect(made.indexOf(`GET ${neighbors}`)).toBeLessThan(made.indexOf(`POST ${path}/messages`));
      expect(window.history.length).toBe(entries + 1);
      expect(window.history.state).toMatchObject({ from: list });
      expect(page.archives()).toEqual([]);
      // The next thread's composer says what was sent, focus on its heading.
      const heading = await screen.findByRole("heading", { level: 1, name: /The next one/ });
      expect(document.activeElement).toBe(heading);
      await waitFor(() => expect(composerSays()).not.toBe(""));
    },
  );

  it("says both what was sent and that it reached the end of the list, on the list", async () => {
    page.api.on("GET", neighbors, { body: {} });
    await opened("below");
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(where()).toBe(list));
    await waitFor(() => expect(listSays()).toMatch(new RegExp(`. ${endOfList.below}$`)));
  });

  it("stays on the thread and says why beside Send when the thread below cannot be found", async () => {
    await opened("below");
    const { reply, described } = refusal("internal", "the list broke");
    page.api.on("GET", neighbors, reply);
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(composerSays()).toContain(described));
    expect(where()).toBe(path);
  });

  // posted lists the writes and marks the page posted, in order, but for
  // reading through its own message, which may go between them.
  const posted = () =>
    page.api.calls
      .filter((call) => call.method === "POST")
      .map((call) => call.url.pathname.replace(/^\/api\/web/, ""))
      .filter((each) => !each.endsWith("/read"));

  it("archives the thread once the server accepts the message, then opens the thread below in its place, found before it went", async () => {
    serveNext();
    await opened("below", true);
    expect(archiving().checked).toBe(true);
    const entries = window.history.length;
    fireEvent.click(choice(/^SQLite/));
    fireEvent.click(sendButton());
    await waitFor(() => expect(where()).toBe("/t/2"));
    expect(window.history.length).toBe(entries);
    // The archive went after the answer landed, and the thread below was
    // found before it went.
    expect(posted()).toEqual([`${path}/messages`, actionsPath]);
    const made = calls();
    expect(made.filter((call) => call === `GET ${neighbors}`)).toHaveLength(1);
    expect(made.indexOf(`GET ${neighbors}`)).toBeLessThan(made.indexOf(`POST ${path}/messages`));
    await waitFor(() => expect(composerSays()).not.toBe(""));
  });

  it("archives the thread once the server accepts the message and stays on it, showing it archived and saying what was sent", async () => {
    await openPlain("stay", true);
    const shown = (seq: number) =>
      screen.queryByRole("article", { name: new RegExp(`^Message ${seq} by`) });
    expect(shown(1)).not.toBeNull();
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    // What was archived folds away, but for the message just written.
    await waitFor(() => expect(shown(1)).toBeNull());
    expect(shown(2)).not.toBeNull();
    expect(posted()).toEqual([`${path}/messages`, actionsPath]);
    // Archiving read the thread through the message just written.
    expect(page.archives().map((call) => call.body)).toEqual([{ through: 2 }]);
    expect(where()).toBe(path);
    expect(composerSays()).not.toBe("");
    expect(page.api.callsTo("GET", neighbors)).toEqual([]);
    // The page is free to send again.
    fireEvent.change(textBox(), { target: { value: "And another." } });
    expect(sendButton().disabled).toBe(false);
  });

  it("archives nothing unless After sending says to, wherever the send goes", async () => {
    await opened("list");
    expect(archiving().checked).toBe(false);
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(where()).toBe(list));
    expect(page.archives()).toEqual([]);
  });

  it("keeps the choice to archive beside the choice to move on, each as the other stands", async () => {
    await opened("above");
    fireEvent.click(archiving());
    expect(archiving().checked).toBe(true);
    expect(window.localStorage.getItem(archiveAfterSendingChoice)).toBe("true");
    expect(window.localStorage.getItem(moveOnChoice)).toBe("true");
    choose("stay");
    expect(archiving().checked).toBe(true);
    expect(window.localStorage.getItem(moveOnChoice)).toBe("false");
    fireEvent.click(archiving());
    expect(window.localStorage.getItem(archiveAfterSendingChoice)).toBe("false");
    expect(after().checked).toBe(false);
    // Where it moves on to is finishing's, which Move on leaves as it was.
    expect(window.localStorage.getItem(finishedChoice)).toBe("above");
  });

  it("archives the thread once the server accepts the message, then goes back to the list in its place, saying what was sent", async () => {
    await opened("list", true);
    const entries = window.history.length;
    fireEvent.click(choice(/^SQLite/));
    fireEvent.click(sendButton());
    await waitFor(() => expect(where()).toBe(list));
    expect(window.history.length).toBe(entries);
    expect(page.archives()).toHaveLength(1);
    await waitFor(() => expect(listSays()).not.toBe(""));
  });

  it("stays on the thread, saying why, when the server refuses the archive for an ask still open", async () => {
    serveNext();
    await opened("below", true);
    // The server keeps the thread back, changing nothing.
    page.api.on("POST", actionsPath, {
      body: { acted: [], declined: [], kept: [{ thread_id: 41, open_asks: [1] }] },
    });
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    // In the thread's head, and beside Send, where the operator is, both
    // saying the same refusal.
    const head = screen.getByRole("heading", { level: 1 }).closest("header") as HTMLElement;
    const said = await within(head).findByRole("alert");
    await waitFor(() => expect(composerSays()).toContain(said.textContent?.split(": ").at(-1)));
    expect(where()).toBe(path);
  });

  it("archives once, holding another send back while the first's archive and move on are under way", async () => {
    serveNext();
    await opened("below", true);
    // The archive is held.
    let archived = () => {};
    const held = new Promise<void>((resolve) => (archived = resolve));
    page.api.on("POST", actionsPath, async () => {
      await held;
      return { body: { acted: [{ thread_id: 41 }], declined: [], kept: [] } };
    });
    fireEvent.change(textBox(), { target: { value: "First." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    await waitFor(() => expect(textBox().value).toBe(""));
    fireEvent.change(textBox(), { target: { value: "Second." } });
    await waitFor(() => expect(page.archives()).toHaveLength(1));
    expect(sendButton().disabled).toBe(true);
    archived();
    await waitFor(() => expect(where()).toBe("/t/2"));
    expect(page.archives()).toHaveLength(1);
  });

  it("holds the message back while it asks where to move on, then sends it", async () => {
    await opened("below");
    serveNext();
    const release = holdNeighbors();
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.api.callsTo("GET", neighbors)).toHaveLength(1));
    expect(page.writes()).toEqual([]);
    expect(sendButton().disabled).toBe(true);
    release();
    await waitFor(() => expect(where()).toBe("/t/2"));
    expect(page.writes()).toHaveLength(1);
    expect(page.api.callsTo("GET", neighbors)).toHaveLength(1);
  });

  it("sends all the same when asking where to move on fails, and asks again once it lands", async () => {
    await opened("below");
    page.api.on("GET", "/t/2", { body: threadAnswer(next, [message(1)]) });
    let answers = 0;
    page.api.on("GET", neighbors, () =>
      (answers += 1) === 1 ? failure("internal", "the list broke") : { body: { below: next } },
    );
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(where()).toBe("/t/2"));
    expect(page.writes()).toHaveLength(1);
    expect(answers).toBe(2);
  });

  it("asks again once the message lands, should the list's folds change while it is on its way", async () => {
    keeps("below");
    const grouped = "/?group=session";
    const state = await page.open(
      { thread: threadSummary({ unread: 0 }), messages: [message(1)] },
      { from: grouped },
    );
    page.serveWrites(state);
    serveNext();
    const release = holdWrites();
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    // The operator folds the list's groups as it goes, as Fold all does.
    act(() => foldAllUnder(groupFoldKey("session")));
    release();
    await waitFor(() => expect(where()).toBe("/t/2"));
    const questions = page.api.callsTo("GET", neighbors);
    expect(questions).toHaveLength(2);
    expect(questions.map((question) => question.url.searchParams.get("folds"))).toEqual([
      null,
      "folded",
    ]);
  });

  it("asks again once the message lands, should the list change while it is on its way", async () => {
    await opened("below");
    serveNext();
    const release = holdWrites();
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    act(() => showList(listViewOf(new URLSearchParams("search=three"))));
    release();
    await waitFor(() => expect(where()).toBe("/t/2"));
    const questions = page.api.callsTo("GET", neighbors);
    expect(questions).toHaveLength(2);
    expect(questions[1]?.url.searchParams.get("search")).toBe("three");
  });

  // openPlain opens a thread with no ask open, from a list, with this
  // device's choices as given.
  async function openPlain(choice: Choice, archive = false): Promise<State> {
    keeps(choice, archive);
    serveNext();
    const state = await page.open(
      { thread: threadSummary({ unread: 0 }), messages: [message(1)] },
      { from: list },
    );
    page.serveWrites(state);
    return state;
  }

  // holdNeighbors holds finding the thread below until released.
  function holdNeighbors(): () => void {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("GET", neighbors, async () => {
      await held;
      return { body: { below: next } };
    });
    return () => release();
  }

  // pressBelow presses ] with focus on the thread's heading, outside the
  // composer's fields.
  function pressBelow(): void {
    screen.getByRole("heading", { level: 1 }).focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "]" });
  }

  it("lets ] go on while a message that stays on the thread is on its way", async () => {
    await openPlain("stay");
    holdWrites();
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    pressBelow();
    await waitFor(() => expect(where()).toBe("/t/2"));
  });

  it("holds After sending while the page moves on, so a send on its way keeps the choice it went with", async () => {
    await openPlain("stay");
    const landed = holdWrites();
    const release = holdNeighbors();
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    pressBelow();
    await waitFor(() => expect(page.api.callsTo("GET", neighbors)).toHaveLength(1));
    expect(after().disabled).toBe(true);
    expect(archiving().disabled).toBe(true);
    landed();
    await waitFor(() => expect(composerSays()).not.toBe(""));
    expect(after().checked).toBe(false);
    release();
    await waitFor(() => expect(where()).toBe("/t/2"));
    expect(page.archives()).toEqual([]);
  });

  it("says beside Send nothing of a failure before the send's own way on", async () => {
    await openPlain("below");
    const { reply, described } = refusal("internal", "the archive broke");
    page.api.on("POST", actionsPath, reply);
    fireEvent.click(screen.getByRole("button", { name: archiveAllName }));
    const head = screen.getByRole("heading", { level: 1 }).closest("header") as HTMLElement;
    await within(head).findByRole("alert");
    // Asking before the send fails, so the page asks again once it lands,
    // which is held, keeping the page on the thread.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    page.api.on("GET", neighbors, async () => {
      asked += 1;
      if (asked === 1) {
        return failure("internal", "the list broke");
      }
      await held;
      return { body: { below: next } };
    });
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(asked).toBe(2));
    await waitFor(() => expect(composerSays()).not.toBe(""));
    expect(composerSays()).not.toContain(described);
    release();
    await waitFor(() => expect(where()).toBe("/t/2"));
  });

  it("says beside Send why a send's way on failed, after what was sent", async () => {
    await openPlain("below");
    const { reply, described } = refusal("internal", "the list broke");
    page.api.on("GET", neighbors, reply);
    fireEvent.change(textBox(), { target: { value: "First." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    await waitFor(() => expect(textBox().value).toBe(""));
    await waitFor(() => expect(composerSays()).toContain(described));
    expect(composerSays()).not.toBe(described);
    expect(where()).toBe(path);
  });

  it("holds Send back while the page moves to another thread, so no send loses its way on", async () => {
    await openPlain("list");
    const release = holdNeighbors();
    pressBelow();
    await waitFor(() => expect(page.api.callsTo("GET", neighbors)).toHaveLength(1));
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    expect(sendButton().disabled).toBe(true);
    fireEvent.keyDown(textBox(), { key: "Enter", ctrlKey: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page.writes()).toEqual([]);
    release();
    await waitFor(() => expect(where()).toBe("/t/2"));
  });

  it("holds Thread above and Thread below back while a message that will archive is on its way", async () => {
    keeps("below", true);
    serveNext();
    const state = await page.open(
      { thread: threadSummary({ unread: 0 }), messages: [message(1)] },
      { from: list },
    );
    page.serveWrites(state);
    const release = holdWrites(state);
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    for (const name of ["Thread above", "Thread below"]) {
      expect(screen.getByRole<HTMLButtonElement>("button", { name }).disabled).toBe(true);
    }
    screen.getByRole("heading", { level: 1 }).focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "]" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(where()).toBe(path);
    release();
    await waitFor(() => expect(where()).toBe("/t/2"));
    expect(page.archives()).toHaveLength(1);
  });

  it("archives a message sent past what the page had loaded only once the page has loaded through it, and no further than it shows", async () => {
    keeps("below", true);
    serveNext();
    const state = await page.open(
      { thread: threadSummary({ unread: 0 }), messages: [message(1)] },
      { from: list },
    );
    page.serveWrites(state);
    // The agent wrote meanwhile, and the page has not loaded it.
    state.thread = { ...state.thread, last_seq: 2, message_count: 2 };
    state.messages = [...state.messages, message(2, { text: "Agent note" })];
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    // Stale, it offers what arrived, and sends once it shows.
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    await pressShow(
      await within(screen.getByRole("alert")).findByRole("button", { name: "Show 1 new message" }),
    );
    await screen.findByText("Agent note");
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    // The thread loads no further while the retry lands, as on a slow
    // connection, and the agent writes again once it has.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    page.api.on("GET", path, async (call) => {
      await held;
      return page.threadReply(state, call);
    });
    page.api.on("POST", actionsPath, () => {
      // Archived only once the page shows what it archives.
      expect(screen.getByText("Agent later")).toBeTruthy();
      return { body: { acted: [{ thread_id: 41 }], declined: [], kept: [] } };
    });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(2));
    state.thread = { ...state.thread, last_seq: 4, message_count: 4 };
    state.messages = [...state.messages, message(4, { text: "Agent later" })];
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.archives()).toEqual([]);
    release();
    await waitFor(() => expect(where()).toBe("/t/2"));
    expect(page.seenThrough()).toEqual([1, 2]);
    expect(page.archives().map((call) => call.body)).toEqual([{ through: 4 }]);
  });

  it("archives nothing with e while a message is on its way, then archives once it lands", async () => {
    // No ask is open, so e could archive but for the message on its way.
    keeps("below", true);
    serveNext();
    const state = await page.open(
      { thread: threadSummary({ unread: 0 }), messages: [message(1)] },
      { from: list },
    );
    page.serveWrites(state);
    const release = holdWrites(state);
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    screen.getByRole("heading", { level: 1 }).focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "e" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.archives()).toEqual([]);
    release();
    await waitFor(() => expect(where()).toBe("/t/2"));
    expect(page.archives()).toHaveLength(1);
  });

  it.each([
    ["lands", () => written(2)],
    ["is refused", () => failure("internal", "the server broke")],
  ])(
    "holds After sending while a message is on its way, and frees it once the write %s",
    async (_, reply) => {
      await openPlain("stay");
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      page.api.on("POST", `${path}/messages`, async () => {
        await held;
        return reply();
      });
      fireEvent.change(textBox(), { target: { value: "Noted." } });
      fireEvent.click(sendButton());
      await waitFor(() => expect(page.writes()).toHaveLength(1));
      expect(after().disabled).toBe(true);
      expect(archiving().disabled).toBe(true);
      release();
      await waitFor(() => expect(after().disabled).toBe(false));
      expect(archiving().disabled).toBe(false);
      expect(where()).toBe(path);
    },
  );

  it("neither goes back nor leaves a notice when the write lands after the page was left", async () => {
    await opened(undefined);
    const release = holdWrites();
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    fireEvent.click(screen.getAllByRole("link", { name: "Back to threads" })[0] as HTMLElement);
    await screen.findByRole("heading", { level: 1, name: "Threads" });
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(where()).toBe(list);
    expect(listSays()).toBe("");
    // No notice waits for a later list either.
    cleanup();
    renderAt("/");
    await waitFor(() => expect(document.querySelector(".empty")).not.toBeNull());
    expect(listSays()).toBe("");
  });

  it("stays on the page once staying is chosen, a choice this device keeps", async () => {
    await opened(undefined);
    choose("stay");
    expect(after().checked).toBe(false);
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await within(screen.getByRole("region", { name: "Reply" })).findByRole("status");
    expect(where()).toBe(path);
    cleanup();
    renderAt(path);
    await screen.findByRole("heading", { level: 1 });
    expect(after().checked).toBe(false);
  });

  it.each([
    ["refused", failure("invalid_input", "must not hold control characters", { field: "text" })],
    ["stale", failure("stale", "other messages landed", { missed: [message(2)] })],
  ])("stays on the page with the draft when the write is %s", async (_, refusal) => {
    await opened("list");
    page.api.on("POST", `${path}/messages`, refusal);
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    expect(where()).toBe(path);
    expect(textBox().value).toBe("Noted.");
  });

  it("goes back by default where the browser refuses storage, and holds a choice while open", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage is disabled.", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is disabled.", "SecurityError");
    });
    const state = await page.open(
      { thread: threadSummary({ unread: 0 }), messages: [message(1)] },
      { from: list },
    );
    page.serveWrites(state);
    expect(after().checked).toBe(true);
    choose("stay");
    expect(after().checked).toBe(false);
    fireEvent.change(textBox(), { target: { value: "Noted." } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    await waitFor(() => expect(textBox().value).toBe(""));
    expect(where()).toBe(path);
    expect(after().checked).toBe(false);
  });
});
