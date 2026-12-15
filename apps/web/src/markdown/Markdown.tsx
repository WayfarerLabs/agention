import { isLinkableUrl } from "@wayfarerlabs/agention-api";
import type { List, Nodes, Root, RootContent, Table } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmStrikethroughFromMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import {
  type CSSProperties,
  createContext,
  createElement,
  Fragment,
  type MouseEvent,
  type ReactNode,
  useContext,
  useMemo,
} from "react";
import { ErrorBoundary } from "../boundary.tsx";
import { plainClick } from "../router.tsx";
import { CodeBlock } from "./CodeBlock.tsx";
import { Diagram } from "./Diagram.tsx";

// Agention's Markdown: CommonMark with GitHub's tables, task lists and
// strikethrough, rendered inert. Nothing in the text can run, load or style
// anything: raw HTML shows as text, images show as links, only absolute https
// links are live, besides links to the message's own files, and no class or
// attribute comes from the text. A fenced block carries a button that copies
// its text. One whose language is mermaid is a diagram, which is drawn in a
// sandboxed frame and shows as an image the page makes from the frame's
// answer. Bare URLs stay text, since GFM's autolink literals are not enabled,
// and so do footnotes, which would generate links and ids.
//
// Nor can the text take the page down. A line that opens more blocks than
// maxNesting is shown as text without being parsed, since the parser's cost
// grows faster than such text; the renderer shows anything nested deeper than
// maxNesting as its text, so no tree exhausts the stack; and a field that
// fails to render anyway falls back to its text.

export const maxNesting = 32;

// Headings in the text sit this many levels below the page's own heading.
const headingLevelsBelowPage = 2;

export function parseMarkdown(text: string): Root {
  return fromMarkdown(text, {
    extensions: [gfmStrikethrough(), gfmTable(), gfmTaskListItem()],
    mdastExtensions: [
      gfmStrikethroughFromMarkdown(),
      gfmTableFromMarkdown(),
      gfmTaskListItemFromMarkdown(),
    ],
  });
}

// A block quote marker or a list item marker at the start of a line, after
// the markers before it.
const blockMarker = /[ \t]*(?:>|[-*+](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$))/y;

// opensTooManyBlocks says whether a line of text opens more nested blocks,
// block quotes and list items in any mix, than maxNesting.
export function opensTooManyBlocks(text: string): boolean {
  for (const line of text.split(/\r\n|\r|\n/)) {
    let opened = 0;
    blockMarker.lastIndex = 0;
    while (blockMarker.exec(line) !== null) {
      opened++;
      if (opened > maxNesting) {
        return true;
      }
    }
  }
  return false;
}

// liveUrl returns the parsed URL a link goes to, or undefined when the URL is
// shown as text. The link's href is the parsed URL, so what the browser
// follows is exactly what the rule checked.
export function liveUrl(url: string): URL | undefined {
  if (!isLinkableUrl(url)) {
    return undefined;
  }
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

// ExternalLink is a live link to somewhere outside Agention. It opens in a new
// tab, so following it never loses a draft, and sends no referrer. When its
// text is not its own URL, the link's host follows it, since a phone cannot
// show where a link goes before it is followed.
export function ExternalLink({
  url,
  text,
  children,
}: {
  url: URL;
  // The link's text, to compare with its URL.
  text: string;
  children: ReactNode;
}) {
  const showsItsUrl = text === url.href || liveUrl(text)?.href === url.href;
  return (
    <>
      <a
        href={url.href}
        rel="noopener noreferrer nofollow"
        referrerPolicy="no-referrer"
        target="_blank"
      >
        {children}
      </a>
      {!showsItsUrl && <span className="host"> ({url.host})</span>}
    </>
  );
}

// How a message's text links to one of its own files, by name: where the
// link goes, and either what opening it in place does, or that it opens in
// a new tab, or the name it downloads under.
type FileLink =
  | { href: string; open: () => void }
  | { href: string; newTab: true }
  | { href: string; download: string };

// The files a message's text may link to: the link to the file the message
// carries under a name, or undefined when it carries none by that name.
export type FileLinks = (name: string) => FileLink | undefined;

const FileLinksContext = createContext<FileLinks | undefined>(undefined);

// The scheme of a link to one of the message's own files, by its name,
// percent-encoded where needed or written in angle brackets.
const attachmentScheme = /^attachment:/i;

// AttachmentLink is a link to one of the message's own files, live when the
// name, decoded, is one of them, and otherwise its text.
function AttachmentLink({ url, children }: { url: string; children: ReactNode }) {
  const files = useContext(FileLinksContext);
  let name: string | undefined;
  try {
    name = decodeURIComponent(url.replace(attachmentScheme, ""));
  } catch {
    name = undefined;
  }
  const link = name === undefined || name === "" ? undefined : files?.(name);
  if (link === undefined) {
    return children;
  }
  if ("open" in link) {
    // A plain click opens the file in place; any other, as in a new tab, is
    // the browser's own.
    const open = (event: MouseEvent<HTMLAnchorElement>) => {
      if (plainClick(event)) {
        event.preventDefault();
        link.open();
      }
    };
    return (
      <a href={link.href} onClick={open}>
        {children}
      </a>
    );
  }
  return "newTab" in link ? (
    <a href={link.href} target="_blank" rel="noopener">
      {children}
    </a>
  ) : (
    <a href={link.href} download={link.download}>
      {children}
    </a>
  );
}

interface Context {
  // Link and image reference definitions, by normalized label.
  definitions: Map<string, string>;
  // How many nodes enclose the one being rendered.
  depth: number;
  // Inline content, where raw HTML is a run of text rather than a block.
  inline: boolean;
  // Inside a link, images render as their text and links do not nest.
  inLink: boolean;
  // Inside a tight list, paragraphs render without their own block.
  tight: boolean;
}

// pushChildren adds children to a stack of nodes to visit, so they are taken
// off it in order.
function pushChildren(pending: Nodes[], children: readonly Nodes[]): void {
  for (let index = children.length - 1; index >= 0; index--) {
    pending.push(children[index] as Nodes);
  }
}

// plainText returns the text a node holds, walking the tree without
// recursion.
export function plainText(root: Nodes): string {
  let text = "";
  const pending: Nodes[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ("value" in node) {
      text += node.value;
    } else if (node.type === "image" || node.type === "imageReference") {
      text += node.alt ?? "";
    } else if ("children" in node) {
      pushChildren(pending, node.children);
    }
  }
  return text;
}

// The nodes a line ends after when shown as text: blocks, and their parts
// that hold lines of their own.
const blockNodes = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "list",
  "listItem",
  "code",
  "html",
  "thematicBreak",
  "table",
  "tableRow",
]);

// fallbackText returns the text a node holds as words, for a node shown as
// its text in place of its structure: a line ends at a hard break and after
// each block, and a space follows each table cell, so no two words run
// together. It walks the tree without recursion.
export function fallbackText(root: Nodes): string {
  let text = "";
  const pending: (Nodes | string)[] = [root];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (typeof item === "string") {
      text += item;
      continue;
    }
    const after = blockNodes.has(item.type) ? "\n" : item.type === "tableCell" ? " " : "";
    if (after !== "") {
      pending.push(after);
    }
    if (item.type === "break") {
      text += "\n";
    } else if ("value" in item) {
      text += item.value;
    } else if (item.type === "image" || item.type === "imageReference") {
      text += item.alt ?? "";
    } else if ("children" in item) {
      for (let index = item.children.length - 1; index >= 0; index--) {
        pending.push(item.children[index] as Nodes);
      }
    }
  }
  return text.trimEnd();
}

// collectDefinitions maps each label to the URL of its first definition, as in
// CommonMark, walking the tree without recursion.
export function collectDefinitions(root: Root): Map<string, string> {
  const definitions = new Map<string, string>();
  const pending: Nodes[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === "definition") {
      if (!definitions.has(node.identifier)) {
        definitions.set(node.identifier, node.url);
      }
    } else if ("children" in node) {
      pushChildren(pending, node.children);
    }
  }
  return definitions;
}

function renderLink(
  url: string | undefined,
  text: string,
  children: ReactNode,
  context: Context,
): ReactNode {
  if (url !== undefined && !context.inLink && attachmentScheme.test(url)) {
    return <AttachmentLink url={url}>{children}</AttachmentLink>;
  }
  const live = url === undefined || context.inLink ? undefined : liveUrl(url);
  return live === undefined ? (
    children
  ) : (
    <ExternalLink url={live} text={text}>
      {children}
    </ExternalLink>
  );
}

// An image never loads: it is a link to its URL, labelled with its alt text or
// the URL when it has none, and inside a link it is just that text.
function renderImage(url: string | undefined, alt: string, context: Context): ReactNode {
  const label = alt !== "" ? alt : (url ?? "");
  return renderLink(url, label, label, context);
}

function renderChildren(nodes: RootContent[], context: Context): ReactNode[] {
  const inner = { ...context, depth: context.depth + 1 };
  return nodes.map((node, index) => renderNode(node, inner, index));
}

function renderTable(table: Table, context: Context, key: number): ReactNode {
  const [head, ...body] = table.children;
  const row = (cells: Table["children"][number], cell: "th" | "td", rowKey: number) => (
    <tr key={rowKey}>
      {cells.children.map((child, index) => {
        // Alignment is one of a fixed set of classes.
        const align = table.align?.[index];
        return createElement(
          cell,
          { key: index, className: align ? `align-${align}` : undefined },
          renderChildren(child.children, { ...context, inline: true }),
        );
      })}
    </tr>
  );
  return (
    <div key={key} className="table">
      <table>
        {head !== undefined && <thead>{row(head, "th", 0)}</thead>}
        {body.length > 0 && <tbody>{body.map((cells, index) => row(cells, "td", index))}</tbody>}
      </table>
    </div>
  );
}

// How many digits a numbered list's last number has, for its indent to hold
// its widest marker (styles.css).
const markerDigitsStyle = (list: List): CSSProperties =>
  ({
    "--marker-digits": String((list.start ?? 1) + list.children.length - 1).length,
  }) as CSSProperties;

function renderNode(node: RootContent, context: Context, key: number): ReactNode {
  // Below maxNesting, a node with children shows as its text.
  if (context.depth > maxNesting && "children" in node) {
    return <Fragment key={key}>{fallbackText(node)}</Fragment>;
  }
  const inline = { ...context, inline: true };
  switch (node.type) {
    case "paragraph":
      return context.tight ? (
        <Fragment key={key}>{renderChildren(node.children, inline)}</Fragment>
      ) : (
        <p key={key}>{renderChildren(node.children, inline)}</p>
      );
    case "heading":
      return createElement(
        `h${Math.min(6, node.depth + headingLevelsBelowPage)}`,
        { key },
        renderChildren(node.children, inline),
      );
    case "thematicBreak":
      return <hr key={key} />;
    case "blockquote":
      return (
        <blockquote key={key}>
          {renderChildren(node.children, { ...context, tight: false })}
        </blockquote>
      );
    case "list": {
      const tight = !(node.spread === true || node.children.some((item) => item.spread === true));
      const items = renderChildren(node.children, { ...context, tight });
      return node.ordered === true ? (
        <ol key={key} start={node.start ?? undefined} style={markerDigitsStyle(node)}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
    case "listItem": {
      const task = typeof node.checked === "boolean";
      return (
        <li key={key} className={task ? "task" : undefined}>
          {task && <input type="checkbox" checked={node.checked === true} disabled readOnly />}
          {renderChildren(node.children, context)}
        </li>
      );
    }
    case "code":
      // A mermaid block is a diagram, drawn in isolation; any other info
      // string is not used, so no class comes from the text.
      return node.lang === "mermaid" ? (
        <Diagram key={key} source={node.value} />
      ) : (
        <CodeBlock key={key} code={node.value} />
      );
    case "html":
      // Raw HTML is text; a block of it keeps its line breaks.
      return context.inline ? (
        <Fragment key={key}>{node.value}</Fragment>
      ) : (
        <p key={key} className="raw">
          {node.value}
        </p>
      );
    case "definition":
      return null;
    case "table":
      return renderTable(node, context, key);
    case "text":
      return <Fragment key={key}>{node.value}</Fragment>;
    case "emphasis":
      return <em key={key}>{renderChildren(node.children, inline)}</em>;
    case "strong":
      return <strong key={key}>{renderChildren(node.children, inline)}</strong>;
    case "delete":
      return <del key={key}>{renderChildren(node.children, inline)}</del>;
    case "inlineCode":
      return <code key={key}>{node.value}</code>;
    case "break":
      return <br key={key} />;
    case "link":
    case "linkReference": {
      const url = node.type === "link" ? node.url : context.definitions.get(node.identifier);
      const children = renderChildren(node.children, { ...inline, inLink: true });
      return <Fragment key={key}>{renderLink(url, plainText(node), children, context)}</Fragment>;
    }
    case "image":
    case "imageReference": {
      const url = node.type === "image" ? node.url : context.definitions.get(node.identifier);
      return <Fragment key={key}>{renderImage(url, node.alt ?? "", context)}</Fragment>;
    }
    default:
      // The parser makes no other nodes with the extensions above; anything
      // else would show as its text.
      return <Fragment key={key}>{plainText(node)}</Fragment>;
  }
}

// AsText shows Markdown as the text it is, keeping its line breaks.
function AsText({ text }: { text: string }) {
  return (
    <div className="markdown">
      <p className="plain">{text}</p>
    </div>
  );
}

function Rendered({ text }: { text: string }) {
  const content = useMemo(() => {
    if (opensTooManyBlocks(text)) {
      return undefined;
    }
    const tree = parseMarkdown(text);
    return renderChildren(tree.children, {
      definitions: collectDefinitions(tree),
      depth: 0,
      inline: false,
      inLink: false,
      tight: false,
    });
  }, [text]);
  return content === undefined ? <AsText text={text} /> : <div className="markdown">{content}</div>;
}

// Markdown renders text written as Markdown. Its headings sit two levels below
// the page's own heading, and stop at level six. files, when given, are the
// files its links may name, which a message's text and detail give as its
// own.
export function Markdown({ text, files }: { text: string; files?: FileLinks | undefined }) {
  return (
    <FileLinksContext value={files}>
      <ErrorBoundary key={text} fallback={<AsText text={text} />}>
        <Rendered text={text} />
      </ErrorBoundary>
    </FileLinksContext>
  );
}
