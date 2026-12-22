import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeParseWorkers } from "./fake-parse-worker.ts";
import { Markdown } from "./Markdown.tsx";
import {
  keptParses,
  pageParseLimit,
  parseAtHand,
  parseMarkdown,
  parseTimeLimit,
  workerLoadLimit,
} from "./parse.ts";
import { parseTree } from "./parser.ts";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// long makes text past what parses on the page, ordinary Markdown of many
// kinds, told apart by its title.
const long = (title: string) => {
  const section = [
    `## ${title}`,
    "",
    "Some *emphasis*, **strong**, ~~struck~~, `code` and [a link](https://example.com/a).",
    "",
    "| Check | Result |",
    "| --- | --- |",
    "| tests | pass |",
    "",
    "- [x] built",
    "- [ ] deployed",
    "",
    "> Quoted.",
    "",
  ].join("\n");
  return section.repeat(Math.ceil((pageParseLimit + 1) / section.length));
};

// The field a text renders in, and whether it waits for its parse.
const field = (container: HTMLElement) => container.querySelector(".markdown") as HTMLElement;
const parsing = (container: HTMLElement) => field(container).getAttribute("aria-busy") === "true";

// settle lets the fake workers answer, and the page take their answers.
const settle = () => act(async () => {});

describe("parsing Markdown", () => {
  it("parses short text on the page, as it renders, starting no worker", () => {
    const text = `*short*${" ".repeat(pageParseLimit - 7)}`;
    expect(text.length).toBe(pageParseLimit);
    const { container } = render(<Markdown text={text} />);
    expect(parsing(container)).toBe(false);
    expect(field(container).querySelector("em")?.textContent).toBe("short");
    expect(fakeParseWorkers().started).toBe(0);
  });

  it("parses long text off the page into the tree the page's parser makes", async () => {
    const text = long("Same tree");
    expect((await parseMarkdown(text)).tree).toEqual(parseTree(text));
    expect(fakeParseWorkers().texts).toEqual([text]);
  });

  it("shows as text a long text whose tree is nested too deep to send", async () => {
    const text = `${"*".repeat(6000)}x${"*".repeat(6000)}`;
    expect((await parseMarkdown(text)).tree).toBeUndefined();
    expect(fakeParseWorkers().texts).toEqual([text]);
  });

  it("shows long text as its text while it parses, then rendered", async () => {
    const text = long("Rendered later");
    const { container } = render(<Markdown text={text} />);
    expect(parsing(container)).toBe(true);
    expect(field(container).querySelector("p.plain")?.textContent).toBe(text);
    await waitFor(() => expect(parsing(container)).toBe(false));
    expect(field(container).querySelector("h4")?.textContent).toBe("Rendered later");
    expect(field(container).querySelectorAll("table, del, a, blockquote").length).toBeGreaterThan(
      3,
    );
    expect(field(container).querySelector("p.plain")).toBeNull();
  });

  it("keeps a long text's parse, so rendering it again parses nothing", async () => {
    const text = long("Opened again");
    const first = render(<Markdown text={text} />);
    await waitFor(() => expect(parsing(first.container)).toBe(false));
    first.unmount();
    const { container } = render(<Markdown text={text} />);
    expect(parsing(container)).toBe(false);
    expect(field(container).querySelector("h4")?.textContent).toBe("Opened again");
    expect(fakeParseWorkers().texts).toEqual([text]);
  });

  it("gives up on a parse that runs over its time, showing the text as text, and parses later text in a new worker", async () => {
    vi.useFakeTimers();
    const workers = fakeParseWorkers();
    workers.behave("hang");
    const slow = long("Too slow");
    const { container } = render(<Markdown text={slow} />);
    await settle();
    expect(workers.texts).toEqual([slow]);
    await act(() => vi.advanceTimersByTimeAsync(parseTimeLimit - 1));
    expect(parsing(container)).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(parsing(container)).toBe(false);
    expect(field(container).querySelector("p.plain")?.textContent).toBe(slow);
    expect(workers.stopped).toBe(1);

    // The worker that ran over is gone, and a new one parses what follows.
    workers.behave("answer");
    const next = render(<Markdown text={long("After")} />);
    await settle();
    expect(parsing(next.container)).toBe(false);
    expect(field(next.container).querySelector("h4")?.textContent).toBe("After");
    expect(workers.started).toBe(2);

    // What ran over is kept as text, not parsed again.
    cleanup();
    const again = render(<Markdown text={slow} />);
    expect(field(again.container).querySelector("p.plain")?.textContent).toBe(slow);
    expect(workers.texts.filter((text) => text === slow)).toHaveLength(1);
  });

  it("parses one text at a time, timing each from its own start", async () => {
    vi.useFakeTimers();
    const workers = fakeParseWorkers();
    workers.behave("hang");
    const first = parseMarkdown(long("First"));
    const second = parseMarkdown(long("Second"));
    let secondDone = false;
    void second.then(() => {
      secondDone = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(workers.texts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(parseTimeLimit);
    expect((await first).tree).toBeUndefined();
    // The second went to a new worker as the first was given up on, with
    // its whole time ahead of it.
    expect(workers.texts).toHaveLength(2);
    expect(workers.started).toBe(2);
    await vi.advanceTimersByTimeAsync(parseTimeLimit - 1);
    expect(secondDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await second).tree).toBeUndefined();
  });

  it("shows long text as text when no worker loads, and tries again for the next", async () => {
    const workers = fakeParseWorkers();
    workers.behave("fail");
    const text = long("No worker");
    expect((await parseMarkdown(text)).tree).toBeUndefined();
    expect(workers.texts).toEqual([]);
    workers.behave("answer");
    expect((await parseMarkdown(text)).tree).toEqual(parseTree(text));
    expect(workers.started).toBe(2);
  });
  it("shows texts as text when a worker never says it loaded, and tries a new one for the next", async () => {
    vi.useFakeTimers();
    const workers = fakeParseWorkers();
    workers.behave("stall");
    const text = long("Never loaded");
    const parsing = parseMarkdown(text);
    let done = false;
    void parsing.then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(workerLoadLimit - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await parsing).tree).toBeUndefined();
    expect(workers.stopped).toBe(1);
    expect(workers.texts).toEqual([]);
    workers.behave("answer");
    expect((await parseMarkdown(text)).tree).toEqual(parseTree(text));
    expect(workers.started).toBe(2);
  });

  it("shows a text as text when its worker fails as it parses, and parses the next in a new one", async () => {
    const workers = fakeParseWorkers();
    workers.behave("crash");
    expect((await parseMarkdown(long("Crashed"))).tree).toBeUndefined();
    expect(workers.stopped).toBe(1);
    workers.behave("answer");
    const text = long("After the crash");
    expect((await parseMarkdown(text)).tree).toEqual(parseTree(text));
    expect(workers.started).toBe(2);
  });

  it("parses a text once for everyone waiting for it", async () => {
    const text = long("Shared");
    const [first, second] = await Promise.all([parseMarkdown(text), parseMarkdown(text)]);
    expect(first.tree).toBeDefined();
    expect(second).toBe(first);
    expect(fakeParseWorkers().texts).toEqual([text]);
  });

  it("keeps the parses of the texts used last, as many as it keeps", async () => {
    const texts = Array.from({ length: keptParses + 1 }, (_, index) => long(`Kept ${index}`));
    for (const text of texts.slice(0, keptParses)) {
      await parseMarkdown(text);
    }
    // Used again, the first is kept over the second.
    expect(parseAtHand(texts[0] as string)).toBeDefined();
    await parseMarkdown(texts[keptParses] as string);
    expect(parseAtHand(texts[1] as string)).toBeUndefined();
    for (const text of [texts[0], ...texts.slice(2)]) {
      expect(parseAtHand(text as string)).toBeDefined();
    }
  });

  it("drops the parses of fields gone before they started, holding no later text behind them", async () => {
    const workers = fakeParseWorkers();
    workers.behave("hang");
    const [running, gone, alsoGone, later] = ["Running", "Gone", "Also gone", "Later"].map(long);
    const first = render(<Markdown text={running as string} />);
    await settle();
    expect(workers.texts).toEqual([running]);
    // A field gone while its parse runs lets it finish, and keeps it.
    first.unmount();
    for (const text of [gone, alsoGone]) {
      render(<Markdown text={text as string} />).unmount();
    }
    const last = render(<Markdown text={later as string} />);
    act(() => workers.release());
    await settle();
    expect(workers.texts).toEqual([running, later]);
    expect(parseAtHand(running as string)?.tree).toBeDefined();
    act(() => workers.release());
    await settle();
    expect(parsing(last.container)).toBe(false);
    // A dropped text is parsed when asked for again.
    workers.behave("answer");
    expect((await parseMarkdown(gone as string)).tree).toBeDefined();
    expect(workers.texts).toEqual([running, later, gone]);
  });

  it("counts code points, so text of the limit in characters outside the BMP parses on the page", () => {
    const text = "\u{1F600}".repeat(pageParseLimit);
    expect(text.length).toBe(2 * pageParseLimit);
    expect(parseAtHand(text)).toBeDefined();
    expect(parseAtHand(`${text}x`)).toBeUndefined();
  });
});
