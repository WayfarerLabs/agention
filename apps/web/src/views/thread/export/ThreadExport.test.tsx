import { crc32 as nodeCrc32 } from "node:zlib";
import type { AttachmentRead } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ask,
  failure,
  message,
  type Reply,
  renderAt,
  threadSummary,
} from "../../../test-support.tsx";
import { fakeParseWorkers } from "../../../markdown/fake-parse-worker.ts";
import { pageParseLimit } from "../../../markdown/parse.ts";
import { path, range, type State, ThreadPageTest } from "../thread-test-support.tsx";
import { unzip } from "./zip-test-support.ts";

// The thread page's exports, from its options menu: each reads every message
// of the thread, whatever the page shows, and downloads what it makes under
// the thread's name, or prints the thread whole, and says why when it fails.

// What the page downloaded: each file's name and contents.
let downloads: { name: string; blob: Blob }[];

// jsdom's Blob has no stream(), which the archive takes each file's CRC-32
// through; this one hands over the Blob's bytes in two runs.
function stream(this: Blob): ReadableStream<Uint8Array<ArrayBuffer>> {
  return new ReadableStream({
    start: async (controller) => {
      const bytes = new Uint8Array(await this.arrayBuffer());
      const half = Math.floor(bytes.length / 2);
      controller.enqueue(bytes.slice(0, half));
      controller.enqueue(bytes.slice(half));
      controller.close();
    },
  });
}

beforeEach(() => {
  if (typeof Blob.prototype.stream !== "function") {
    Object.defineProperty(Blob.prototype, "stream", { value: stream, configurable: true });
  }
  downloads = [];
  // jsdom has no blob: URLs and downloads nothing, so the page's download
  // link is followed here.
  const blobs = new Map<string, Blob>();
  Object.assign(URL, {
    createObjectURL: (blob: Blob) => {
      const url = `blob:export-${blobs.size + 1}`;
      blobs.set(url, blob);
      return url;
    },
    revokeObjectURL: () => undefined,
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const blob = blobs.get(this.href);
    if (blob !== undefined) {
      downloads.push({ name: this.download, blob });
    }
  });
});

afterEach(cleanup);

const menuButton = () => screen.getByRole("button", { name: "Thread options" });

// choose opens the thread's options and chooses one.
function choose(name: string) {
  fireEvent.click(menuButton());
  fireEvent.click(screen.getByRole("button", { name }));
}

const head = () => document.querySelector("header.thread-header") as HTMLElement;

const file = (name: string, overrides: Partial<AttachmentRead> = {}): AttachmentRead => ({
  name,
  file: name.replace(/\W/g, "x").padEnd(22, "x").slice(0, 22),
  size: name.length,
  type: "text/plain",
  ...overrides,
});

// A long thread: the page shows its newest 50, and the export reads all 120.
const longThread = (): State => ({
  thread: threadSummary({ last_seq: 120, unread: 0 }),
  messages: range(1, 120).map((seq) => message(seq, { text: `Message ${seq}` })),
});

// openWithFiles opens a thread whose live messages carry files, as its
// totals say.
async function openWithFiles(page: ThreadPageTest, state: State): Promise<void> {
  page.serve(state);
  page.api.on("GET", path, (call) => {
    const reply = page.threadReply(state, call);
    return { body: { ...(reply.body as object), files: { count: 3, bytes: 30 } } };
  });
  renderAt(path);
  await screen.findByRole("heading", { level: 1 });
}

describe("exporting a thread as Markdown", () => {
  it("reads every message of the thread and downloads them as thread-<n>.md", async () => {
    const page = new ThreadPageTest();
    await page.open(longThread());
    const before = page.api.callsTo("GET", path).length;
    choose("Export as Markdown");
    await waitFor(() => expect(downloads).toHaveLength(1));
    const reads = page.api.callsTo("GET", path).slice(before);
    expect(reads.map((call) => call.url.searchParams.get("after"))).toEqual(["0", "100"]);
    const [download] = downloads;
    expect(download?.name).toBe("thread-41.md");
    const text = await download?.blob.text();
    expect(text).toContain("Message 1\n");
    expect(text).toContain("Message 120\n");
  });

  it("says why when reading the thread fails, and downloads nothing", async () => {
    const page = new ThreadPageTest();
    await page.open(longThread());
    page.api.on("GET", path, failure("internal", "the database is unavailable"));
    choose("Export as Markdown");
    const alert = await within(head()).findByRole("alert");
    expect(alert.textContent).toContain("The database is unavailable.");
    expect(downloads).toEqual([]);
  });
});

describe("downloading a thread's attachments", () => {
  const state = (): State => ({
    thread: threadSummary({ last_seq: 3, unread: 0 }),
    messages: [
      message(1, {
        text: "Logs",
        attachments: [file("build.log"), file("gone.log", { missing: true })],
      }),
      message(2, { text: "Old", live: false, replaced_by: 3, attachments: [file("old.txt")] }),
      message(3, { text: "New", replaces: 2, attachments: [file("my notes (1).txt")] }),
    ],
  });

  it("is offered only while the thread's messages carry files", async () => {
    const page = new ThreadPageTest();
    await page.open(longThread());
    fireEvent.click(menuButton());
    expect(screen.queryByRole("button", { name: "Download attachments" })).toBeNull();
  });

  it("reads each live message's files and downloads them as attachments-<n>.zip, a folder per message at its root", async () => {
    const page = new ThreadPageTest();
    const served = state();
    await openWithFiles(page, served);
    page.api.on("GET", "/t/41/messages/1/files/build.log", { text: "step 1\n" });
    page.api.on("GET", `/t/41/messages/3/files/${encodeURIComponent("my notes (1).txt")}`, {
      text: "notes",
    });
    choose("Download attachments");
    await waitFor(() => expect(downloads).toHaveLength(1));
    const [download] = downloads;
    expect(download?.name).toBe("attachments-41.zip");
    const files = page.api.calls.filter((call) => call.url.pathname.includes("/files/"));
    expect(files.map((call) => call.url.searchParams.get("file"))).toEqual([
      file("build.log").file,
      file("my notes (1).txt").file,
    ]);
    const listed = unzip(new Uint8Array(await (download?.blob as Blob).arrayBuffer()));
    expect(listed.map((entry) => entry.name)).toEqual(["1/build.log", "3/my notes (1).txt"]);
    expect(new TextDecoder().decode(listed[0]?.data)).toBe("step 1\n");
    // Each file's CRC-32, taken run by run, is Node's for its bytes.
    listed.forEach((entry) => expect(entry.crc).toBe(nodeCrc32(entry.data)));
  });

  it("says which file it is reading while it reads them", async () => {
    const page = new ThreadPageTest();
    await openWithFiles(page, state());
    let send: (reply: Reply) => void = () => undefined;
    page.api.on(
      "GET",
      "/t/41/messages/1/files/build.log",
      () => new Promise((resolve) => (send = resolve)),
    );
    page.api.on("GET", `/t/41/messages/3/files/${encodeURIComponent("my notes (1).txt")}`, {
      text: "",
    });
    choose("Download attachments");
    const status = await within(head()).findByRole("status");
    await waitFor(() => expect(status.textContent).toMatch(/1\D+2/));
    await act(async () => send({ text: "step 1\n" }));
    await waitFor(() => expect(downloads).toHaveLength(1));
  });

  it("refuses files too large for one archive before it reads any", async () => {
    const page = new ThreadPageTest();
    const gib = 1024 ** 3;
    await openWithFiles(page, {
      thread: threadSummary({ last_seq: 2, unread: 0 }),
      messages: [
        message(1, { text: "Big", attachments: [file("one.bin", { size: 3 * gib })] }),
        message(2, { text: "Bigger", attachments: [file("two.bin", { size: 3 * gib })] }),
      ],
    });
    choose("Download attachments");
    const alert = await within(head()).findByRole("alert");
    expect(alert.textContent).not.toBe("");
    expect(page.api.calls.filter((call) => call.url.pathname.includes("/files/"))).toEqual([]);
    expect(downloads).toEqual([]);
  });

  it("says why when a file cannot be read, and downloads nothing", async () => {
    const page = new ThreadPageTest();
    await openWithFiles(page, state());
    page.api.on("GET", "/t/41/messages/1/files/build.log", failure("not_found", "no such file"));
    choose("Download attachments");
    const alert = await within(head()).findByRole("alert");
    expect(alert.textContent).toContain("No such file.");
    expect(downloads).toEqual([]);
  });
});

describe("printing a thread", () => {
  let print: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // The browser's print starts with beforeprint, as a browser's does.
    print = vi.fn(() => window.dispatchEvent(new Event("beforeprint")));
    window.print = print as unknown as () => void;
  });

  const printed = () => screen.queryByRole("region", { name: "Printed thread" });

  it("prints every live message, its details open, keeping the printed copy until the next print", async () => {
    const page = new ThreadPageTest();
    const state = longThread();
    state.messages[0] = message(1, {
      text: "Message 1",
      detail: "The whole story",
      asks: [ask()],
    });
    state.messages[1] = message(2, { text: "Replaced", live: false, replaced_by: 3 });
    await page.open(state);
    // The page shows only the newest messages.
    expect(screen.queryByText("Message 1")).toBeNull();
    choose("Print or save as PDF");
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const copy = printed() as HTMLElement;
    expect(within(copy).getAllByRole("article")).toHaveLength(119);
    expect(within(copy).getByText("Message 1")).toBeDefined();
    expect(within(copy).getByText("The whole story")).toBeDefined();
    expect(within(copy).queryByText("Replaced")).toBeNull();
    // The page's own ids stay its own.
    expect(copy.querySelector("[id^='ask-'], [id^='message-']")).toBeNull();
    // A browser may still be printing the copy once it says printing is
    // done, so it stays until the next print, which builds it afresh; the
    // browser's own print of the export starts with beforeprint too.
    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(printed()).toBe(copy);
    choose("Print or save as PDF");
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
    expect(printed()).not.toBe(copy);
    expect(within(printed() as HTMLElement).getAllByRole("article")).toHaveLength(119);
  });

  it("prints a long detail once it is parsed, rendered", async () => {
    const workers = fakeParseWorkers();
    workers.behave("hang");
    const page = new ThreadPageTest();
    const state = longThread();
    const detail = `## Findings\n\n${"The **whole** story. ".repeat(pageParseLimit / 20)}`;
    state.messages[0] = message(1, { text: "Message 1", detail });
    await page.open(state);
    choose("Print or save as PDF");
    await waitFor(() => expect(workers.texts).toContain(detail));
    const copy = printed() as HTMLElement;
    // Well past the page's checks of whether the copy is ready.
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(print).not.toHaveBeenCalled();
    act(() => workers.release());
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(within(copy).getByRole("heading", { name: "Findings" })).toBeDefined();
    expect(copy.querySelector("[aria-busy]")).toBeNull();
  });

  it("ends a print still being prepared when the browser prints on its own, and never prints it later", async () => {
    const page = new ThreadPageTest();
    await page.open(longThread());
    choose("Print or save as PDF");
    // The copy is on its way: it adds its messages one a task.
    await waitFor(() => expect(printed()).not.toBeNull());
    expect(print).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(printed()).toBeNull();
    // The actions are offered again, and the ended print never comes.
    fireEvent.click(menuButton());
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Print or save as PDF" }).disabled,
      ).toBe(false),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(print).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Print or save as PDF" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  });

  it("ends a second print's preparation when the browser prints on its own as its copy appears", async () => {
    const page = new ThreadPageTest();
    await page.open(longThread());
    choose("Print or save as PDF");
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const first = printed();
    // The browser prints on its own the moment the second print's copy is
    // on the page, before anything that follows its rendering runs.
    const observer = new MutationObserver(() => {
      const copy = printed();
      if (copy !== null && copy !== first) {
        observer.disconnect();
        window.dispatchEvent(new Event("beforeprint"));
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    choose("Print or save as PDF");
    await waitFor(() => expect(printed()).toBeNull());
    fireEvent.click(menuButton());
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Print or save as PDF" }).disabled,
      ).toBe(false),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(print).toHaveBeenCalledTimes(1);
    observer.disconnect();
  });

  it("ends a print still reading the thread when the browser prints on its own", async () => {
    const page = new ThreadPageTest();
    const state = await page.open(longThread());
    // The print's read of the thread waits until the test lets it go.
    let release = () => {};
    page.api.on(
      "GET",
      path,
      (call) =>
        new Promise<Reply>((resolve) => {
          release = () => resolve(page.threadReply(state, call));
        }),
    );
    choose("Print or save as PDF");
    await waitFor(() => expect(within(head()).getByRole("status")).toBeDefined());
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    act(() => release());
    fireEvent.click(menuButton());
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Print or save as PDF" }).disabled,
      ).toBe(false),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(print).not.toHaveBeenCalled();
    expect(printed()).toBeNull();
    expect(within(head()).queryByRole("alert")).toBeNull();
  });

  it("ends a print being prepared when the browser prints on its own after ignoring the last print", async () => {
    const page = new ThreadPageTest();
    await page.open(longThread());
    // The browser ignores the export's print: it never starts.
    print.mockImplementation(() => {});
    choose("Print or save as PDF");
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    print.mockImplementation(() => window.dispatchEvent(new Event("beforeprint")));
    choose("Print or save as PDF");
    // The second copy is on its way when the browser prints on its own.
    await waitFor(() => expect(within(head()).getByRole("status")).toBeDefined());
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(printed()).toBeNull();
    fireEvent.click(menuButton());
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Print or save as PDF" }).disabled,
      ).toBe(false),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("gives way to the page in a print the browser starts on its own", async () => {
    const page = new ThreadPageTest();
    await page.open(longThread());
    choose("Print or save as PDF");
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(printed()).not.toBeNull();
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(printed()).toBeNull();
  });

  it("says why when reading the thread fails, and prints nothing", async () => {
    const page = new ThreadPageTest();
    await page.open(longThread());
    page.api.on("GET", path, failure("internal", "the database is unavailable"));
    choose("Print or save as PDF");
    await within(head()).findByRole("alert");
    expect(print).not.toHaveBeenCalled();
    expect(printed()).toBeNull();
  });
});
