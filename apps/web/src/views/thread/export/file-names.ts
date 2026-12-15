import type { AttachmentRead, Message } from "@wayfarerlabs/agention-api";

// Where a thread's exported files go: the attachments' archive holds a folder
// for each message by its number within the thread, at the archive's root,
// holding the message's files under names safe on Windows, which the archive
// and the Markdown's links both use. Extracted into a folder named after the
// archive, as Windows' Extract All and Android's Files app do by default,
// the files sit at attachments-<n>/<seq>/<name> beside the Markdown.

// What a Windows file name cannot hold: these characters and the control
// characters.
const invalid = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;
// The names Windows reserves for devices, with or without an extension, the
// superscript digits among a port's numbers.
const reserved = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])[ ]*(\.|$)/i;
// The name of a file left with nothing of its own name.
const placeholder = "file";
// The longest name Windows holds, in UTF-16 code units.
export const maxNameLength = 255;

// fitted writes a name from its stem, a numbered suffix and its extension,
// shortening the stem so the whole fits maxNameLength, never cutting a
// character in two.
function fitted(stem: string, suffix: string, extension: string): string {
  const room = maxNameLength - suffix.length - extension.length;
  let kept = stem.length > room ? stem.slice(0, room) : stem;
  if (/[\ud800-\udbff]$/.test(kept)) {
    kept = kept.slice(0, -1);
  }
  return `${kept}${suffix}${extension}`;
}

// parts splits a name into its stem and its extension, the last dot and what
// follows it, unless the dot leads the name or the extension would leave the
// stem too little room.
function parts(name: string): { stem: string; extension: string } {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot < maxNameLength / 2
    ? { stem: name.slice(0, dot), extension: name.slice(dot) }
    : { stem: name, extension: "" };
}

// safeName writes one file's name as Windows can hold it.
function safeName(name: string): string {
  const replaced = name.replace(invalid, "_").replace(/[. ]+$/, "");
  if (replaced === "") {
    return placeholder;
  }
  const { stem, extension } = parts(reserved.test(replaced) ? `_${replaced}` : replaced);
  return fitted(stem, "", extension).replace(/[. ]+$/, "");
}

// safeNamer names one message's files in its folder, one at a time in their
// order: each safe on Windows and at most maxNameLength long, and each
// distinct from those before it regardless of case, numbered before its
// extension, as in "notes (2).txt", where it would meet an earlier one.
function safeNamer(): (name: string) => string {
  const taken = new Set<string>();
  const key = (name: string) => name.normalize("NFC").toLowerCase();
  return (name) => {
    const safe = safeName(name);
    const { stem, extension } = parts(safe);
    let chosen = safe;
    for (let count = 2; taken.has(key(chosen)); count++) {
      chosen = fitted(stem, ` (${count})`, extension);
    }
    taken.add(key(chosen));
    return chosen;
  };
}

// safeFileNames gives the names one message's files take in its folder, in
// order (safeNamer).
export const safeFileNames = (names: readonly string[]): string[] => names.map(safeNamer());

// filesWithPaths gives a message's files in the order it carries them, each
// with where it sits in the attachments' archive: the message's number, then
// the file's safe name.
export function filesWithPaths(
  message: Pick<Message, "seq" | "attachments">,
): { file: AttachmentRead; path: string }[] {
  const name = safeNamer();
  return (message.attachments ?? []).map((file) => ({
    file,
    path: `${message.seq}/${name(file.name)}`,
  }));
}
