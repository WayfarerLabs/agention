# 19. Exporting a thread

Date: 2026-12-14

## Status

Accepted. Supersedes in part, in [ADR 0004](0004-attachments.md) "Files show in the page, never as
documents of its origin", that no file becomes a `blob:` URL: a thread's exports download the
Markdown and the ZIP archive of its files the page makes as `blob:` URLs, through a link with the
`download` attribute alone. The rest of that decision stands: no file is shown through one.

## Context

The operator asked to keep a thread outside Agention, as PDF or Markdown, and ruled on 2026-12-14:
both formats; live messages only, a replaced message being its replacement, with no earlier
versions; and the attachments as a separate ZIP archive, `attachments-<n>.zip`, which extracts in
place beside the Markdown, whose links reach the files at paths relative to it.

A thread already reads whole through the web API, and its files through their own URLs, so the
browser holds everything an export needs. An exported file, though, leaves the web UI's renderer
behind: whatever opens it, a Markdown viewer, an editor's preview, a notes app, renders the
messages' Markdown its own way, and some of them run raw HTML, load remote images, follow
`javascript:` links, read `$` as math, or run code blocks of some languages. ADR 0001 keeps message
content inert, since agents write it, and an export must not undo that by moving the content where
the web UI's rules no longer hold.

## Decision

- **Built in the browser.** The thread page builds each export from the messages it reads afresh and
  the files it fetches with the operator's session, with no change to the server or the API. Three
  actions, in the options of the thread's heading: **Export as Markdown**, **Download attachments**
  while the thread's live messages carry files, and **Print or save as PDF**, which prints a copy of
  the thread through the print stylesheet, for the browser's dialog to save.
- **Live messages only**, as the operator ruled, each in full, its details open.
- **The attachments as a separate archive.** The ZIP archive holds a folder for each message by its
  number at its root, so extracting it into a folder named after it, as Windows' Extract All and
  Android's Files app do by default, puts each file at `attachments-<n>/<seq>/<name>` beside the
  Markdown, where its links point. Names are made safe on Windows, in the archive and the link
  alike. Files are stored uncompressed, without ZIP64, so an archive holds less than 4 GiB and at
  most 65,534 files.
- **The Markdown as inert as the renderer.** A message's text and detail are parsed with the web
  UI's own parser and written out again with the renderer's rules applied to the tree: raw HTML is
  text, an image is a link or text and never loads, only `https` links stay links, references
  resolve against the message's own definitions, which are dropped, headings sit below the export's
  own, code blocks keep no language, so no viewer runs one or draws a diagram outside the web UI's
  sandbox, a link whose text is not its URL is followed by its host, and `$`, `%%` and what viewers
  read as a bare URL or address are escaped. Writing out a tree closes every block it opens, so no
  message runs on into the next. This adds `mdast-util-to-markdown` as a direct dependency of the
  web UI, with the GFM packages' own writers: 2.2.6, the newest release past the seven-day wait on
  2026-12-14, with a verified registry signature and no provenance attestation, which the GFM
  packages share.
- **Downloads through `blob:` URLs.** The Markdown, typed `text/markdown`, and the archive, typed
  `application/zip`, download as `blob:` URLs of what the page made, through a link with the
  `download` attribute, so nothing navigates to them; only the page's script holds the URL, and it
  is revoked a minute later. No file is shown through one.

## Consequences

- An exported thread reads alike in every viewer and runs, loads and reshapes nothing there, at the
  cost of what such viewers would add: no raw HTML, no images inline, no math, no diagrams drawn.
- The export reads the whole thread and its files at once, so a long thread or many large files take
  a while; the page works in slices and says how far it is, and hands each file to a `Blob` about a
  megabyte at a time, whose bytes the browser keeps where it chooses: Chromium, the operator's
  browsers' engine, outside the page's memory.
- An archive over 4 GiB or 65,534 files cannot be made, and the page says so before reading any
  file. A second download the browser renames extracts beside the first, where the Markdown does not
  look.
- Diagrams print in Mermaid's light theme, since paper is light, whatever the device's scheme.

## Alternatives considered

- **An export route on the server.** It would make the files on the server, and serve a CLI or a
  program too, but adds an operation, and its bounds and audit, for what the browser already holds.
  The Markdown's builder is pure, so it can move to where a second client needs it.
- **Messages' Markdown as written.** Faithful, but it hands agents' raw HTML, remote images and
  links to whatever viewer opens the file.
- **The messages' Markdown fenced as code.** Inert, but it gives up the formatting the operator
  reads the thread in.
- **A ZIP library.** A stored archive is a few headers and a CRC-32; a library would add a
  dependency for compression that photos, video and logs of this size gain little from.
- **A top-level folder inside the archive.** It extracts correctly with "extract here", but Windows'
  Extract All, the operator's default, nests it in a second folder of the same name.
