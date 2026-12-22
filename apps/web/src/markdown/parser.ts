import type { Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmStrikethroughFromMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";

// The Markdown parser itself, which runs on the page for short text and in
// the parse worker for long (parse.ts), with what crosses between them. It
// imports nothing of the page's, so the worker's script holds only the parser.

// The renderer shows anything nested deeper than this as its text, and a line
// that opens more blocks than this is not parsed at all.
export const maxNesting = 32;

// parseTree parses text as Agention's Markdown: CommonMark with GitHub's
// tables, task lists and strikethrough, and nothing else.
export function parseTree(text: string): Root {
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
// block quotes and list items in any mix, than maxNesting. Such text is shown
// as text without being parsed, since the parser's cost grows faster than it.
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

// What the parse worker answers: once ready, when it has loaded; then, for
// each text it was sent, the text's tree, or no tree where the parser failed
// or the tree could not be sent, as one nested deeper than structured cloning
// reaches.
export type ParseAnswer = { ready: true } | { tree?: Root };

// answerParse parses a text as the worker does.
export function answerParse(text: string): { tree?: Root } {
  try {
    return { tree: parseTree(text) };
  } catch {
    return {};
  }
}
