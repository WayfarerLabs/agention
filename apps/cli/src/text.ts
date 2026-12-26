// What the client prints. Text that came from the server cannot drive the
// terminal or hide what it holds: every command's output passes through here
// once, as it is written, but for the bytes of a file `download --output -`
// writes.

// The characters shown as escapes: control characters but line breaks and
// tabs, the line and paragraph separators, and the bidirectional and
// invisible characters that make text read differently from what it holds.
// The joiners stay, because emoji and scripts such as Persian need them.
const unseen =
  /(?![\n\t])[\p{Cc}\p{Zl}\p{Zp}\u00AD\u034F\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/gu;

const escaped = (character: string) => {
  const code = (character.codePointAt(0) as number).toString(16);
  return code.length > 4 ? `\\u{${code}}` : `\\u${code.padStart(4, "0")}`;
};

export function shown(text: string): string {
  return text.replace(unseen, escaped);
}

// block indents text that may span lines, so none of them can pass for a line
// of the client's own.
export function block(value: string, indent: string): string {
  return value
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map((each) => `${indent}${each}`.trimEnd())
    .join("\n");
}

// json writes a value as one line of JSON, with the same characters escaped in
// JSON's own spelling, UTF-16 unit by unit, which leaves the value as it is.
export function json(value: unknown): string {
  const inJson = (character: string) =>
    character
      .split("")
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
      .join("");
  return `${JSON.stringify(value).replace(unseen, inJson)}\n`;
}

// redacted hides anything shaped as an API key, or the start of one, so a key
// set in the wrong variable, or typed on the command line, is not repeated.
export function redacted(text: string): string {
  return text.replace(/agention_[A-Za-z0-9_-]{16,}/gi, "agention_(hidden)");
}
