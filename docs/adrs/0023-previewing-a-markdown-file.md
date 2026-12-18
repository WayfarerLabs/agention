# 23. Previewing a Markdown file

Date: 2026-12-17

## Status

Accepted. Supersedes in part, in [ADR 0004](0004-attachments.md) "Files show in the page, never as
documents of its origin", that text shows only as text the page fetched into it: a Markdown file can
also show rendered, with the renderer message text uses. The rest of that decision stands.

## Context

Agents often hand the operator a report as a Markdown file. The web UI showed it only as written,
behind **Show text**, so headings, tables, and links read as their markup, while the same text sent
as a message's detail renders. The operator asked on 2026-12-17 to see an attached Markdown file
rendered as message text is.

The web UI's renderer already keeps agents' Markdown inert
([ADR 0001](0001-agention-v1-architecture.md)): raw HTML is text, an image is a link and never
loads, and an `attachment:` link reaches only its own message's files. Its parser runs in the page,
though, and its cost grows faster than the text. A message's detail holds at most 20,000 code
points, while a file may be far longer.

## Decision

- **A preview beside the text.** A text file that is Markdown, declared `text/markdown` or named
  `.md` or `.markdown` (a type inferred from a name is `text/plain`), has **Preview** beside **Show
  text**, which reads the same bounded start of the file.
- **Rendered as message text.** The preview renders with the web UI's own Markdown renderer, under
  the same rules as message text, and its `attachment:` links reach only the files of the message
  that carries it.
- **Bounded as a detail is.** The preview renders at most the file's first 20,000 code points, as
  much as a message's detail holds, and says when there is more, pointing to **Show text** and
  **Download**.
- **Nothing changes on the server.** A Markdown file is served as before, as `text/plain` with the
  same headers, and opened on its own it shows as plain text. Rendering happens only in the page.

## Consequences

- An attached report reads in place as its author wrote it, and is as inert there as message text.
- A long file previews only its start, and a Markdown file with neither the type nor the name has
  only **Show text**.
- The preview inherits the renderer's limits; on pathological input it costs no more than a
  message's detail.
