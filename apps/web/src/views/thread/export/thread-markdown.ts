import type { ListItem, PhrasingContent, RootContent } from "mdast";
import {
  type AttachmentRead,
  type CodeLink,
  isLinkableUrl,
  type Message,
  type Reference,
  shortForm,
  type ThreadSummary,
} from "@wayfarerlabs/agention-api";
import {
  askTypeLabel,
  authorName,
  byteSize,
  effortLabel,
  impactLabel,
  messageName,
  otherLabel,
  priorityLabel,
  statusLabel,
} from "../../../format.tsx";
import { threadHref } from "../../../routes.ts";
import { filesWithPaths } from "./file-names.ts";
import { hostAfter, inertBlocks, writeMarkdown } from "./inert-markdown.ts";

// A thread exported as Markdown, one file the operator keeps: its head, then
// each live message in order, as the thread page shows it, its detail open,
// its pull requests, branches, references and files as links, and its asks
// with how each ended. A replaced message is its replacement alone. Its files
// link to where the attachments' download puts them beside it, so saving both
// in one folder and extracting the archive there into a folder named after
// it makes the links work (file-names.ts).
//
// The file is built as a Markdown tree and written out under the one set of
// rules a message's own Markdown is (inert-markdown.ts), so every part of it,
// a title or an answer's words as much as a message's text, reads as written:
// nothing in it can change the file's structure, link a bare address, start
// math or a comment, or pass a link off as going elsewhere. Times are ISO
// 8601, as the API gives them, so a file reads the same wherever it is
// opened.

// The file the export downloads as, and the attachments' archive and the
// folder it extracts to, by the thread's number.
export const markdownFileName = (thread: number) => `thread-${thread}.md`;
export const attachmentsFolder = (thread: number) => `attachments-${thread}`;
export const attachmentsFileName = (thread: number) => `${attachmentsFolder(thread)}.zip`;

type Phrasing = PhrasingContent;

const text = (value: string): Phrasing => ({ type: "text", value });

const paragraph = (...children: Phrasing[]): RootContent => ({ type: "paragraph", children });

// link is a link to url, its text label, followed by the host it goes to
// where it leaves Agention and its text is not its own URL (external), as
// the page shows such links.
const link = (label: string, url: string, external = false): Phrasing[] => [
  { type: "link", url, children: [text(label)] },
  ...(external ? hostAfter(url, label) : []),
];

const heading = (depth: 1 | 2 | 3, ...children: Phrasing[]): RootContent => ({
  type: "heading",
  depth,
  children,
});

const item = (children: Phrasing[], checked: boolean | null = null): ListItem => ({
  type: "listItem",
  checked,
  spread: false,
  children: [{ type: "paragraph", children }],
});

// list is items as a list, or nothing when there are none.
const list = (items: ListItem[]): RootContent[] =>
  items.length === 0 ? [] : [{ type: "list", ordered: false, spread: false, children: items }];

// plainBlock is plain text of several lines as paragraphs that keep its line
// breaks, each line without the indentation Markdown would read as code.
function plainBlock(value: string): RootContent[] {
  return value
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((block) =>
      paragraph(
        ...block
          .split("\n")
          .flatMap((line, index): Phrasing[] =>
            index === 0 ? [text(line.trimStart())] : [{ type: "break" }, text(line.trimStart())],
          ),
      ),
    );
}

// The absolute address of a thread, or of a message in it, on the server the
// export came from.
const threadUrl = (origin: string, thread: number, seq?: number) =>
  new URL(threadHref(thread, seq), origin).href;

// A message's author, saying when the operator's program wrote it.
function author(message: Message): string {
  const name = authorName(message.author);
  return message.method === "api_key" ? `${name} (by program)` : name;
}

// quotedLabels lists suggested answers by their labels, each in quotes.
const quotedLabels = (labels: string[]) => labels.map((label) => `"${label}"`).join(", ");

type Ask = NonNullable<Message["asks"]>[number];
type AnswerRead = NonNullable<Message["answers"]>[number];

// answerEvent says what an answer a message carries chose, as the message
// on the page says it: the suggested answers picked, Other, or a decline, and
// the answer's own words beneath.
function answerEvent(answer: AnswerRead, asks: ReadonlyMap<number, Ask>): RootContent[] {
  if (answer.declined) {
    return [paragraph(text(`Declined ask ${answer.ask}.`))];
  }
  const suggested =
    answer.labels !== undefined || (asks.get(answer.ask)?.suggestions.length ?? 0) > 0;
  const chose =
    answer.labels !== undefined
      ? `: ${quotedLabels(answer.labels)}${answer.text === undefined ? "." : ", with notes"}`
      : suggested && answer.text !== undefined
        ? `: ${otherLabel}`
        : ":";
  return [
    paragraph(text(`Answered ask ${answer.ask}${chose}`)),
    ...(answer.text === undefined ? [] : plainBlock(answer.text)),
    ...(answer.ask_live
      ? []
      : [paragraph(text(`Ask ${answer.ask} has since been revised or retracted.`))]),
  ];
}

// events says what a message does besides its text: answer asks, withdraw
// them, set the topic, settle the thread.
function events(message: Message, asks: ReadonlyMap<number, Ask>): RootContent[] {
  return [
    ...(message.answers ?? []).flatMap((answer) => answerEvent(answer, asks)),
    ...(message.withdrawals ?? []).map((withdrawal) =>
      paragraph(text(`Withdrew ask ${withdrawal.ask}: ${withdrawal.reason}`)),
    ),
    ...(message.topic === undefined
      ? []
      : [paragraph(text(`Set the topic to "${message.topic}".`))]),
    ...(message.settles === true ? [paragraph(text("Settled the thread."))] : []),
  ];
}

// section is a heading over its blocks, or nothing when it has none.
const section = (name: string, blocks: RootContent[]): RootContent[] =>
  blocks.length === 0 ? [] : [heading(3, text(name)), ...blocks];

const codeLinkItem = (entry: CodeLink): ListItem =>
  item(
    entry.url !== undefined && isLinkableUrl(entry.url)
      ? link(shortForm(entry), entry.url, true)
      : [text(shortForm(entry))],
  );

// referenceItem writes a reference as the page shows it: its label, a link
// where its URL is one, followed by its host, or else to its thread, then its
// identifier as code, its thread's number beside a URL, and a URL that is not
// a link as text.
function referenceItem(reference: Reference, origin: string): ListItem {
  const url = reference.url !== undefined && isLinkableUrl(reference.url) ? reference.url : "";
  const thread = reference.thread_id;
  const label =
    url !== ""
      ? link(reference.label, url, true)
      : thread !== undefined
        ? link(`#${thread} ${reference.label}`, threadUrl(origin, thread))
        : [text(reference.label)];
  return item([
    ...label,
    ...(reference.identifier === undefined
      ? []
      : [text(" "), { type: "inlineCode", value: reference.identifier } satisfies Phrasing]),
    ...(url !== "" && thread !== undefined
      ? [text(" "), ...link(`#${thread}`, threadUrl(origin, thread))]
      : []),
    ...(url === "" && reference.url !== undefined ? [text(` ${reference.url}`)] : []),
  ]);
}

// fileItem writes a file by its name, linked to where the extracted
// attachments' archive puts it beside the export (href) unless its contents
// are gone, with its type and size.
function fileItem(file: AttachmentRead, href: string): ListItem {
  const facts = `${file.type}, ${byteSize(file.size)}`;
  return file.missing === true
    ? item([text(`${file.name} (${facts}, missing)`)])
    : item([...link(file.name, href), text(` (${facts})`)]);
}

// askState says how an ask stands, as its card does.
function askState(thread: number, ask: Ask): string {
  if (ask.withdrawal !== undefined) {
    return `Withdrawn in ${messageName(thread, ask.withdrawal.seq)}: ${ask.withdrawal.reason}`;
  }
  if (ask.open) {
    return "Open.";
  }
  if (ask.answer === undefined) {
    return "Answered.";
  }
  return `${ask.answer.declined ? "Declined" : "Answered"} in ${messageName(thread, ask.answer.seq)}.`;
}

// askBlocks writes an ask as its card shows it: its number and question, how
// it stands, its type, priority, impact and effort, when to answer by and what
// happens without an answer, then its suggested answers, checked where
// picked, with Other and the answer's own words.
function askBlocks(thread: number, ask: Ask): RootContent[] {
  const answer = ask.answer?.declined === false ? ask.answer : undefined;
  const facts = [
    askTypeLabel[ask.type],
    priorityLabel[ask.priority],
    impactLabel[ask.impact],
    ...(ask.effort === undefined ? [] : [effortLabel[ask.effort].spoken]),
  ].join(", ");
  const box = (picked: boolean) => (answer === undefined ? null : picked);
  const suggestions = ask.suggestions.map((suggestion, index) =>
    item(
      [
        text(
          suggestion.description === ""
            ? suggestion.label
            : `${suggestion.label}: ${suggestion.description}`,
        ),
      ],
      box(answer?.picks?.includes(index) === true),
    ),
  );
  const other =
    answer?.text !== undefined && answer.picks === undefined
      ? ask.suggestions.length > 0
        ? [item([text(otherLabel)], true)]
        : []
      : undefined;
  const words =
    answer?.text === undefined
      ? []
      : other === undefined
        ? [paragraph(text("Notes:")), ...plainBlock(answer.text)]
        : plainBlock(answer.text);
  return [
    heading(3, text(`Ask ${ask.number}: ${ask.question}`)),
    paragraph(text(askState(thread, ask))),
    paragraph(text(facts)),
    ...(ask.answer_by === undefined ? [] : [paragraph(text(`Answer by ${ask.answer_by}.`))]),
    ...(ask.fallback === undefined || ask.fallback === ""
      ? []
      : [
          paragraph(
            text(
              ask.answer_by === undefined
                ? "If there is no answer:"
                : `If there is no answer by ${ask.answer_by}:`,
            ),
          ),
          ...plainBlock(ask.fallback),
        ]),
    ...list([...suggestions, ...(other ?? [])]),
    ...words,
  ];
}

// messageBlocks gives one live message: its number, author and time, what it
// does, its text and detail, its pull requests, branches, references and
// files, and its asks.
async function messageBlocks(
  thread: number,
  message: Message,
  asks: ReadonlyMap<number, Ask>,
  origin: string,
  signal: AbortSignal | undefined,
): Promise<RootContent[]> {
  // Where each file sits beside the export, as a relative URL.
  const files = filesWithPaths(message).map(({ file, path }) => ({
    file,
    href: [attachmentsFolder(thread), ...path.split("/")].map(encodeURIComponent).join("/"),
  }));
  return [
    heading(
      2,
      text(`${messageName(thread, message.seq)}, ${author(message)}, ${message.created_at}`),
    ),
    ...events(message, asks),
    ...(message.text === undefined ? [] : await inertBlocks(message.text, files, signal)),
    ...section(
      "Details",
      message.detail === undefined ? [] : await inertBlocks(message.detail, files, signal),
    ),
    ...section("Pull requests", list((message.pull_requests ?? []).map(codeLinkItem))),
    ...section("Branches", list((message.branches ?? []).map(codeLinkItem))),
    ...section(
      "References",
      list((message.references ?? []).map((each) => referenceItem(each, origin))),
    ),
    ...section("Files", list(files.map(({ file, href }) => fileItem(file, href)))),
    ...(message.asks ?? []).flatMap((ask) => askBlocks(thread, ask)),
  ];
}

// threadMarkdown writes a thread as Markdown: its head, with its number
// linking to it on the server at origin, then each of its live messages in
// order. messages are the thread's, in order, replaced ones included, which
// it leaves out. After each message it awaits between, told how many it has
// written of how many, so a caller can say how far it is and let the page
// run meanwhile. Once signal aborts, it waits for no parse.
export async function threadMarkdown(
  thread: ThreadSummary,
  messages: readonly Message[],
  origin: string,
  between: (written: number, of: number) => Promise<void> = async () => {},
  signal?: AbortSignal,
): Promise<string> {
  const live = messages.filter((message) => message.live);
  const asks = new Map(
    live.flatMap((message) => (message.asks ?? []).map((ask) => [ask.number, ask])),
  );
  const settled =
    thread.settled_by === undefined ? "" : `, settled by ${authorName(thread.settled_by)}`;
  const parts = [
    writeMarkdown([
      heading(1, text(`#${thread.id} ${thread.title}`)),
      ...list([
        item([text("Thread: "), ...link(`#${thread.id}`, threadUrl(origin, thread.id))]),
        item([text(`Agent: ${thread.agent}`)]),
        item([text(`Session: ${thread.session}`)]),
        ...(thread.topic === undefined ? [] : [item([text(`Topic: ${thread.topic}`)])]),
        item([text(`Status: ${statusLabel[thread.status].spoken}${settled}`)]),
        item([text(`Started: ${thread.created_at}`)]),
        item([text(`Last changed: ${thread.updated_at}`)]),
      ]),
    ]),
  ];
  for (const [index, message] of live.entries()) {
    parts.push(writeMarkdown(await messageBlocks(thread.id, message, asks, origin, signal)));
    await between(index + 1, live.length);
  }
  return `${parts.join("\n\n")}\n`;
}
