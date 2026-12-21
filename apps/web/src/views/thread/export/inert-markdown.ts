import type { AttachmentRead } from "@wayfarerlabs/agention-api";
import { fileNameKey, isLinkableUrl } from "@wayfarerlabs/agention-api";
import type { BlockContent, Nodes, PhrasingContent, Root, RootContent } from "mdast";
import { gfmStrikethroughToMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableToMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemToMarkdown } from "mdast-util-gfm-task-list-item";
import { type ConstructName, type Options, toMarkdown, type Unsafe } from "mdast-util-to-markdown";
import {
  collectDefinitions,
  fallbackText,
  liveUrl,
  plainText,
} from "../../../markdown/Markdown.tsx";
import { parseMarkdown } from "../../../markdown/parse.ts";
import { maxNesting } from "../../../markdown/parser.ts";

// A message's own Markdown as an exported file holds it: as inert in any
// viewer as the web UI renders it (Markdown.tsx), so nothing a message says
// runs, loads, or reshapes the file around it. It is parsed as the web UI
// parses it, long text off the page (parse.ts), its tree changed as the
// renderer treats each node, and written out again:
//
// - raw HTML is text;
// - an image never loads: it is a link to its URL, labelled with its alt
//   text, or that text alone where the URL is not an https link;
// - only https links stay links, followed by their host where their text is
//   not their URL; a link to one of the message's own files by name,
//   attachment:, goes where the attachments' archive puts that file, and any
//   other is its text, as is a bare URL, escaped so no viewer makes a link of
//   it;
// - references are resolved against the message's own definitions, which
//   are dropped, so no message's definitions reach another's links;
// - headings sit below the export's own, which head the file, each message
//   and each part of it;
// - a code block keeps no language, since some viewers run code blocks of
//   some languages, and draw mermaid diagrams outside the web UI's sandbox;
// - $ is escaped, so no viewer reads math from it, and %%, so none reads a
//   comment.
//
// Writing a tree closes every block it opens, so the result never runs on
// into what follows it. Text the renderer shows as its text, one that opens
// more blocks than it parses or whose parse runs over its time, is kept whole
// in a code block. The rest of the export is written as a tree too
// (thread-markdown.ts), under the same rules (writeMarkdown), so its plain
// text is escaped as a message's is.

// How many levels below its own a message's heading sits: under the file's
// title, a message's heading, and the headings of its parts.
const headingLevelsBelowExport = 3;

// Where escaping a character would change what a construct says.
const literalSpans: ConstructName[] = [
  "autolink",
  "destinationLiteral",
  "destinationRaw",
  "reference",
  "titleQuote",
  "titleApostrophe",
];

// escaped writes an escape for a character between what may come before and
// after it, in text alone.
const escaped = (character: string, before?: string, after?: string): Unsafe => ({
  character,
  ...(before === undefined ? {} : { before }),
  ...(after === undefined ? {} : { after }),
  inConstruct: "phrasing",
  notInConstruct: literalSpans,
});

const writing: Options = {
  bullet: "-",
  emphasis: "*",
  fences: true,
  resourceLink: true,
  rule: "-",
  extensions: [gfmStrikethroughToMarkdown(), gfmTableToMarkdown(), gfmTaskListItemToMarkdown()],
  unsafe: [
    // Math.
    escaped("$"),
    // A comment, in Obsidian.
    escaped("%", undefined, "%"),
    // A bare URL, www. address, or email address, which viewers make links
    // of, as mdast-util-gfm-autolink-literal's writer escapes them.
    escaped(":", "[A-Za-z0-9]", "\\/"),
    escaped(".", "[Ww]", "[\\-.\\w]"),
    escaped("@", "[+\\-.\\w]", "[\\-.\\w]"),
  ],
};

const attachmentScheme = /^attachment:/i;

interface Inert {
  definitions: Map<string, string>;
  // Whether the nodes are blocks, as a root's, a block quote's and a list
  // item's children are, rather than inline.
  flow: boolean;
  // Where each of the message's own files sits beside the export, as a
  // relative URL, by the key of its name.
  files: Map<string, string>;
  depth: number;
  inLink: boolean;
}

const text = (value: string): PhrasingContent => ({ type: "text", value });

// asText is text in place of a node: inline, on one line, or among blocks, a
// paragraph keeping its line breaks.
function asText(value: string, context: Inert): Nodes {
  if (!context.flow) {
    return text(value.replace(/\n/g, " "));
  }
  const children = value
    .split("\n")
    .flatMap((line, index): PhrasingContent[] =>
      index === 0 ? [text(line)] : [{ type: "break" }, text(line)],
    );
  return { type: "paragraph", children };
}

// The nodes whose children are blocks.
const flowParents = new Set(["root", "blockquote", "listItem"]);

// fileTarget gives where a link to one of the message's own files by name
// goes, or undefined where it names none of them.
function fileTarget(url: string, context: Inert): string | undefined {
  let name: string;
  try {
    name = decodeURIComponent(url.replace(attachmentScheme, ""));
  } catch {
    return undefined;
  }
  return context.files.get(fileNameKey(name));
}

// linkTo gives a link's destination as it stays in the export: an https
// link, or one of the message's own files, or undefined for its text alone.
function linkTo(url: string | undefined, context: Inert): string | undefined {
  if (url === undefined || context.inLink) {
    return undefined;
  }
  if (attachmentScheme.test(url)) {
    return fileTarget(url, context);
  }
  return isLinkableUrl(url) ? url : undefined;
}

// hostAfter follows a live link whose text is not its own URL with the host
// it goes to, as the web UI's ExternalLink does, so a link's text cannot pass
// for where it goes; a link to one of the message's files has none.
export function hostAfter(target: string, label: string): PhrasingContent[] {
  const url = liveUrl(target);
  if (url === undefined || label === url.href || liveUrl(label)?.href === url.href) {
    return [];
  }
  return [text(` (${url.host})`)];
}

// inertNodes rewrites the children of a node of a type (parent) as the
// renderer treats them.
function inertNodes(nodes: readonly Nodes[], parent: string, context: Inert): Nodes[] {
  const inner = { ...context, depth: context.depth + 1, flow: flowParents.has(parent) };
  return nodes.flatMap((node) => inertNode(node, inner));
}

function inertNode(node: Nodes, context: Inert): Nodes[] {
  // Deeper than the renderer goes, a node is its text, but for the parts a
  // table or a list must hold, which keep their kind around their text.
  if (context.depth > maxNesting && "children" in node) {
    switch (node.type) {
      case "table":
      case "tableRow":
      case "list":
        break;
      case "tableCell":
        return [
          {
            type: "tableCell",
            children: [asText(fallbackText(node), context)] as PhrasingContent[],
          },
        ];
      case "listItem":
        return [
          {
            ...node,
            children: [asText(fallbackText(node), { ...context, flow: true })] as BlockContent[],
          },
        ];
      default:
        return [asText(fallbackText(node), context)];
    }
  }
  switch (node.type) {
    case "html":
      return [asText(node.value, context)];
    case "definition":
      return [];
    case "heading":
      return [
        {
          ...node,
          depth: Math.min(6, node.depth + headingLevelsBelowExport) as 1 | 2 | 3 | 4 | 5 | 6,
          children: inertNodes(node.children, node.type, context) as PhrasingContent[],
        },
      ];
    case "code":
      return [{ type: "code", lang: null, value: node.value }];
    case "link":
    case "linkReference": {
      const url = node.type === "link" ? node.url : context.definitions.get(node.identifier);
      const target = linkTo(url, context);
      const children = inertNodes(node.children, node.type, {
        ...context,
        inLink: true,
      }) as PhrasingContent[];
      return target === undefined
        ? children
        : [{ type: "link", url: target, children }, ...hostAfter(target, plainText(node))];
    }
    case "image":
    case "imageReference": {
      const url = node.type === "image" ? node.url : context.definitions.get(node.identifier);
      const label =
        node.alt !== undefined && node.alt !== null && node.alt !== "" ? node.alt : (url ?? "");
      const target = linkTo(url, context);
      return target === undefined
        ? [text(label)]
        : [{ type: "link", url: target, children: [text(label)] }, ...hostAfter(target, label)];
    }
    default:
      return "children" in node
        ? [{ ...node, children: inertNodes(node.children, node.type, context) } as Nodes]
        : [node];
  }
}

// inertBlocks gives a message's text or detail as an exported file holds it,
// its links to its own files (files) going where the attachments' archive
// puts them, at their relative URLs (href). Text the renderer shows as its
// text is a code block of it whole. Once signal aborts, it waits for no
// parse.
export async function inertBlocks(
  markdown: string,
  files: readonly { file: AttachmentRead; href: string }[],
  signal?: AbortSignal,
): Promise<RootContent[]> {
  const { tree } = await parseMarkdown(markdown, signal);
  if (tree === undefined) {
    return [{ type: "code", lang: null, value: markdown.replace(/\r\n?/g, "\n") }];
  }
  return inertNodes(tree.children, "root", {
    definitions: collectDefinitions(tree),
    flow: true,
    files: new Map(
      files
        .filter(({ file }) => file.missing !== true)
        .map(({ file, href }) => [fileNameKey(file.name), href]),
    ),
    depth: 0,
    inLink: false,
  }) as RootContent[];
}

// writeMarkdown writes blocks out as the export's Markdown, under the one
// set of rules every part of it is escaped by (writing).
export const writeMarkdown = (blocks: RootContent[]): string =>
  toMarkdown({ type: "root", children: blocks } satisfies Root, writing).trimEnd();
