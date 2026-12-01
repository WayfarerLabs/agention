import { maxLinks, type ThreadDraft } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { threadKey } from "../../drafts/device.ts";
import { keepAs, message, operatorMessage, type Reply } from "../../test-support.tsx";
import { option, path, textBox, ThreadPageTest, written } from "./thread-test-support.tsx";

// The composer's pull requests and branches: the git control beside Attach,
// its form, and the list it fills, kept in the draft and sent with the
// message.

let page: ThreadPageTest;

beforeEach(() => {
  page = new ThreadPageTest();
});

afterEach(() => {
  cleanup();
  expect(page.api.unhandled).toEqual([]);
});

const composer = () => within(screen.getByRole("region", { name: "Reply" }));
const control = () =>
  composer().getByRole<HTMLButtonElement>("button", { name: "Add pull requests and branches" });
const field = () =>
  composer().getByRole<HTMLInputElement>("textbox", { name: "Pull request or branch" });
const list = () => composer().queryByRole("list", { name: "Pull requests and branches to send" });
const entries = () =>
  within(list() ?? document.createElement("ul"))
    .queryAllByRole("listitem")
    .map((item) => item.textContent?.replace(/Remove$/, ""));
const removeButton = (shortForm: string) =>
  composer().getByRole<HTMLButtonElement>("button", { name: `Remove ${shortForm}` });
const sendButton = () => composer().getByRole<HTMLButtonElement>("button", { name: "Send" });

// add writes an entry into the open form and adds it.
function add(written: string, by: "Enter" | "Add" = "Add") {
  fireEvent.change(field(), { target: { value: written } });
  if (by === "Enter") {
    fireEvent.keyDown(field(), { key: "Enter" });
  } else {
    fireEvent.click(composer().getByRole("button", { name: "Add" }));
  }
}

const pullUrl = "https://github.com/acme/app/pull/135/files";
const pull = { repo: "acme/app", number: 135, url: "https://github.com/acme/app/pull/135" };
const branch = { repo: "acme/app", branch: "fix/links" };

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

describe("the composer's pull requests and branches", () => {
  it("adds a pull request from its URL and a branch from its short form, and sends them alone", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", `${path}/messages`, written(2));
    expect(control().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(control());
    expect(control().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(field());
    add(pullUrl, "Enter");
    expect(field().value).toBe("");
    add("acme/app:fix/links");
    expect(entries()).toEqual(["acme/app#135", "acme/app:fix/links"]);
    expect(sendButton().disabled).toBe(false);
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.bodies()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ pull_requests: [pull], branches: [branch] });
    expect(page.bodies()[0]).not.toHaveProperty("text");
    await waitFor(() => expect(list()).toBeNull());
  });

  it("refuses what it cannot read, what it holds already, and more than a message names, saying why", async () => {
    page.api.keepDraft(
      "t.41",
      reply({
        branches: Array.from({ length: maxLinks }, (_, index) => ({
          repo: "acme/app",
          branch: `b${index}`,
        })),
      }),
    );
    await page.openWith([message(1)]);
    await waitFor(() => expect(entries()).toHaveLength(maxLinks));
    fireEvent.click(control());
    for (const written of ["", "not a pull request", "https://gitlab.com/a/b/-/merge_requests/1"]) {
      add(written);
      expect([written, field().getAttribute("aria-invalid")]).toEqual([written, "true"]);
      expect(field().getAttribute("aria-describedby")).toMatch(/error/);
    }
    // Writing clears what was said.
    fireEvent.change(field(), { target: { value: "acme/app#1" } });
    expect(field().getAttribute("aria-invalid")).toBeNull();
    add("acme/app#1");
    add("ACME/app#1");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    add("acme/app:one-too-many");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(entries()).toHaveLength(maxLinks + 1);
  });

  it("removes an entry, moving focus to the next, else the control, and Escape closes the form alone", async () => {
    await page.openWith([message(1)]);
    fireEvent.click(control());
    add("acme/app#1");
    add("acme/app#2");
    fireEvent.click(removeButton("acme/app#1"));
    expect(entries()).toEqual(["acme/app#2"]);
    expect(document.activeElement).toBe(removeButton("acme/app#2"));
    // Escape closes the form from its buttons as from its field.
    fireEvent.keyDown(composer().getByRole("button", { name: "Add" }), { key: "Escape" });
    expect(composer().queryByRole("textbox", { name: "Pull request or branch" })).toBeNull();
    expect(document.activeElement).toBe(control());
    expect(entries()).toEqual(["acme/app#2"]);
    fireEvent.click(removeButton("acme/app#2"));
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(control());
  });

  it("leaves an input method's Enter and Escape to it while it composes", async () => {
    await page.openWith([message(1)]);
    fireEvent.click(control());
    fireEvent.change(field(), { target: { value: "acme/app:機能" } });
    // Each input method's key, as browsers mark it, while it composes.
    for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
      fireEvent.keyDown(field(), { key: "Enter", ...composing });
      fireEvent.keyDown(field(), { key: "Escape", ...composing });
      expect(field().value).toBe("acme/app:機能");
      expect(list()).toBeNull();
    }
    // Composed, a plain Enter adds and a plain Escape closes.
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(entries()).toEqual(["acme/app:機能"]);
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(composer().queryByRole("textbox", { name: "Pull request or branch" })).toBeNull();
  });

  it("keeps the list in the draft, which the page restores", async () => {
    page.api.keepDraft("t.41", reply({ pull_requests: [pull] }));
    await page.openWith([message(1)]);
    await waitFor(() => expect(entries()).toEqual(["acme/app#135"]));
    fireEvent.click(control());
    add("acme/app:fix/links");
    await waitFor(() =>
      expect(page.api.drafts.get("t.41")?.draft).toMatchObject({
        pull_requests: [pull],
        branches: [branch],
      }),
    );
  });

  it("sends the list again on a retry, and once one lands leaves only what was added since", async () => {
    await page.openWith([message(1)]);
    let attempts = 0;
    let answer: (reply: Reply) => void = () => {};
    page.api.on("POST", `${path}/messages`, () =>
      attempts++ === 0
        ? { status: 502, text: "<h1>Bad gateway</h1>" }
        : new Promise<Reply>((resolve) => (answer = resolve)),
    );
    fireEvent.click(control());
    add(pullUrl);
    fireEvent.click(sendButton());
    await composer().findByRole("alert");
    expect(entries()).toEqual(["acme/app#135"]);
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.bodies()).toHaveLength(2));
    const [first, second] = page.bodies();
    expect(second).toMatchObject({ pull_requests: [pull], request_id: first?.request_id });
    // Added while the send is on its way, it stays.
    add("acme/app:fix/links");
    act(() => answer(written(2)));
    await waitFor(() => expect(entries()).toEqual(["acme/app:fix/links"]));
    expect(textBox().value).toBe("");
  });
});

describe("an edit's pull requests and branches", () => {
  const editing = () =>
    page.openWith([
      message(1),
      operatorMessage(2, { text: "Use SQLite.", pull_requests: [pull], branches: [branch] }),
    ]);

  it("loads the message's into the list, sending the list as it stands", async () => {
    await editing();
    fireEvent.click(option(2, "Edit"));
    await waitFor(() => expect(entries()).toEqual(["acme/app#135", "acme/app:fix/links"]));
    fireEvent.click(removeButton("acme/app#135"));
    page.api.on("POST", `${path}/messages`, written(3));
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.bodies()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ replaces: 2, branches: [branch] });
    expect(page.bodies()[0]).not.toHaveProperty("pull_requests");
  });

  it("waits while the draft names a pull request, as for any other draft", async () => {
    page.api.keepDraft("t.41", reply({ basis: 2, pull_requests: [pull] }));
    await editing();
    await waitFor(() => expect(entries()).toEqual(["acme/app#135"]));
    expect(option(2, "Edit")).toHaveProperty("disabled", true);
    fireEvent.click(removeButton("acme/app#135"));
    expect(option(2, "Edit")).toHaveProperty("disabled", false);
  });

  it("sends the pull requests and branches an edit kept before drafts held them", async () => {
    // As a release that kept an edit's pull requests and branches whole in
    // what it keeps left a copy on this device.
    keepAs(threadKey(41), {
      base: 0,
      at: Date.now(),
      // The draft as that release kept it, which this one reads.
      draft: {
        text: "Use SQLite.",
        detail: "",
        details_open: false,
        settles: false,
        basis: 2,
        files: [],
        staged: { kind: "edit", replaces: 2, kept: { pull_requests: [pull], branches: [branch] } },
      } as unknown as ThreadDraft,
    });
    await editing();
    await waitFor(() => expect(entries()).toEqual(["acme/app#135", "acme/app:fix/links"]));
    page.api.on("POST", `${path}/messages`, written(3));
    fireEvent.click(sendButton());
    await waitFor(() => expect(page.bodies()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({
      replaces: 2,
      pull_requests: [pull],
      branches: [branch],
    });
  });

  it("takes out of the list what it loaded as it empties the boxes when removed, keeping what was added", async () => {
    await editing();
    fireEvent.click(option(2, "Edit"));
    await waitFor(() => expect(entries()).toHaveLength(2));
    fireEvent.click(control());
    add("acme/app#7");
    fireEvent.click(composer().getByRole("button", { name: "Remove" }));
    expect(entries()).toEqual(["acme/app#7"]);
    expect(textBox().value).toBe("");
  });
});
