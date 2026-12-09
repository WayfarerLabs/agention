import type { NewThreadDraft } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeApi, renderAt, sessionSummary } from "../../test-support.tsx";
import { navigate } from "../../router.tsx";
import { endedNoticeTime, keptNoticeTime } from "./KeptDraftNotice.tsx";

// The notice the new-thread sheet leaves on the page beneath as it closes
// holding a draft, with Discard draft.

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
  api.on("GET", "/registrations", { body: { registrations: [] } });
  const session = sessionSummary({ status: { state: "working", updated_at: time } });
  api.on("GET", "/sessions", {
    body: { agents: [{ agent: "builder", tags: [], sessions: [session], truncated: false }] },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  expect(api.unhandled).toEqual([]);
});

const time = "2026-10-27T12:00:00.000Z";
const later = "2026-10-28T12:00:00.000Z";
const key = "s.builder/main";
const upload = "A".repeat(22);

const draft = (overrides: Partial<NewThreadDraft> = {}): NewThreadDraft => ({
  title: "The plan",
  text: "Here it is.",
  detail: "",
  files: [],
  pull_requests: [],
  branches: [],
  ...overrides,
});

// withFile is the session's draft holding an uploaded file, which the server
// removes when asked; removal is the path that removes it.
const removal = `/s/builder/main/uploads/${upload}/remove`;
function withFile() {
  api.keepDraft(
    key,
    draft({
      files: [
        {
          kind: "uploaded",
          upload,
          name: "one.png",
          size: 1000,
          type: "image/png",
          expires_at: later,
        },
      ],
    }),
  );
  api.on("POST", removal, { body: {} });
}

const options = () => screen.getByRole("button", { name: "Options for builder/main" });
const sheet = () => screen.getByRole("dialog", { name: "New thread" });
const notice = () => document.querySelector<HTMLElement>(".kept-draft");
const inNotice = (name: string) => within(notice()!).getByRole("button", { name });
// press presses a button as a pointer does in Chromium, focusing it first.
function press(button: HTMLElement) {
  act(() => button.focus());
  fireEvent.click(button);
}

async function openSheet() {
  fireEvent.click(options());
  fireEvent.click(screen.getByRole("button", { name: "New thread" }));
  return sheet();
}

// closeWithDraft opens the sheet on the session's draft and closes it once
// the sheet shows it.
async function closeWithDraft() {
  renderAt("/sessions");
  await screen.findByRole("button", { name: "Options for builder/main" });
  await openSheet();
  await waitFor(() =>
    expect(within(sheet()).getByLabelText<HTMLInputElement>("Title").value).toBe("The plan"),
  );
  fireEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(notice()).not.toBeNull());
}

describe("the kept draft's notice", () => {
  it("shows as the sheet closes holding a draft, leaving focus where the sheet sends it", async () => {
    api.keepDraft(key, draft());
    await closeWithDraft();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(options());
    expect(within(notice()!).getByRole("status")).toBeDefined();
    expect(inNotice("Discard draft")).toBeDefined();
    expect(api.drafts.get(key)?.draft).toEqual(draft());
  });

  it("shows nothing as an empty sheet closes", async () => {
    renderAt("/sessions");
    await screen.findByRole("button", { name: "Options for builder/main" });
    await openSheet();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(notice()).toBeNull();
  });

  it("discards the draft at once as the sheet does, removing its files and its mark, then says so for a moment alone", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    withFile();
    await closeWithDraft();
    expect(await screen.findByTitle("New thread draft")).toBeDefined();
    await waitFor(() => expect(inNotice("Discard draft").hasAttribute("disabled")).toBe(false));
    press(inNotice("Discard draft"));
    await waitFor(() => expect(api.callsTo("POST", removal)).toHaveLength(1));
    expect(api.callsTo("POST", "/s/builder/main/draft/discard")).toHaveLength(1);
    expect(api.drafts.get(key)?.draft).toBeUndefined();
    await waitFor(() => expect(screen.queryByTitle("New thread draft")).toBeNull());
    // The notice stays a moment to say so, with no button, focus gone back
    // where it came from, and goes even with the pointer over it.
    expect(within(notice()!).queryAllByRole("button")).toEqual([]);
    expect(document.activeElement).toBe(options());
    act(() => vi.advanceTimersByTime(endedNoticeTime / 2));
    fireEvent.pointerEnter(notice()!);
    fireEvent.pointerLeave(notice()!);
    fireEvent.pointerEnter(notice()!);
    act(() => vi.advanceTimersByTime(endedNoticeTime / 2 - 100));
    expect(notice()).not.toBeNull();
    act(() => vi.advanceTimersByTime(200));
    expect(notice()).toBeNull();
  });

  it("waits for a discard on its way, Dismiss included, so its files still go", async () => {
    withFile();
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    api.on("POST", "/s/builder/main/draft/discard", async () => {
      await answered;
      return { body: api.keepDraft(key, undefined) };
    });
    await closeWithDraft();
    await waitFor(() => expect(inNotice("Discard draft").hasAttribute("disabled")).toBe(false));
    press(inNotice("Discard draft"));
    await waitFor(() =>
      expect(api.callsTo("POST", "/s/builder/main/draft/discard")).toHaveLength(1),
    );
    expect(inNotice("Dismiss").hasAttribute("disabled")).toBe(true);
    fireEvent.click(inNotice("Dismiss"));
    expect(notice()).not.toBeNull();
    answer();
    await waitFor(() => expect(api.callsTo("POST", removal)).toHaveLength(1));
    expect(api.drafts.get(key)?.draft).toBeUndefined();
    await waitFor(() => expect(within(notice()!).queryAllByRole("button")).toEqual([]));
  });

  it("still removes a discard's files when the page moves on before its answer", async () => {
    withFile();
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    api.on("POST", "/s/builder/main/draft/discard", async () => {
      await answered;
      return { body: api.keepDraft(key, undefined) };
    });
    await closeWithDraft();
    await waitFor(() => expect(inNotice("Discard draft").hasAttribute("disabled")).toBe(false));
    press(inNotice("Discard draft"));
    await waitFor(() =>
      expect(api.callsTo("POST", "/s/builder/main/draft/discard")).toHaveLength(1),
    );
    act(() => navigate("/threads"));
    await waitFor(() => expect(notice()).toBeNull());
    answer();
    await waitFor(() => expect(api.callsTo("POST", removal)).toHaveLength(1));
    expect(api.drafts.get(key)?.draft).toBeUndefined();
  });

  it("keeps the newer draft when the draft changed elsewhere, moving focus to Dismiss", async () => {
    api.keepDraft(key, draft());
    await closeWithDraft();
    await waitFor(() => expect(inNotice("Discard draft").hasAttribute("disabled")).toBe(false));
    api.keepDraft(key, draft({ title: "Changed elsewhere" }));
    press(inNotice("Discard draft"));
    await waitFor(() => expect(document.activeElement).toBe(inNotice("Dismiss")));
    expect(api.drafts.get(key)?.draft).toMatchObject({ title: "Changed elsewhere" });
    expect(inNotice("Discard draft")).toBeDefined();
  });

  it("offers nothing more once the draft ended elsewhere, giving focus back", async () => {
    api.keepDraft(key, draft());
    await closeWithDraft();
    await waitFor(() => expect(inNotice("Discard draft").hasAttribute("disabled")).toBe(false));
    api.keepDraft(key, undefined);
    press(inNotice("Discard draft"));
    await waitFor(() => expect(within(notice()!).queryAllByRole("button")).toEqual([]));
    expect(document.activeElement).toBe(options());
    expect(api.drafts.get(key)?.draft).toBeUndefined();
  });

  it("offers Discard draft again when the read after a refused discard fails", async () => {
    api.keepDraft(key, draft());
    await closeWithDraft();
    await waitFor(() => expect(inNotice("Discard draft").hasAttribute("disabled")).toBe(false));
    api.keepDraft(key, draft({ title: "Changed elsewhere" }));
    api.on("GET", "/s/builder/main/draft", () => Promise.reject(new TypeError("Failed to fetch")));
    press(inNotice("Discard draft"));
    await waitFor(() => expect(document.activeElement).toBe(inNotice("Dismiss")));
    expect(inNotice("Discard draft")).toBeDefined();
    expect(api.drafts.get(key)?.draft).toMatchObject({ title: "Changed elsewhere" });
  });

  it("goes as the sheet opens again, the sheet holding the draft", async () => {
    api.keepDraft(key, draft());
    await closeWithDraft();
    await openSheet();
    expect(notice()).toBeNull();
    await waitFor(() =>
      expect(within(sheet()).getByLabelText<HTMLInputElement>("Title").value).toBe("The plan"),
    );
  });

  it("shows and goes as well from New thread in the banner, over the thread list", async () => {
    api.keepDraft(key, draft());
    renderAt("/");
    const launch = await screen.findByRole("button", { name: "New thread on a session" });
    const pick = async () => {
      fireEvent.click(launch);
      const picker = await screen.findByRole("dialog", { name: "New thread on a session" });
      fireEvent.click((await within(picker).findAllByRole("option"))[0] as HTMLElement);
    };
    await pick();
    await waitFor(() =>
      expect(within(sheet()).getByLabelText<HTMLInputElement>("Title").value).toBe("The plan"),
    );
    fireEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(document.activeElement).toBe(launch);
    await pick();
    expect(notice()).toBeNull();
  });

  it("goes as the page goes to another path", async () => {
    api.keepDraft(key, draft());
    await closeWithDraft();
    act(() => navigate("/threads"));
    await waitFor(() => expect(notice()).toBeNull());
  });

  it("goes when dismissed, focus going back where it came from", async () => {
    api.keepDraft(key, draft());
    await closeWithDraft();
    const dismiss = inNotice("Dismiss");
    act(() => dismiss.focus());
    fireEvent.click(dismiss);
    expect(notice()).toBeNull();
    expect(document.activeElement).toBe(options());
  });

  it("returns focus where it last entered from after leaving and re-entering the notice", async () => {
    api.keepDraft(key, draft());
    await closeWithDraft();
    await waitFor(() => expect(inNotice("Discard draft").hasAttribute("disabled")).toBe(false));
    const launch = screen.getByRole("button", { name: "New thread on a session" });
    act(() => inNotice("Discard draft").focus());
    act(() => launch.focus());
    act(() => inNotice("Discard draft").focus());
    // Moving between controls inside the notice keeps the outside control as the return target.
    act(() => inNotice("Dismiss").focus());
    fireEvent.click(inNotice("Dismiss"));
    expect(notice()).toBeNull();
    expect(document.activeElement).toBe(launch);
  });

  it("goes by itself, but not while focus is in it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.keepDraft(key, draft());
    await closeWithDraft();
    const dismiss = inNotice("Dismiss");
    act(() => dismiss.focus());
    act(() => vi.advanceTimersByTime(keptNoticeTime * 2));
    expect(notice()).not.toBeNull();
    act(() => options().focus());
    act(() => vi.advanceTimersByTime(keptNoticeTime - 100));
    expect(notice()).not.toBeNull();
    act(() => vi.advanceTimersByTime(200));
    expect(notice()).toBeNull();
  });

  it("goes by itself after a discard, focus having gone elsewhere while it was on its way", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.keepDraft(key, draft());
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    api.on("POST", "/s/builder/main/draft/discard", async () => {
      await answered;
      return { body: api.keepDraft(key, undefined) };
    });
    await closeWithDraft();
    await waitFor(() => expect(inNotice("Discard draft").hasAttribute("disabled")).toBe(false));
    press(inNotice("Discard draft"));
    await waitFor(() =>
      expect(api.callsTo("POST", "/s/builder/main/draft/discard")).toHaveLength(1),
    );
    act(() => options().focus());
    await act(async () => answer());
    await waitFor(() => expect(api.drafts.get(key)?.draft).toBeUndefined());
    act(() => vi.advanceTimersByTime(keptNoticeTime + 100));
    expect(notice()).toBeNull();
  });

  it("leaves focus where it is after a discard from a press that takes none, and goes by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.keepDraft(key, draft());
    await closeWithDraft();
    await waitFor(() => expect(inNotice("Discard draft").hasAttribute("disabled")).toBe(false));
    act(() => options().focus());
    // As Safari and a touch press a button: without focusing it.
    fireEvent.click(inNotice("Discard draft"));
    await waitFor(() => expect(api.drafts.get(key)?.draft).toBeUndefined());
    await waitFor(() =>
      expect(within(notice()!).queryByRole("button", { name: "Discard draft" })).toBeNull(),
    );
    expect(document.activeElement).toBe(options());
    act(() => vi.advanceTimersByTime(keptNoticeTime + 100));
    expect(notice()).toBeNull();
  });

  it("stays past its time while the pointer is over it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.keepDraft(key, draft());
    await closeWithDraft();
    fireEvent.pointerEnter(notice()!);
    act(() => vi.advanceTimersByTime(keptNoticeTime * 2));
    expect(notice()).not.toBeNull();
    fireEvent.pointerLeave(notice()!);
    act(() => vi.advanceTimersByTime(keptNoticeTime - 100));
    expect(notice()).not.toBeNull();
    act(() => vi.advanceTimersByTime(200));
    expect(notice()).toBeNull();
  });
});
