import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  type FakeUpload,
  fileDrag,
  installUploads,
  message,
  uploadAnswer,
} from "../test-support.tsx";
import { textBox, ThreadPageTest } from "../views/thread/thread-test-support.tsx";

// Files dropped on the thread page join the reply's as Attach's do, which
// AttachList.test.tsx follows on from; the new-thread sheet's drops are in
// NewThreadSheet.test.tsx, and the browser tests drop real drags.

let page: ThreadPageTest;
let uploads: FakeUpload[];

beforeEach(() => {
  page = new ThreadPageTest();
  uploads = installUploads();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  expect(page.api.unhandled).toEqual([]);
});

const composer = () => screen.getByRole("region", { name: "Reply" });
const heading = () => screen.getByRole("heading", { level: 1 });
const threadPage = () => heading().closest("article")!;
const overlay = () => threadPage().querySelector(".drop-overlay");
const banner = () => document.querySelector<HTMLElement>(".banner")!;
const listed = () =>
  Array.from(
    within(composer())
      .queryByRole("list", { name: "Files to send" })
      ?.querySelectorAll(".file-name") ?? [],
    (name) => name.textContent,
  );

function file(name: string, type = "text/plain"): File {
  return new File(["notes"], name, { type });
}

// What a drag of text carries.
const text = {
  dataTransfer: { types: ["text/plain"], files: [], items: [], dropEffect: "none" },
};

async function opened() {
  await page.openWith([message(1, { text: "Hello" })]);
}

// leave fires a drag's leaving of an element for another, which the browser
// names as the event's related target, or for nothing it names.
function leave(from: Element, to: Element | null, init: object) {
  const event = createEvent.dragLeave(from, init);
  Object.defineProperty(event, "relatedTarget", { value: to });
  fireEvent(from, event);
}

// waitedOut runs fake timers for the time given, as the page waits, and
// what they set off.
const waitedOut = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });

function fakeTimers() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
}

describe("dropping files on the thread page", () => {
  it("covers the page once files are dragged over it, and attaches them where they drop, inserting nothing", async () => {
    await opened();
    const drag = fileDrag([file("notes.txt"), file("notes.txt")]);
    fireEvent.dragEnter(heading(), drag);
    expect(overlay()).not.toBeNull();
    // The page takes the drag as a copy, the overlay leaving it to what lies
    // beneath.
    fireEvent.dragOver(textBox(), drag);
    expect(drag.dataTransfer.dropEffect).toBe("copy");
    expect(fireEvent.drop(textBox(), drag)).toBe(false);
    expect(overlay()).toBeNull();
    expect(textBox().value).toBe("");
    // Named as Attach names them, one of each name.
    expect(listed()).toEqual(["notes.txt", "notes-2.txt"]);
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0]?.query.get("name")).toBe("notes.txt");
  });

  it("refuses a folder dropped among files, saying why, and attaches the files, an empty one too", async () => {
    await opened();
    // A folder arrives as a file of no bytes, as an empty file does.
    const folder = new File([], "photos");
    const empty = new File([], "empty.txt", { type: "text/plain" });
    fireEvent.drop(textBox(), fileDrag([file("a.txt"), folder, empty], [folder]));
    expect(listed()).toEqual(["a.txt", "photos", "empty.txt"]);
    const entry = (name: string) =>
      within(composer())
        .getAllByRole("listitem")
        .find((item) => item.querySelector(".file-name")?.textContent === name)!;
    expect(within(entry("photos")).getByRole("alert")).toBeTruthy();
    // A folder's size means nothing, so none shows; an empty file's does.
    expect(entry("photos").querySelector(".attached-file .muted")).toBeNull();
    expect(entry("empty.txt").querySelector(".attached-file .muted")).not.toBeNull();
    expect(within(entry("empty.txt")).queryByRole("alert")).toBeNull();
    // The files upload; the folder does not.
    await waitFor(() => expect(uploads).toHaveLength(1));
    uploads[0]?.respond(uploadAnswer("A".repeat(22), "a.txt", 5));
    await waitFor(() => expect(uploads).toHaveLength(2));
    expect(uploads.map((upload) => upload.query.get("name"))).toEqual(["a.txt", "empty.txt"]);
  });

  it("keeps the page covered as the drag crosses what lies beneath, and uncovers it as the drag moves on outside it", async () => {
    await opened();
    const drag = fileDrag([file("notes.txt")]);
    fireEvent.dragEnter(heading(), drag);
    expect(overlay()).not.toBeNull();
    // Crossing within the page, named or, as in Safari, not.
    fireEvent.dragEnter(textBox(), drag);
    leave(heading(), textBox(), drag);
    expect(overlay()).not.toBeNull();
    leave(textBox(), null, drag);
    expect(overlay()).not.toBeNull();
    // On to the banner, outside it.
    leave(textBox(), banner(), drag);
    expect(overlay()).toBeNull();
    // On to a dialog open within it, which is no part of it.
    fireEvent.dragEnter(heading(), drag);
    const viewer = threadPage().appendChild(document.createElement("dialog"));
    viewer.setAttribute("open", "");
    leave(heading(), viewer, drag);
    expect(overlay()).toBeNull();
    expect(listed()).toEqual([]);
  });

  it("uncovers the page once no drag has been over it for a while, though no leaving was seen", async () => {
    await opened();
    fakeTimers();
    const drag = fileDrag([file("notes.txt")]);
    fireEvent.dragEnter(textBox(), drag);
    // A drag over the page, moving or not, repeats dragover as often as
    // the standard's widest gap, and keeps it covered.
    for (let n = 0; n < 5; n += 1) {
      await waitedOut(550);
      expect(overlay()).not.toBeNull();
      fireEvent.dragOver(textBox(), drag);
    }
    // Once none comes, as for a drag that left the window or was given up,
    // it goes.
    await waitedOut(2000);
    expect(overlay()).toBeNull();
  });

  it("leaves nothing waiting once the page goes while covered", async () => {
    await opened();
    fakeTimers();
    fireEvent.dragEnter(textBox(), fileDrag([file("notes.txt")]));
    expect(overlay()).not.toBeNull();
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("attaches a file dropped once the overlay went, with no drag over the page between", async () => {
    await opened();
    fakeTimers();
    const drag = fileDrag([file("notes.txt")]);
    fireEvent.dragEnter(textBox(), drag);
    fireEvent.dragOver(textBox(), drag);
    await waitedOut(2000);
    expect(overlay()).toBeNull();
    expect(fireEvent.drop(textBox(), drag)).toBe(false);
    expect(listed()).toEqual(["notes.txt"]);
    expect(textBox().value).toBe("");
  });

  it("takes nothing dragged over a dialog open within it, such as a diagram's viewer", async () => {
    await opened();
    const viewer = threadPage().appendChild(document.createElement("dialog"));
    viewer.setAttribute("open", "");
    const inside = viewer.appendChild(document.createElement("p"));
    const drag = fileDrag([file("notes.txt")]);
    fireEvent.dragEnter(inside, drag);
    expect(overlay()).toBeNull();
    // Answered as anywhere else that takes nothing.
    expect(fireEvent.dragOver(inside, drag)).toBe(false);
    expect(drag.dataTransfer.dropEffect).toBe("none");
    expect(overlay()).toBeNull();
    expect(fireEvent.drop(inside, drag)).toBe(false);
    expect(listed()).toEqual([]);
  });

  it("takes nothing dragged from within the page carrying a file, such as an image a thread shows, and refuses its drop like any file's", async () => {
    await opened();
    // The browser has put the image's file in it as the drag starts; the
    // page then marks it as its own, as a browser adds a type.
    const drag = fileDrag([file("shot.png", "image/png")]);
    const types = drag.dataTransfer.types;
    const marked = {
      dataTransfer: { ...drag.dataTransfer, setData: (type: string) => types.push(type) },
    };
    const image = threadPage().appendChild(document.createElement("img"));
    fireEvent.dragStart(image, marked);
    fireEvent.dragEnter(textBox(), marked);
    expect(overlay()).toBeNull();
    // Nothing may drop it, in the page or beside it, so it opens nothing.
    for (const where of [textBox(), banner()]) {
      expect(fireEvent.dragOver(where, marked)).toBe(false);
      expect(marked.dataTransfer.dropEffect).toBe("none");
      expect(fireEvent.drop(where, marked)).toBe(false);
    }
    expect(listed()).toEqual([]);
  });

  it("writes nothing in a drag that starts in the page without a file, such as of text or a link", async () => {
    await opened();
    const setData = vi.fn();
    const link = {
      dataTransfer: { types: ["text/uri-list", "text/plain"], files: [], items: [], setData },
    };
    fireEvent.dragStart(heading(), link);
    expect(setData).not.toHaveBeenCalled();
    expect(fireEvent.dragOver(textBox(), link)).toBe(true);
    expect(fireEvent.drop(textBox(), link)).toBe(true);
  });

  it("leaves a drag of text to the browser", async () => {
    await opened();
    fireEvent.dragEnter(textBox(), text);
    expect(overlay()).toBeNull();
    expect(fireEvent.dragOver(textBox(), text)).toBe(true);
    expect(fireEvent.drop(textBox(), text)).toBe(true);
    expect(listed()).toEqual([]);
  });
});

describe("files dropped where nothing takes them", () => {
  it("are answered that nothing may drop there, so the browser opens none, and other drags are left alone", async () => {
    await opened();
    const drag = fileDrag([file("notes.txt")]);
    fireEvent.dragEnter(banner(), drag);
    expect(fireEvent.dragOver(banner(), drag)).toBe(false);
    expect(drag.dataTransfer.dropEffect).toBe("none");
    expect(overlay()).toBeNull();
    // A drop arriving all the same opens nothing either.
    expect(fireEvent.drop(banner(), drag)).toBe(false);
    expect(listed()).toEqual([]);
    expect(fireEvent.dragOver(banner(), text)).toBe(true);
    expect(fireEvent.drop(banner(), text)).toBe(true);
  });
});
