import type { SessionSummary } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Call,
  FakeApi,
  type FakeUpload,
  failure,
  fileDrag,
  installRecorder,
  installUploads,
  operatorMessage,
  type Reply,
  renderAt,
  settle,
  sessionSummary,
  threadAnswer,
  threadSummary,
  titled,
  uploadAnswer,
  voiceOn,
} from "../../test-support.tsx";
import { shortcutsChoice } from "../../keyboard.tsx";
import { navigate } from "../../router.tsx";

// The new-thread sheet's files and dictation, which work as the composer's
// do (AttachList.test.tsx and Dictation.test.tsx test those at length); the
// sheet's other behavior is in Sessions.test.tsx.

let api: FakeApi;
let uploads: FakeUpload[];

beforeEach(() => {
  api = new FakeApi();
  api.on("GET", "/registrations", { body: { registrations: [] } });
  uploads = installUploads();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
  expect(api.unhandled).toEqual([]);
});

const time = "2026-10-27T12:00:00.000Z";
const ref = (n: number) => String(n).padStart(22, "A");
const sessionPath = "/s/builder/main";

async function openSheet({ strict = false } = {}) {
  const session: SessionSummary = sessionSummary({
    status: { state: "working", updated_at: time },
  });
  api.on("GET", "/sessions", {
    body: { agents: [{ agent: "builder", tags: [], sessions: [session], truncated: false }] },
  });
  renderAt("/sessions", null, { strict });
  fireEvent.click(await screen.findByRole("button", { name: "Options for builder/main" }));
  fireEvent.click(screen.getByRole("button", { name: "New thread" }));
  return screen.getByRole("dialog", { name: "New thread" });
}

const sheet = () => screen.getByRole("dialog", { name: "New thread" });
const control = (name: string) => within(sheet()).getByRole<HTMLButtonElement>("button", { name });
const box = (label: string) => within(sheet()).getByLabelText<HTMLTextAreaElement>(label);
const listed = () =>
  Array.from(
    within(sheet())
      .queryByRole("list", { name: "Files to send" })
      ?.querySelectorAll(".file-name") ?? [],
    (name) => name.textContent,
  );

function file(name: string, type = "image/png"): File {
  return new File([new Uint8Array(1000)], name, { type });
}

// choose chooses files in Attach's picker.
function choose(...files: File[]) {
  fireEvent.click(control("Attach files"));
  const picker = sheet().querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(picker, { target: { files } });
}

// The path that removes the upload ref(n).
const removal = (n: number) => `${sessionPath}/uploads/${ref(n)}/remove`;

// uploaded answers the upload uploads[index] is, as landed as ref(n), which
// the server then removes when asked.
function uploaded(index: number, n: number) {
  const upload = uploads[index]!;
  api.on("POST", removal(n), { body: {} });
  upload.respond(uploadAnswer(ref(n), upload.query.get("name") ?? "", 1000));
}

function write(title: string, text: string) {
  fireEvent.change(within(sheet()).getByLabelText("Title"), { target: { value: title } });
  fireEvent.change(box("Message"), { target: { value: text } });
}

describe("the new-thread sheet's files", () => {
  it("uploads a file chosen with Attach to the session, and Send waits for it", async () => {
    await openSheet();
    write("The plan", "Here it is.");
    choose(file("plan.png"));
    expect(listed()).toEqual(["plan.png"]);
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(new URL(uploads[0]!.url, "https://agention.test").pathname).toBe(
      `/api/web${sessionPath}/uploads`,
    );
    expect(control("Send").disabled).toBe(true);
    const hold = document.getElementById(control("Send").getAttribute("aria-describedby") ?? "");
    expect(hold).not.toBeNull();
    uploaded(0, 1);
    await waitFor(() => expect(control("Send").disabled).toBe(false));
    expect(control("Send").getAttribute("aria-describedby")).toBeNull();
  });

  it("attaches an image pasted into either box, inserting no text", async () => {
    await openSheet();
    const pasted = fireEvent.paste(box("Message"), {
      clipboardData: { files: [file("image.png")], types: ["Files"] },
    });
    expect(pasted).toBe(false);
    fireEvent.paste(box("Details"), {
      clipboardData: { files: [file("image.jpg", "image/jpeg")], types: ["Files"] },
    });
    expect(listed()).toHaveLength(2);
    expect(listed().every((name) => name?.startsWith("pasted-"))).toBe(true);
    expect(box("Message").value).toBe("");
  });

  it("attaches files dropped anywhere on the sheet, covering it while they are dragged over", async () => {
    await openSheet();
    const drag = fileDrag([file("plan.png")]);
    const overlay = () => sheet().querySelector(".drop-overlay");
    fireEvent.dragEnter(within(sheet()).getByLabelText("Title"), drag);
    expect(overlay()).not.toBeNull();
    expect(fireEvent.drop(box("Details"), drag)).toBe(false);
    expect(overlay()).toBeNull();
    expect(listed()).toEqual(["plan.png"]);
    expect(box("Details").value).toBe("");
    await waitFor(() => expect(uploads).toHaveLength(1));
  });

  it("takes nothing dropped on the backdrop around the sheet", async () => {
    await openSheet();
    const drag = fileDrag([file("plan.png")]);
    // The backdrop is the dialog's own, so a drag over it is over the dialog.
    fireEvent.dragEnter(sheet(), drag);
    expect(sheet().querySelector(".drop-overlay")).toBeNull();
    expect(fireEvent.drop(sheet(), drag)).toBe(false);
    expect(listed()).toEqual([]);
    expect(uploads).toEqual([]);
  });

  it("removes a file, and its upload from the server", async () => {
    await openSheet();
    choose(file("one.png"), file("two.png"));
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploaded(0, 1);
    await waitFor(() => expect(uploads).toHaveLength(2));
    fireEvent.click(control("Remove one.png"));
    expect(listed()).toEqual(["two.png"]);
    // Once the draft holds it no longer.
    await waitFor(() => expect(api.callsTo("POST", removal(1))).toHaveLength(1), {
      timeout: 4000,
    });
    // Focus moves to the next file's Remove.
    expect(document.activeElement).toBe(control("Remove two.png"));
  });

  it("starts the thread with the files, in order, and opens it", async () => {
    await openSheet();
    write("The plan", "Here it is.");
    choose(file("one.png"), file("two.png"));
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploaded(0, 1);
    await waitFor(() => expect(uploads).toHaveLength(2));
    uploaded(1, 2);
    api.on("POST", `${sessionPath}/threads`, { body: { thread_id: 43, seq: 1 } });
    api.on("GET", "/t/43", {
      body: threadAnswer(threadSummary({ id: 43, title: "The plan", unread: 0 }), [
        operatorMessage(1, { text: "Here it is." }),
      ]),
    });
    await waitFor(() => expect(control("Send").disabled).toBe(false));
    fireEvent.click(control("Send"));
    await screen.findByRole("heading", { level: 1, name: titled("The plan") });
    const [sent] = api.callsTo("POST", `${sessionPath}/threads`) as [Call];
    expect(sent.body).toMatchObject({
      title: "The plan",
      text: "Here it is.",
      attachments: [
        { upload: ref(1), name: "one.png" },
        { upload: ref(2), name: "two.png" },
      ],
    });
  });

  it("marks a file whose upload a refusal names as expired, for Upload again", async () => {
    await openSheet();
    write("The plan", "Here it is.");
    choose(file("one.png"));
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploaded(0, 1);
    api.on(
      "POST",
      `${sessionPath}/threads`,
      failure("invalid_input", "names no upload of yours", { field: "attachments.0.upload" }),
    );
    await waitFor(() => expect(control("Send").disabled).toBe(false));
    fireEvent.click(control("Send"));
    await within(sheet()).findByRole("button", { name: "Upload again one.png" });
    expect(control("Send").disabled).toBe(true);
  });

  it("keeps its uploads in the draft when it closes, showing them when it opens again", async () => {
    await openSheet();
    choose(file("one.png"));
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploaded(0, 1);
    await within(sheet()).findByText("Uploaded");
    await waitFor(() =>
      expect(api.drafts.get("s.builder/main")?.draft).toMatchObject({
        files: [{ kind: "uploaded", upload: ref(1), name: "one.png" }],
      }),
    );
    fireEvent.click(control("Close"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Options for builder/main" }));
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    await waitFor(() => expect(listed()).toEqual(["one.png"]));
    expect(api.callsTo("POST", removal(1))).toEqual([]);
  });

  it("removes its uploads once Discard draft ends the draft", async () => {
    await openSheet();
    choose(file("one.png"));
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploaded(0, 1);
    await within(sheet()).findByText("Uploaded");
    await waitFor(() => expect(api.drafts.get("s.builder/main")?.draft).toBeDefined());
    fireEvent.click(control("Discard draft"));
    await waitFor(() => expect(api.callsTo("POST", removal(1))).toHaveLength(1));
    expect(api.drafts.get("s.builder/main")?.draft).toBeUndefined();
    expect(listed()).toEqual([]);
  });
});

describe("the new-thread sheet's draft", () => {
  it("opens with the session's draft, marks the session's row, and Close keeps it", async () => {
    api.keepDraft("s.builder/main", {
      title: "The plan",
      text: "Here it is.",
      detail: "",
      files: [],
      pull_requests: [],
      branches: [],
    });
    await openSheet();
    await waitFor(() => expect(box("Message").value).toBe("Here it is."));
    expect(within(sheet()).getByLabelText<HTMLInputElement>("Title").value).toBe("The plan");
    fireEvent.click(control("Close"));
    expect(await screen.findByTitle("New thread draft")).toBeDefined();
    expect(api.standing("s.builder/main")).toEqual({ revision: 1, live: true });
  });

  it("starts the thread from the draft's revision, which ends it", async () => {
    await openSheet();
    write("The plan", "Here it is.");
    await waitFor(() => expect(api.standing("s.builder/main").live).toBe(true), { timeout: 4000 });
    api.on("POST", `${sessionPath}/threads`, { body: { thread_id: 43, seq: 1 } });
    api.on("GET", "/t/43", {
      body: threadAnswer(threadSummary({ id: 43, unread: 0 }), [operatorMessage(1)]),
    });
    fireEvent.click(control("Send"));
    await waitFor(() => expect(api.standing("s.builder/main").live).toBe(false));
    expect(api.callsTo("POST", `${sessionPath}/threads`)[0]?.body).toMatchObject({
      draft_revision: api.standing("s.builder/main").revision - 1,
    });
  });

  it("keeps what is written while Discard draft is on its way, as a draft of its own", async () => {
    api.keepDraft("s.builder/main", {
      title: "Old",
      text: "Not needed",
      detail: "",
      files: [],
      pull_requests: [],
      branches: [],
    });
    let release: () => void = () => {};
    const answer = new Promise<void>((resolve) => (release = resolve));
    api.on("POST", `${sessionPath}/draft/discard`, async () => {
      await answer;
      return { body: api.keepDraft("s.builder/main", undefined) };
    });
    await openSheet();
    await waitFor(() => expect(box("Message").value).toBe("Not needed"));
    fireEvent.click(control("Discard draft"));
    await waitFor(() => expect(box("Message").value).toBe(""));
    write("New", "Written meanwhile");
    await act(release);
    await waitFor(
      () => expect(api.drafts.get("s.builder/main")?.draft).toMatchObject({ title: "New" }),
      { timeout: 4000 },
    );
    expect(api.callsTo("POST", `${sessionPath}/draft`).at(-1)?.body).toMatchObject({
      revision: 2,
    });
    expect(box("Message").value).toBe("Written meanwhile");
  });

  it("moves focus to Title when Discard draft removes itself", async () => {
    api.keepDraft("s.builder/main", {
      title: "Old",
      text: "Not needed",
      detail: "",
      files: [],
      pull_requests: [],
      branches: [],
    });
    await openSheet();
    await waitFor(() => expect(box("Message").value).toBe("Not needed"));
    const discard = control("Discard draft");
    act(() => discard.focus());
    fireEvent.click(discard);
    await waitFor(() =>
      expect(within(sheet()).queryByRole("button", { name: "Discard draft" })).toBeNull(),
    );
    expect(document.activeElement).toBe(within(sheet()).getByLabelText("Title"));
  });

  it("keeps what is written while the start is on its way as the next draft", async () => {
    await openSheet();
    let release: () => void = () => {};
    const answer = new Promise<void>((resolve) => (release = resolve));
    api.on("POST", `${sessionPath}/threads`, async () => {
      await answer;
      return { body: { thread_id: 43, seq: 1 } };
    });
    api.on("GET", "/t/43", {
      body: threadAnswer(threadSummary({ id: 43, unread: 0 }), [operatorMessage(1)]),
    });
    write("The plan", "Here it is.");
    fireEvent.click(control("Send"));
    await waitFor(() => expect(api.callsTo("POST", `${sessionPath}/threads`)).toHaveLength(1));
    fireEvent.change(box("Message"), { target: { value: "Here it is, and more." } });
    fireEvent.change(box("Details"), { target: { value: "Written while it went." } });
    await act(release);
    await waitFor(() => expect(window.location.pathname).toBe("/t/43"));
    await waitFor(
      () =>
        expect(api.drafts.get("s.builder/main")?.draft).toEqual({
          title: "",
          text: "Here it is, and more.",
          detail: "Written while it went.",
          files: [],
          pull_requests: [],
          branches: [],
        }),
      { timeout: 4000 },
    );
  });

  it("spends a start of a saved draft whose answer was lost, before it can start again", async () => {
    api.keepDraft("s.builder/main", {
      title: "The plan",
      text: "Here it is.",
      detail: "",
      files: [],
      pull_requests: [],
      branches: [],
    });
    await openSheet();
    await waitFor(() => expect(box("Message").value).toBe("Here it is."));
    api.on("POST", `${sessionPath}/threads`, () =>
      Promise.reject(new TypeError("Failed to fetch")),
    );
    fireEvent.click(control("Send"));
    await waitFor(() => expect(api.callsTo("POST", `${sessionPath}/threads`)).toHaveLength(1));
    await waitFor(() => expect(control("Close").disabled).toBe(false));
    const [lost] = api.callsTo("POST", `${sessionPath}/threads`);
    const lostId = (lost?.body as { request_id: string }).request_id;
    fireEvent.click(control("Close"));
    await waitFor(() => expect(api.spentSends.has(lostId)).toBe(true), { timeout: 4000 });

    // Opened again, the sheet starts the thread as a new write, which the
    // lost one, spent, can no longer land beside.
    api.on("POST", `${sessionPath}/threads`, { body: { thread_id: 43, seq: 1 } });
    api.on("GET", "/t/43", {
      body: threadAnswer(threadSummary({ id: 43, unread: 0 }), [operatorMessage(1)]),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Options for builder/main" }));
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    await waitFor(() => expect(box("Message").value).toBe("Here it is."));
    fireEvent.click(control("Send"));
    await waitFor(() => expect(window.location.pathname).toBe("/t/43"));
    const [first, second] = api
      .callsTo("POST", `${sessionPath}/threads`)
      .map((call) => call.body as { request_id: string; draft_revision: number });
    expect(second?.request_id).not.toBe(first?.request_id);
    expect(second?.draft_revision).toBeGreaterThan(first?.draft_revision ?? Infinity);
  });

  // M220-9: a saved draft A is started as O; browser Back takes the sheet
  // away before O lands; the sheet opens again, its first read held, and
  // shows A from the copy O's page left; Send is pressed.
  async function startedThenBack(): Promise<() => void> {
    api.keepDraft("s.builder/main", {
      title: "Plan",
      text: "A",
      detail: "",
      files: [],
      pull_requests: [],
      branches: [],
    });
    await openSheet();
    await waitFor(() => expect(box("Message").value).toBe("A"));
    let landO = () => {};
    const oLands = new Promise<void>((resolve) => (landO = resolve));
    let starts = 0;
    api.on("POST", `${sessionPath}/threads`, async () => {
      starts += 1;
      if (starts === 1) {
        await oLands;
        return { body: { thread_id: 43, seq: 1 } };
      }
      // The new start commits, and O lands right after it.
      landO();
      return { body: { thread_id: 44, seq: 1 } };
    });
    api.on("GET", "/t/44", {
      body: threadAnswer(threadSummary({ id: 44, unread: 0 }), [operatorMessage(1)]),
    });
    fireEvent.click(control("Send"));
    await waitFor(() => expect(api.callsTo("POST", `${sessionPath}/threads`)).toHaveLength(1));
    act(() => navigate("/"));
    await settle();
    let reads = 0;
    api.on("GET", `${sessionPath}/draft`, () => {
      reads += 1;
      return reads === 1
        ? new Promise<Reply>(() => {})
        : {
            body: {
              ...api.standing("s.builder/main"),
              ...(api.drafts.get("s.builder/main")?.endedBy === undefined
                ? { draft: api.drafts.get("s.builder/main")?.draft }
                : { ended_by: api.drafts.get("s.builder/main")?.endedBy }),
            },
          };
    });
    act(() => navigate("/sessions"));
    fireEvent.click(await screen.findByRole("button", { name: "Options for builder/main" }));
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    await waitFor(() => expect(box("Message").value).toBe("A"));
    return landO;
  }
  const committed = () =>
    api.callsTo("POST", `${sessionPath}/threads`).filter((call) => call.status === 200);

  it("starts one thread when the start the sheet left lands after the new one", async () => {
    await startedThenBack();
    fireEvent.click(control("Send"));
    await waitFor(() => expect(window.location.pathname).toBe("/t/44"));
    await waitFor(() =>
      expect(api.callsTo("POST", `${sessionPath}/threads`)[0]?.status).toBeDefined(),
    );
    expect(committed()).toHaveLength(1);
  });

  // O lands as the sheet settles what it owes, before its save is answered.
  function oLandsDuringSettling(landO: () => void) {
    api.on("POST", `${sessionPath}/draft`, async (call) => {
      landO();
      await waitFor(() =>
        expect(api.callsTo("POST", `${sessionPath}/threads`)[0]?.status).toBe(200),
      );
      const { revision } = call.body as { revision: number };
      return revision === api.standing("s.builder/main").revision
        ? { body: api.keepDraft("s.builder/main", (call.body as { draft: never }).draft) }
        : failure("conflict", "The draft changed.", { field: "revision" });
    });
  }

  it("starts nothing more when the start the sheet left lands first, and closes", async () => {
    oLandsDuringSettling(await startedThenBack());
    fireEvent.click(control("Send"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New thread" })).toBeNull());
    expect(api.callsTo("POST", `${sessionPath}/threads`)).toHaveLength(1);
    expect(committed()).toHaveLength(1);
    expect(api.standing("s.builder/main").live).toBe(false);
    // Its draft ended, the sheet leaves no notice that one is kept.
    expect(document.querySelector(".kept-draft")).toBeNull();
  });

  it("keeps the words changed since that start, saying why, when it lands first", async () => {
    oLandsDuringSettling(await startedThenBack());
    fireEvent.change(box("Message"), { target: { value: "A and more" } });
    fireEvent.click(control("Send"));
    await within(sheet()).findByRole("alert");
    expect(box("Message").value).toBe("A and more");
    expect(api.callsTo("POST", `${sessionPath}/threads`)).toHaveLength(1);
    await waitFor(() =>
      expect(api.drafts.get("s.builder/main")?.draft).toMatchObject({ text: "A and more" }),
    );
  });

  it("posts nothing from a sheet that went while its send was being settled", async () => {
    await startedThenBack();
    // The sheet's save spending O lands, and its answer waits.
    let answerN = () => {};
    const nAnswered = new Promise<void>((resolve) => (answerN = resolve));
    let saves = 0;
    api.on("POST", `${sessionPath}/draft`, async (call) => {
      saves += 1;
      const { revision, draft, pending_sends } = call.body as {
        revision: number;
        draft: never;
        pending_sends?: string[];
      };
      if (revision !== api.standing("s.builder/main").revision) {
        return failure("conflict", "The draft changed.", { field: "revision" });
      }
      for (const id of pending_sends ?? []) {
        api.spentSends.add(id);
      }
      const standing = api.keepDraft("s.builder/main", draft);
      if (saves === 1) {
        await nAnswered;
      }
      return { body: standing };
    });
    fireEvent.click(control("Send"));
    await waitFor(() => expect(saves).toBe(1));
    // Back takes this sheet away too, and a third opens, settles, and sends M.
    act(() => navigate("/"));
    await settle();
    act(() => navigate("/sessions"));
    fireEvent.click(await screen.findByRole("button", { name: "Options for builder/main" }));
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    await waitFor(() => expect(box("Message").value).toBe("A"));
    await waitFor(() => expect(saves).toBe(2));
    fireEvent.click(control("Send"));
    await waitFor(() => expect(window.location.pathname).toBe("/t/44"));
    const starts = () => api.callsTo("POST", `${sessionPath}/threads`);
    expect(starts()).toHaveLength(2);
    // The sheet that went hears its save's answer only now.
    answerN();
    await settle();
    await settle();
    expect(starts()).toHaveLength(2);
  });

  it("saves nothing it sent as a draft of its own, sent before its save", async () => {
    await openSheet();
    api.on("POST", `${sessionPath}/threads`, { body: { thread_id: 43, seq: 1 } });
    api.on("GET", "/t/43", {
      body: threadAnswer(threadSummary({ id: 43, unread: 0 }), [operatorMessage(1)]),
    });
    write("The plan", "Here it is.");
    fireEvent.click(control("Send"));
    await waitFor(() => expect(window.location.pathname).toBe("/t/43"));
    await settle();
    expect(api.callsTo("POST", `${sessionPath}/draft`)).toEqual([]);
    // The start moved the key, which had no draft, on to revision 1, ended.
    expect(api.standing("s.builder/main")).toEqual({ revision: 1, live: false });
  });
});

describe("the new-thread sheet's pull requests and branches", () => {
  const field = () =>
    within(sheet()).getByRole<HTMLInputElement>("textbox", { name: "Pull request or branch" });
  const entries = () =>
    within(sheet())
      .queryAllByRole("listitem")
      .map((item) => item.textContent?.replace(/Remove$/, ""));
  const pull = { repo: "acme/app", number: 135, url: "https://github.com/acme/app/pull/135" };

  it("starts a thread naming only a pull request, from its URL, Escape closing the form alone", async () => {
    await openSheet();
    fireEvent.change(within(sheet()).getByLabelText("Title"), { target: { value: "Review" } });
    expect(control("Send").disabled).toBe(true);
    fireEvent.click(control("Add pull requests and branches"));
    fireEvent.change(field(), { target: { value: pull.url } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(entries()).toEqual(["acme/app#135"]);
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(sheet()).toBeDefined();
    expect(document.activeElement).toBe(control("Add pull requests and branches"));
    api.on("POST", `${sessionPath}/threads`, { body: { thread_id: 43, seq: 1 } });
    api.on("GET", "/t/43", {
      body: threadAnswer(threadSummary({ id: 43, title: "Review", unread: 0 }), [
        operatorMessage(1, { text: undefined, pull_requests: [pull] }),
      ]),
    });
    expect(control("Send").disabled).toBe(false);
    fireEvent.click(control("Send"));
    await screen.findByRole("heading", { level: 1, name: titled("Review") });
    const [sent] = api.callsTo("POST", `${sessionPath}/threads`) as [Call];
    expect(sent.body).toMatchObject({ title: "Review", pull_requests: [pull] });
    expect(sent.body).not.toHaveProperty("text");
  });

  it("keeps its list in the draft when it closes, showing it when it opens again", async () => {
    api.keepDraft("s.builder/main", {
      title: "Review",
      text: "",
      detail: "",
      files: [],
      pull_requests: [pull],
      branches: [{ repo: "acme/app", branch: "main" }],
    });
    await openSheet();
    await waitFor(() => expect(entries()).toEqual(["acme/app#135", "acme/app:main"]));
    fireEvent.click(control("Close"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Options for builder/main" }));
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    await waitFor(() => expect(entries()).toEqual(["acme/app#135", "acme/app:main"]));
  });
});

describe("dictation in the new-thread sheet", () => {
  it("is not offered while voice is off", async () => {
    installRecorder();
    await openSheet();
    await waitFor(() => expect(api.callsTo("GET", "/settings").length).toBeGreaterThan(0));
    expect(within(sheet()).queryByRole("button", { name: "Dictate" })).toBeNull();
  });

  it("puts the text at the caret of the box last in, Details included", async () => {
    api.on("GET", "/settings", { body: voiceOn });
    const recorder = installRecorder();
    await openSheet();
    fireEvent.change(box("Message"), { target: { value: "Use it." } });
    box("Message").focus();
    box("Message").setSelectionRange(3, 3);
    api.on("POST", "/transcriptions", { body: { text: "SQLite" } });
    fireEvent.click(await within(sheet()).findByRole("button", { name: "Dictate" }));
    fireEvent.click(await within(sheet()).findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(box("Message").value).toBe("Use SQLite it."));
    expect(document.activeElement).toBe(box("Message"));
    expect(box("Message").selectionStart).toBe("Use SQLite".length);

    fireEvent.focus(box("Details"));
    api.on("POST", "/transcriptions", { body: { text: "The rest." } });
    fireEvent.click(control("Dictate"));
    fireEvent.click(await within(sheet()).findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(box("Details").value).toBe("The rest."));
    expect(box("Message").value).toBe("Use SQLite it.");
    expect(recorder.tracks.every((track) => track.stopped)).toBe(true);
    expect(api.callsTo("POST", `${sessionPath}/threads`)).toEqual([]);
  });

  it("holds Send while a recording, its transcription or its Retry is there", async () => {
    api.on("GET", "/settings", { body: voiceOn });
    installRecorder();
    await openSheet();
    write("The plan", "Here it is.");
    expect(control("Send").disabled).toBe(false);
    let answer: (reply: Reply) => void = () => undefined;
    api.on("POST", "/transcriptions", () => new Promise<Reply>((resolve) => (answer = resolve)));
    fireEvent.click(await within(sheet()).findByRole("button", { name: "Dictate" }));
    await within(sheet()).findByRole("button", { name: "Stop" });
    expect(control("Send").disabled).toBe(true);
    expect(control("Send").getAttribute("aria-describedby")).not.toBeNull();
    fireEvent.click(control("Stop"));
    await within(sheet()).findByRole("button", { name: "Cancel dictation" });
    expect(control("Send").disabled).toBe(true);
    answer({ body: { text: "Soon." } });
    await waitFor(() => expect(box("Message").value).toBe("Here it is. Soon."));
    expect(control("Send").disabled).toBe(false);
  });
  it("holds the sheet open while a recording or its transcription is there", async () => {
    api.on("GET", "/settings", { body: voiceOn });
    installRecorder();
    await openSheet();
    write("The plan", "Here it is.");
    let answer: (reply: Reply) => void = () => undefined;
    api.on("POST", "/transcriptions", () => new Promise<Reply>((resolve) => (answer = resolve)));
    fireEvent.click(await within(sheet()).findByRole("button", { name: "Dictate" }));
    await within(sheet()).findByRole("button", { name: "Stop" });
    expect(control("Close").disabled).toBe(true);
    // Escape's cancel is refused, and the sheet stays open.
    const escape = new Event("cancel", { cancelable: true });
    sheet().dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(fireEvent.keyDown(sheet(), { key: "Escape" })).toBe(false);
    // A second back gesture with no tap between cancels with no way to
    // refuse it, and closes the sheet; it opens again, as it was.
    sheet().dispatchEvent(new Event("cancel", { cancelable: false }));
    (sheet() as HTMLDialogElement).close();
    expect((sheet() as HTMLDialogElement).open).toBe(true);
    expect(box("Message").value).toBe("Here it is.");
    fireEvent.click(control("Stop"));
    await within(sheet()).findByRole("button", { name: "Cancel dictation" });
    expect(control("Close").disabled).toBe(true);
    answer({ body: { text: "Soon." } });
    await waitFor(() => expect(box("Message").value).toBe("Here it is. Soon."));
    expect(control("Close").disabled).toBe(false);
    expect(fireEvent.keyDown(sheet(), { key: "Escape" })).toBe(true);
  });

  it("lets the sheet close once a recording whose transcription failed is discarded", async () => {
    api.on("GET", "/settings", { body: voiceOn });
    installRecorder();
    await openSheet();
    write("The plan", "Here it is.");
    api.on("POST", "/transcriptions", failure("provider_failed", "x"));
    fireEvent.click(await within(sheet()).findByRole("button", { name: "Dictate" }));
    await within(sheet()).findByRole("button", { name: "Stop" });
    fireEvent.click(control("Stop"));
    await within(sheet()).findByRole("button", { name: "Retry" });
    expect(control("Close").disabled).toBe(true);
    fireEvent.click(control("Discard"));
    await within(sheet()).findByRole("button", { name: "Dictate" });
    expect(control("Close").disabled).toBe(false);
    expect(box("Message").value).toBe("Here it is.");
  });

  it("offers Discard draft only once a recording is done with, as the composer does", async () => {
    api.on("GET", "/settings", { body: voiceOn });
    installRecorder();
    await openSheet();
    write("The plan", "Here it is.");
    const discard = () => within(sheet()).queryByRole("button", { name: "Discard draft" });
    expect(discard()).not.toBeNull();
    let answer: (reply: Reply) => void = () => undefined;
    api.on("POST", "/transcriptions", () => new Promise<Reply>((resolve) => (answer = resolve)));
    fireEvent.click(await within(sheet()).findByRole("button", { name: "Dictate" }));
    await within(sheet()).findByRole("button", { name: "Stop" });
    expect(discard()).toBeNull();
    fireEvent.click(control("Stop"));
    await within(sheet()).findByRole("button", { name: "Cancel dictation" });
    expect(discard()).toBeNull();
    answer({ body: { text: "Soon." } });
    await waitFor(() => expect(box("Message").value).toBe("Here it is. Soon."));
    expect(discard()).not.toBeNull();
  });
});

describe("Ctrl+Enter and Cmd+Enter in the new-thread sheet", () => {
  // press presses a key where focus is, as the keyboard does.
  const press = (init: KeyboardEventInit) =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter", ...init });
  const starts = () => api.callsTo("POST", `${sessionPath}/threads`);
  // startsAs answers a start as the server does, and the thread it opens.
  function startsAs(reply: Reply = { body: { thread_id: 43, seq: 1 } }) {
    api.on("POST", `${sessionPath}/threads`, reply);
    api.on("GET", "/t/43", {
      body: threadAnswer(threadSummary({ id: 43, title: "The plan", unread: 0 }), [
        operatorMessage(1, { text: "Here it is." }),
      ]),
    });
  }

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
  ])(
    "starts the thread with %s+Enter, and only once there is something to send",
    async (_, init) => {
      await openSheet();
      startsAs();
      within(sheet()).getByLabelText("Title").focus();
      expect(press(init)).toBe(false);
      fireEvent.change(within(sheet()).getByLabelText("Title"), {
        target: { value: "The plan" },
      });
      press(init);
      expect(starts()).toEqual([]);
      fireEvent.change(box("Message"), { target: { value: "Here it is." } });
      press(init);
      await screen.findByRole("heading", { level: 1, name: titled("The plan") });
      expect(starts().map((call) => call.body)).toMatchObject([
        { title: "The plan", text: "Here it is." },
      ]);
    },
  );

  it("starts the thread from its controls too, such as Attach", async () => {
    await openSheet();
    startsAs();
    write("The plan", "Here it is.");
    control("Attach files").focus();
    press({ ctrlKey: true });
    await screen.findByRole("heading", { level: 1, name: titled("The plan") });
    expect(starts()).toHaveLength(1);
  });

  it("starts nothing more as a held chord repeats, though its start failed", async () => {
    await openSheet();
    startsAs(failure("internal", "internal error"));
    write("The plan", "Here it is.");
    box("Message").focus();
    expect(press({ ctrlKey: true })).toBe(false);
    await within(sheet()).findByRole("alert");
    expect(press({ ctrlKey: true, repeat: true })).toBe(false);
    // Long enough for a start the repeat made to be made.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(starts()).toHaveLength(1);
    // Pressed again, it starts it again.
    press({ ctrlKey: true });
    await waitFor(() => expect(starts()).toHaveLength(2));
  });

  it("starts nothing while a start is on its way", async () => {
    await openSheet();
    write("The plan", "Here it is.");
    let started: (reply: Reply) => void = () => undefined;
    api.on(
      "POST",
      `${sessionPath}/threads`,
      () => new Promise<Reply>((resolve) => (started = resolve)),
    );
    box("Message").focus();
    press({ ctrlKey: true });
    await waitFor(() => expect(control("Close").disabled).toBe(true));
    press({ ctrlKey: true });
    // Long enough for a start the second press made to be made.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(starts()).toHaveLength(1);
    started(failure("internal", "internal error"));
    await within(sheet()).findByRole("alert");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(starts()).toHaveLength(1);
  });

  it.each(["Title", "Message"])(
    "starts the thread from %s with the shortcuts off, but not from its other controls",
    async (field) => {
      window.localStorage.setItem(shortcutsChoice, "false");
      await openSheet();
      startsAs();
      write("The plan", "Here it is.");
      control("Attach files").focus();
      expect(press({ ctrlKey: true })).toBe(true);
      // Long enough for a start the press made to be made.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(starts()).toEqual([]);
      within(sheet()).getByLabelText(field).focus();
      expect(press({ ctrlKey: true })).toBe(false);
      await screen.findByRole("heading", { level: 1, name: titled("The plan") });
      expect(starts()).toHaveLength(1);
    },
  );

  it("starts nothing while Attach's menu is open in the sheet, and starts once it closes", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      media: query,
      matches: query === "(pointer: coarse)",
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await openSheet();
    startsAs();
    write("The plan", "Here it is.");
    fireEvent.click(control("Attach files"));
    expect(control("Attach files").getAttribute("aria-expanded")).toBe("true");
    control("Attach files").focus();
    press({ ctrlKey: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(starts()).toEqual([]);
    fireEvent.click(control("Attach files"));
    expect(control("Attach files").getAttribute("aria-expanded")).toBe("false");
    press({ ctrlKey: true });
    await screen.findByRole("heading", { level: 1, name: titled("The plan") });
    expect(starts()).toHaveLength(1);
  });
});

describe("the new-thread sheet while its start is on its way", () => {
  it("holds still: no Close, no Escape, no files and no dictation", async () => {
    api.on("GET", "/settings", { body: voiceOn });
    installRecorder();
    await openSheet();
    write("The plan", "Here it is.");
    choose(file("one.png"));
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploaded(0, 1);
    let started: (reply: Reply) => void = () => undefined;
    api.on(
      "POST",
      `${sessionPath}/threads`,
      () => new Promise<Reply>((resolve) => (started = resolve)),
    );
    await waitFor(() => expect(control("Send").disabled).toBe(false));
    fireEvent.click(control("Send"));
    await waitFor(() => expect(control("Close").disabled).toBe(true));
    // Escape's cancel is refused, and the sheet stays open.
    const escape = new Event("cancel", { cancelable: true });
    sheet().dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(fireEvent.keyDown(sheet(), { key: "Escape" })).toBe(false);
    expect(control("Attach files").disabled).toBe(true);
    expect(control("Dictate").disabled).toBe(true);
    // A pasted image attaches nothing, nor a dropped file, which the sheet
    // shows it does not take.
    fireEvent.paste(box("Message"), {
      clipboardData: { files: [file("late.png")], types: ["Files"] },
    });
    const drag = fileDrag([file("late.png")]);
    const overlay = () => sheet().querySelector(".drop-overlay");
    fireEvent.dragEnter(box("Message"), drag);
    expect(overlay()).toBeNull();
    // Nor does the browser open the file in the page's place.
    expect(fireEvent.drop(box("Message"), drag)).toBe(false);
    expect(listed()).toEqual(["one.png"]);
    expect(uploads).toHaveLength(1);
    // Once the start fails, the sheet works again, its file still there, and
    // the drag still over it covers it with its next dragover.
    started(failure("internal", "internal error"));
    await waitFor(() => expect(control("Close").disabled).toBe(false));
    expect(listed()).toEqual(["one.png"]);
    fireEvent.dragOver(box("Message"), drag);
    expect(overlay()).not.toBeNull();
    expect(api.callsTo("POST", removal(1))).toEqual([]);
  });

  it("leaves the start's uploads alone should a second back gesture close the sheet", async () => {
    await openSheet();
    write("The plan", "Here it is.");
    choose(file("one.png"));
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploaded(0, 1);
    let started: (reply: Reply) => void = () => undefined;
    api.on(
      "POST",
      `${sessionPath}/threads`,
      () => new Promise<Reply>((resolve) => (started = resolve)),
    );
    await waitFor(() => expect(control("Send").disabled).toBe(false));
    fireEvent.click(control("Send"));
    await waitFor(() => expect(control("Close").disabled).toBe(true));
    // A start on its way yields to a back gesture the page may not refuse.
    sheet().dispatchEvent(new Event("cancel", { cancelable: false }));
    (sheet() as HTMLDialogElement).close();
    expect(screen.queryByRole("dialog")).toBeNull();
    started({ body: { number: 3, seq: 1 } });
    await waitFor(() => expect(api.callsTo("POST", `${sessionPath}/threads`)).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.calls.filter((call) => call.url.pathname.endsWith("/remove"))).toEqual([]);
  });

  it("leaves no notice, and the start its words, should a back gesture close the sheet during it", async () => {
    await openSheet();
    write("The plan", "Here it is.");
    let started: (reply: Reply) => void = () => undefined;
    api.on(
      "POST",
      `${sessionPath}/threads`,
      () => new Promise<Reply>((resolve) => (started = resolve)),
    );
    await waitFor(() => expect(control("Send").disabled).toBe(false));
    fireEvent.click(control("Send"));
    await waitFor(() => expect(control("Close").disabled).toBe(true));
    sheet().dispatchEvent(new Event("cancel", { cancelable: false }));
    (sheet() as HTMLDialogElement).close();
    expect(screen.queryByRole("dialog")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelector(".kept-draft")).toBeNull();
    // Nothing spends the start's request while it is on its way.
    const spent = () =>
      api
        .callsTo("POST", `${sessionPath}/draft`)
        .some((call) => (call.body as { pending_sends?: string[] }).pending_sends !== undefined);
    expect(spent()).toBe(false);
    started({ body: { number: 3, seq: 1 } });
    await waitFor(() => expect(api.callsTo("POST", `${sessionPath}/threads`)).toHaveLength(1));
  });

  it("keeps the start's uploads when it fails while the sheet stays, in StrictMode too", async () => {
    await openSheet({ strict: true });
    write("The plan", "Here it is.");
    choose(file("one.png"));
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploaded(0, 1);
    api.on("POST", `${sessionPath}/threads`, failure("internal", "internal error"));
    await waitFor(() => expect(control("Send").disabled).toBe(false));
    fireEvent.click(control("Send"));
    await within(sheet()).findByRole("alert");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(listed()).toEqual(["one.png"]);
    expect(api.callsTo("POST", removal(1))).toEqual([]);
  });

  it("keeps the start's uploads in the draft should it fail after the page was left", async () => {
    await openSheet();
    write("The plan", "Here it is.");
    choose(file("one.png"));
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploaded(0, 1);
    let started: (reply: Reply) => void = () => undefined;
    api.on(
      "POST",
      `${sessionPath}/threads`,
      () => new Promise<Reply>((resolve) => (started = resolve)),
    );
    await waitFor(() => expect(control("Send").disabled).toBe(false));
    fireEvent.click(control("Send"));
    await waitFor(() => expect(control("Close").disabled).toBe(true));
    act(() => navigate("/threads"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.callsTo("POST", removal(1))).toEqual([]);
    started(failure("internal", "internal error"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.callsTo("POST", removal(1))).toEqual([]);
  });
});
