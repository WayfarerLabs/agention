import type { Message } from "@wayfarerlabs/agention-api";
import type { Heading, Link, List, Nodes, Root, RootContent } from "mdast";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askTypeLabel } from "../../../format.tsx";
import { fakeParseWorkers } from "../../../markdown/fake-parse-worker.ts";
import { plainText } from "../../../markdown/Markdown.tsx";
import { pageParseLimit, parseMarkdown, parseTimeLimit } from "../../../markdown/parse.ts";
import { parseTree } from "../../../markdown/parser.ts";
import { answerTo, ask, message, operatorMessage, threadSummary } from "../../../test-support.tsx";
import { attachmentsFileName, markdownFileName, threadMarkdown } from "./thread-markdown.ts";

// The export is read back with the web UI's own Markdown parser, and checked
// by its structure: its headings and their order, its links and where they
// go, its lists and their checks, and that plain text comes back as written.
// What its labels say is the page's wording, not checked here.

const origin = "https://agention.test";

function nodesOf(root: Nodes): Nodes[] {
  const all: Nodes[] = [];
  const pending: Nodes[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    all.push(node);
    if ("children" in node) {
      pending.push(...[...node.children].reverse());
    }
  }
  return all;
}

const headings = (root: Root, depth: number) =>
  root.children.filter((node): node is Heading => node.type === "heading" && node.depth === depth);
const links = (root: Nodes) => nodesOf(root).filter((node): node is Link => node.type === "link");
const lists = (root: Nodes) => nodesOf(root).filter((node): node is List => node.type === "list");

// after gives the top-level blocks after a heading, up to the next heading of
// its depth or above.
function after(root: Root, heading: Heading): RootContent[] {
  const start = root.children.indexOf(heading) + 1;
  const rest = root.children.slice(start);
  const end = rest.findIndex((node) => node.type === "heading" && node.depth <= heading.depth);
  return end === -1 ? rest : rest.slice(0, end);
}

const markdownOf = (messages: Message[], overrides = {}) =>
  threadMarkdown(
    threadSummary({ last_seq: messages.at(-1)?.seq ?? 1, ...overrides }),
    messages,
    origin,
  );

const exported = async (messages: Message[], overrides = {}) =>
  parseTree(await markdownOf(messages, overrides));

describe("a thread exported as Markdown", () => {
  it("is named for the thread, and its attachments' archive too", async () => {
    expect(markdownFileName(41)).toBe("thread-41.md");
    expect(attachmentsFileName(41)).toBe("attachments-41.zip");
  });

  it("heads the file with the thread's title, linking to the thread", async () => {
    const root = await exported([message(1, { text: "Hello" })]);
    const [title] = headings(root, 1);
    expect(root.children[0]).toBe(title);
    expect(plainText(title as Heading)).toBe("#41 Choose a database");
    expect(links(root).map((link) => link.url)).toContain(`${origin}/t/41`);
  });

  it("holds each live message in order, a replaced one only as its replacement", async () => {
    const root = await exported([
      message(1, { text: "first" }),
      operatorMessage(2, { text: "replaced words", live: false, replaced_by: 3 }),
      operatorMessage(3, { text: "replacing words", replaces: 2 }),
      message(4, { text: "last" }),
    ]);
    const heads = headings(root, 2).map((heading) => plainText(heading));
    expect(heads).toHaveLength(3);
    ["#41.1", "#41.3", "#41.4"].forEach((name, index) => expect(heads[index]).toContain(name));
    expect(plainText(root)).not.toContain("replaced words");
    expect(plainText(root)).toContain("replacing words");
  });

  it("keeps a message's text and detail as Markdown, the detail under a heading of its own", async () => {
    const root = await exported([
      message(1, { text: "Read **this**.", detail: "The `long` form." }),
    ]);
    const [head] = headings(root, 2);
    const body = after(root, head as Heading);
    expect(body.some((node) => nodesOf(node).some((each) => each.type === "strong"))).toBe(true);
    const [detail] = headings(root, 3);
    expect(
      after(root, detail as Heading).some((node) =>
        nodesOf(node).some((each) => each.type === "inlineCode"),
      ),
    ).toBe(true);
  });

  it("closes a block a message's Markdown leaves open, so what follows stays structured", async () => {
    const unclosed = "A log:\n\n```\nstep 1\nstep 2";
    const root = await exported([
      message(1, { text: "Summary", detail: unclosed }),
      message(2, { text: "Next" }),
    ]);
    expect(headings(root, 2)).toHaveLength(2);
    const code = nodesOf(root).find((node) => node.type === "code");
    expect(code !== undefined && "value" in code ? code.value : undefined).toBe("step 1\nstep 2");
  });

  it("links pull requests and branches by their URLs, and names those without one", async () => {
    const root = await exported([
      message(1, {
        text: "Opened",
        pull_requests: [{ repo: "acme/app", number: 7, url: "https://github.com/acme/app/pull/7" }],
        branches: [{ repo: "acme/app", branch: "feat/x" }],
      }),
    ]);
    const found = links(root);
    expect(found.find((link) => plainText(link) === "acme/app#7")?.url).toBe(
      "https://github.com/acme/app/pull/7",
    );
    expect(found.some((link) => plainText(link) === "acme/app:feat/x")).toBe(false);
    expect(plainText(root)).toContain("acme/app:feat/x");
  });

  it("links references to their URLs and to the threads they name", async () => {
    const root = await exported([
      message(1, {
        text: "See",
        references: [
          { label: "CI run", url: "https://ci.example/runs/1", identifier: "run `1`" },
          { label: "Earlier", thread_id: 12 },
        ],
      }),
    ]);
    const urls = links(root).map((link) => link.url);
    expect(urls).toContain("https://ci.example/runs/1");
    expect(urls).toContain(`${origin}/t/12`);
    const code = nodesOf(root).find((node) => node.type === "inlineCode");
    expect(code !== undefined && "value" in code ? code.value : undefined).toBe("run `1`");
  });

  it("links each file where the attachments' archive puts it, and a missing one not at all", async () => {
    const root = await exported([
      message(3, {
        text: "Files",
        attachments: [
          { name: "shot (1) é#.png", file: "a".repeat(22), size: 10, type: "image/png" },
          { name: "gone.log", file: "b".repeat(22), size: 5, type: "text/plain", missing: true },
        ],
      }),
    ]);
    const files = links(root).filter((link) => !link.url.startsWith("https:"));
    expect(files.map((link) => plainText(link))).toEqual(["shot (1) é#.png"]);
    expect(decodeURIComponent(files[0]?.url.split("/").at(-1) ?? "")).toBe("shot (1) é#.png");
    expect(files[0]?.url).toBe(`attachments-41/3/${encodeURIComponent("shot (1) é#.png")}`);
    expect(plainText(root)).toContain("gone.log");
  });

  it("links a file by the safe name the archive gives it, keeping its own name as the link's text", async () => {
    const file = (name: string) => ({ name, file: "a".repeat(22), size: 1, type: "text/plain" });
    const root = await exported([
      message(2, { text: "Files", attachments: [file("a:b?.txt"), file("A_B_.TXT"), file("con")] }),
    ]);
    const files = links(root).filter((link) => !link.url.startsWith("https:"));
    expect(files.map((link) => [plainText(link), link.url])).toEqual([
      ["a:b?.txt", "attachments-41/2/a_b_.txt"],
      ["A_B_.TXT", `attachments-41/2/${encodeURIComponent("A_B_ (2).TXT")}`],
      ["con", "attachments-41/2/_con"],
    ]);
  });

  it("has no file links when no message carries files", async () => {
    const root = await exported([message(1, { text: "Nothing attached" })]);
    expect(links(root).every((link) => link.url.startsWith("https:"))).toBe(true);
  });

  it("keeps plain text as written, whatever Markdown it holds", async () => {
    const title = "Fix [bug](x) #3 in *core* <b>&amp; `x` | ~y~ !";
    const words = "- not a list\n# not a heading\n1. not ordered\n    not code\n> not a quote";
    const root = await exported(
      [
        message(1, {
          text: "Asking",
          asks: [
            ask({
              question: "Which ] one #?",
              open: false,
              answer: { seq: 2, declined: false, text: words },
            }),
          ],
        }),
        operatorMessage(2, { answers: [answerTo({ text: words })] }),
      ],
      { title },
    );
    expect(plainText(headings(root, 1)[0] as Heading)).toBe(`#41 ${title}`);
    expect(headings(root, 1)).toHaveLength(1);
    const question = headings(root, 3).find((heading) => plainText(heading).includes("Which"));
    expect(plainText(question as Heading)).toContain("Which ] one #?");
    // The answer's words make no list, heading, code, or quote of their own.
    const kinds = new Set(nodesOf(root).map((node) => node.type));
    expect(kinds.has("blockquote")).toBe(false);
    expect(kinds.has("code")).toBe(false);
    expect(nodesOf(root).filter((node) => node.type === "heading" && node.depth < 3)).toHaveLength(
      3,
    );
    expect(plainText(root)).toContain("- not a list");
    expect(plainText(root)).toContain("# not a heading");
  });

  it("checks an answered ask's picks and leaves an open ask's suggestions unchecked", async () => {
    const root = await exported(
      [
        message(1, {
          text: "Two asks",
          asks: [
            ask({ number: 1 }),
            ask({
              number: 2,
              multiple: true,
              suggestions: [
                { label: "A", description: "" },
                { label: "B", description: "" },
                { label: "C", description: "" },
              ],
              open: false,
              answer: {
                seq: 2,
                declined: false,
                picks: [0, 2],
                labels: ["A", "C"],
                text: "and why",
              },
            }),
          ],
        }),
        operatorMessage(2, {
          answers: [answerTo({ ask: 2, picks: [0, 2], labels: ["A", "C"], text: "and why" })],
        }),
      ],
      { status: "open" },
    );
    const [open, answered] = headings(root, 3).filter((heading) =>
      plainText(heading).startsWith("Ask"),
    );
    const checks = (heading: Heading) =>
      after(root, heading)
        .flatMap((node) => lists(node))
        .flatMap((list) => list.children.map((item) => item.checked));
    expect(checks(open as Heading)).toEqual([null, null]);
    expect(checks(answered as Heading)).toEqual([true, false, true]);
  });

  it("checks Other on an ask answered in the operator's own words alone", async () => {
    const root = await exported([
      message(1, {
        text: "Asking",
        asks: [ask({ open: false, answer: { seq: 2, declined: false, text: "Neither" } })],
      }),
      operatorMessage(2, { answers: [answerTo({ text: "Neither" })] }),
    ]);
    const [card] = headings(root, 3);
    const items = after(root, card as Heading)
      .flatMap((node) => lists(node))
      .flatMap((list) => list.children);
    expect(items.map((item) => item.checked)).toEqual([false, false, true]);
  });

  it("gives every ask's type, a decision's too", async () => {
    const types = ["decision", "review", "merge", "action"] as const;
    const root = await exported([
      message(1, { asks: types.map((type, index) => ask({ number: index + 1, type })) }),
    ]);
    const facts = headings(root, 3).map((card) => plainText(after(root, card)[1] as Nodes));
    expect(facts).toHaveLength(types.length);
    types.forEach((type, index) => expect(facts[index]?.startsWith(askTypeLabel[type])).toBe(true));
  });
});

describe("a message's own Markdown in the export", () => {
  // Every link the export holds is https, or one of the thread's files
  // beside it.
  const safeLinks = (root: Root) =>
    links(root).every(
      (link) => /^https:\/\//.test(link.url) || link.url.startsWith("attachments-41/"),
    );

  it("holds raw HTML as text, so it neither runs nor swallows the messages after it", async () => {
    const root = await exported([
      message(1, {
        text: "Look <img src=x onerror=alert(1)> here",
        detail: "<script>alert(1)</script>\n\n<details>\n<summary>open</summary>\n\nhidden",
      }),
      message(2, { text: "After" }),
    ]);
    expect(nodesOf(root).some((node) => node.type === "html")).toBe(false);
    expect(headings(root, 2)).toHaveLength(2);
    expect(plainText(root)).toContain("<script>alert(1)</script>");
    expect(plainText(root)).toContain("<img src=x onerror=alert(1)>");
  });

  it("loads no image, linking an https one and naming any other", async () => {
    const root = await exported([
      message(1, {
        text: "![pixel](https://track.example/p.png) ![plain](http://plain.example/p.png) ![run](javascript:alert(1))",
      }),
    ]);
    expect(nodesOf(root).some((node) => node.type === "image")).toBe(false);
    expect(links(root).map((link) => link.url)).toContain("https://track.example/p.png");
    expect(safeLinks(root)).toBe(true);
    expect(plainText(root)).toContain("plain");
    expect(plainText(root)).toContain("run");
  });

  it("keeps only https links, any other as its text", async () => {
    const root = await exported([
      message(1, {
        text: "[click](javascript:alert(1)) [mail](mailto:a@b.example) [ok](https://ok.example)",
      }),
    ]);
    expect(safeLinks(root)).toBe(true);
    expect(links(root).map((link) => plainText(link))).toContain("ok");
    expect(plainText(root)).toContain("click");
  });

  it("sets a message's headings below the export's own", async () => {
    const root = await exported([
      message(1, { text: "# Forged one\n\nForged two\n===\n\n## Forged three" }),
      message(2, { text: "After" }),
    ]);
    const forged = nodesOf(root).filter(
      (node): node is Heading => node.type === "heading" && plainText(node).startsWith("Forged"),
    );
    expect(forged).toHaveLength(3);
    expect(forged.every((heading) => heading.depth > 3)).toBe(true);
    expect(headings(root, 2)).toHaveLength(2);
  });

  it("resolves a message's references against its own definitions alone, and keeps none", async () => {
    const root = await exported([
      message(1, { text: "[mine][ref]\n\n[ref]: https://one.example" }),
      message(2, { text: "[theirs][ref] and [ref]" }),
    ]);
    expect(nodesOf(root).some((node) => node.type === "definition")).toBe(false);
    expect(links(root).filter((link) => link.url === "https://one.example")).toHaveLength(1);
    expect(links(root).find((link) => link.url === "https://one.example")?.children).toEqual([
      expect.objectContaining({ value: "mine" }),
    ]);
  });

  it("escapes every $, in its text and the thread's, so no viewer reads math", async () => {
    const text = await markdownOf(
      [message(1, { text: "$$\nx^2\n$$\n\nCosts $5 and $x$", detail: "Inline $y$" })],
      { title: "Budget $100" },
    );
    expect(text).not.toMatch(/(?<!\\)\$/);
  });

  it("links a message's own files by name where the archive puts them", async () => {
    const root = await exported([
      message(3, {
        text: "[the log](attachment:build%20log.txt) and [gone](attachment:none.txt)",
        attachments: [{ name: "build log.txt", file: "a".repeat(22), size: 1, type: "text/plain" }],
      }),
    ]);
    const log = links(root).find((link) => plainText(link) === "the log");
    expect(log?.url).toBe("attachments-41/3/build%20log.txt");
    expect(links(root).some((link) => plainText(link) === "gone")).toBe(false);
  });

  it("keeps no code block's language, a diagram's included", async () => {
    const root = await exported([
      message(1, { text: "```dataviewjs\nrun()\n```\n\n```mermaid\nflowchart LR\n```" }),
    ]);
    const codes = nodesOf(root).flatMap((node) => (node.type === "code" ? [node.lang] : []));
    expect(codes).toEqual([null, null]);
  });

  it("escapes bare URLs and addresses, so no viewer makes links of them", async () => {
    const text = await markdownOf([
      message(1, {
        text: "See http://evil.example, www.evil.example, a@b.co, and ftp://x.example.",
        detail: "Also WWW.EVIL.example and https://plain.example/path",
      }),
    ]);
    // What GFM's automatic links, and viewers' own, would read as a link, in the
    // message, below the thread's own link.
    const body = text.slice(text.indexOf("## "));
    expect(body).not.toMatch(/[A-Za-z0-9]:\/\//);
    expect(body).not.toMatch(/[Ww]\.[-.\w]/);
    expect(body).not.toMatch(/[+\-.\w]@[-.\w]/);
    expect(
      links(parseTree(text)).every((link) => link.url.startsWith("https://agention.test")),
    ).toBe(true);
  });

  it("follows a link whose text is not its own URL with the host it goes to", async () => {
    const root = await exported([
      message(1, {
        text: "[https://github.com/login](https://evil.example/x) and [https://same.example/](https://same.example/)",
      }),
    ]);
    const paragraph = nodesOf(root).find(
      (node) => node.type === "paragraph" && plainText(node).includes("github"),
    );
    const parts = paragraph !== undefined && "children" in paragraph ? paragraph.children : [];
    const index = parts.findIndex(
      (node) => node.type === "link" && node.url === "https://evil.example/x",
    );
    expect(parts[index + 1]).toMatchObject({ type: "text" });
    expect(plainText(parts[index + 1] as Nodes)).toContain("(evil.example)");
    expect(plainText(paragraph as Nodes)).not.toContain("(same.example)");
  });

  it("escapes %%, so no viewer reads a comment", async () => {
    const text = await markdownOf([message(1, { text: "Before %%hidden%% after" })]);
    expect(text).toContain("\\%%hidden\\%%");
  });

  it("shows what nests deeper than the renderer goes as words, never run together", async () => {
    const quotes = ">".repeat(31);
    const root = await exported([
      message(1, {
        text: `${quotes}> one\\\n${quotes}> two`,
        detail: `${quotes} a | b\n${quotes} --- | ---\n${quotes} c | d`,
      }),
    ]);
    const lines = nodesOf(root).find(
      (node) => node.type === "paragraph" && plainText(node).startsWith("one"),
    );
    expect(
      lines !== undefined && "children" in lines ? lines.children.map((node) => node.type) : [],
    ).toEqual(["text", "break", "text"]);
    const cells = nodesOf(root).flatMap((node) =>
      node.type === "tableCell" ? [plainText(node)] : [],
    );
    expect(cells).toEqual(["a", "b", "c", "d"]);
  });
});

describe("a message's long Markdown in the export", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // A detail past what parses on the page.
  const longDetail = [
    "## Findings",
    "",
    "| Check | Result |",
    "| --- | --- |",
    "| tests | pass |",
    "",
    "See [the notes](https://example.com/notes).",
    "",
    "Padding. ".repeat(pageParseLimit / 9),
  ].join("\n");

  it("is parsed off the page and written as Markdown, as a short one is", async () => {
    expect(longDetail.length).toBeGreaterThan(pageParseLimit);
    const root = await exported([message(1, { text: "Summary", detail: longDetail })]);
    expect(fakeParseWorkers().texts).toEqual([longDetail]);
    expect(headings(root, 5).map((heading) => plainText(heading))).toEqual(["Findings"]);
    expect(nodesOf(root).some((node) => node.type === "table")).toBe(true);
    expect(links(root).map((link) => link.url)).toContain("https://example.com/notes");
    expect(nodesOf(root).some((node) => node.type === "code")).toBe(false);
  });

  it("leaves the worker no text of an export that ended while it waited", async () => {
    const workers = fakeParseWorkers();
    workers.behave("hang");
    // The worker is busy with another text, so the export's details wait.
    const other = `Another *text*. ${"x".repeat(pageParseLimit)}`;
    void parseMarkdown(other);
    const ending = new AbortController();
    const writing = threadMarkdown(
      threadSummary({ last_seq: 2 }),
      [
        message(1, { text: "First", detail: longDetail }),
        message(2, { text: "Second", detail: `${longDetail} Again.` }),
      ],
      origin,
      async () => {},
      ending.signal,
    );
    // The export waits for its first detail.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(workers.texts).toEqual([other]);
    ending.abort();
    workers.release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(workers.texts).toEqual([other]);
    await writing;
  });

  it("is kept whole in a code block when its parse runs over its time, and the messages after it stay structured", async () => {
    vi.useFakeTimers();
    fakeParseWorkers().behave("hang");
    const writing = exported([
      message(1, { text: "Summary", detail: longDetail }),
      message(2, { text: "Next **step**" }),
    ]);
    await vi.advanceTimersByTimeAsync(parseTimeLimit);
    const root = await writing;
    const code = nodesOf(root).find((node) => node.type === "code");
    expect(code !== undefined && "value" in code ? code.value : undefined).toBe(longDetail);
    expect(headings(root, 2)).toHaveLength(2);
    expect(nodesOf(root).some((node) => node.type === "strong")).toBe(true);
  });
});

describe("the export's own plain text", () => {
  it("keeps an answer's line breaks", async () => {
    const root = await exported([
      message(1, { text: "Asking", asks: [ask()] }),
      operatorMessage(2, { answers: [answerTo({ text: "line one\nline two" })] }),
    ]);
    const paragraph = nodesOf(root).find(
      (node) => node.type === "paragraph" && plainText(node).startsWith("line one"),
    );
    expect(
      paragraph !== undefined && nodesOf(paragraph).some((node) => node.type === "break"),
    ).toBe(true);
  });

  it("links a URL whole whatever punctuation it holds", async () => {
    const url = "https://x.example/a_(b)c>d";
    const root = await exported([message(1, { text: "See", references: [{ label: "odd", url }] })]);
    expect(links(root).find((link) => plainText(link) === "odd")?.url).toBe(url);
  });
});

describe("the export's plain fields and links, under the same rules as a message's text", () => {
  const risky = "see http://evil.example, www.evil.example, a@b.co, %%hidden%% $5";

  it("escapes bare addresses, comments, and math in every plain field", async () => {
    const text = await markdownOf(
      [
        message(1, {
          text: "Asking",
          asks: [
            ask({
              question: risky,
              suggestions: [{ label: risky, description: risky }],
              fallback: risky,
              open: false,
              answer: { seq: 2, declined: false, text: risky },
            }),
            ask({ number: 2, open: false, withdrawal: { seq: 3, reason: risky } }),
          ],
        }),
        operatorMessage(2, { answers: [answerTo({ text: risky })] }),
        message(3, { text: "Withdrawing", withdrawals: [{ ask: 2, reason: risky }] }),
      ],
      { title: `${risky} #` },
    );
    // Link destinations, the thread's own among them, are not text.
    const shown = text.replace(/\]\([^)]*\)/g, "]()");
    expect(shown).not.toMatch(/[A-Za-z0-9]:\/\//);
    expect(shown).not.toMatch(/(?<!\\)%%/);
    expect(shown).not.toMatch(/(?<!\\)\$/);
    expect(shown).not.toMatch(/[+\-.\w]@[-.\w]/);
    expect(plainText(headings(parseTree(text), 1)[0] as Heading)).toBe(`#41 ${risky} #`);
  });

  it("follows a reference's or a pull request's link with its host, but not a thread's", async () => {
    const root = await exported([
      message(1, {
        text: "See",
        references: [
          { label: "https://github.com/login", url: "https://evil.example/x" },
          { label: "Earlier", thread_id: 12 },
        ],
        pull_requests: [{ repo: "acme/app", number: 7, url: "https://github.com/acme/app/pull/7" }],
      }),
    ]);
    const items = nodesOf(root)
      .filter((node) => node.type === "listItem")
      .map((node) => plainText(node));
    expect(items).toContain("https://github.com/login (evil.example)");
    expect(items).toContain("acme/app#7 (github.com)");
    expect(items).toContain("#12 Earlier");
  });
});
