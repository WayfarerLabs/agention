# 24. Parsing long Markdown off the page

Date: 2026-12-21

## Status

Accepted

## Context

The web UI parses agents' Markdown with `mdast-util-from-markdown` and three GFM extensions
([ADR 0001](0001-agention-v1-architecture.md) "Text is Markdown, rendered inert"), for the renderer,
the export and printing ([ADR 0019](0019-exporting-a-thread.md)), and read aloud. The parser is
synchronous, and its resolution of emphasis and strikethrough costs more than linear time. Measured
in Node on a desktop-class machine, 20,000 characters of `*a` repeated take it about a second, and
runs that mix delimiters, such as `*a_` or `* _`, over three; ordinary prose, links, code, and
tables of that length take under 50 milliseconds. A message's text holds at most 1,000 code points,
but its detail, and a Markdown file's preview ([ADR 0023](0023-previewing-a-markdown-file.md)), up
to 20,000, so a session could write a detail that froze the thread's page for seconds each time it
was opened, and for that long per detail when the thread was exported or printed. A frozen page does
not fail, so the renderer's fallback to text never applied (agention#353).

The operator weighed counting the delimiters a text holds and showing a text with too many as plain
text, which turned legitimate long documents plain, and leaving it, and ruled on 2026-12-21 to parse
long text off the page.

## Decision

- **Short text on the page.** Text of up to 1,500 code points (`pageParseLimit`) parses on the page
  as it renders, as before: the slowest text found for its length takes the parser about 20
  milliseconds at that length, measured as above, and 35 at 2,000. A message's text, at most 1,000
  code points, always parses there.
- **Long text in a worker.** Longer text parses in a dedicated Web Worker, one text at a time. The
  page shows the field as its text, marked busy, while it parses, the text appearing only once the
  parse has taken more than 300 milliseconds, so a quick one never shows its markup.
- **A time limit, enforced by stopping the worker.** A parse has 5 seconds (`parseTimeLimit`) from
  when the worker starts it; one that runs over is abandoned by terminating that worker, its text
  shows as text, and a new worker takes the next text. A worker has 60 seconds to load, its script's
  download included, as the diagram frame has. No long text can hold the page, and none can hold a
  parse waiting behind it longer than the limit.
- **Only what is waited for.** A text is parsed in the worker only while something waits for it: a
  field on the page, an export or a print, or a reading aloud. One whose waiters have all gone
  before its parse started is dropped from the queue, so a detail folded again, a preview closed, a
  thread left, an export ended, or a reading stopped holds up no later text; a parse already under
  way runs to its end or its limit, and is kept.
- **One entry point.** The renderer, the export and printing, and read aloud parse through
  `src/markdown/parse.ts`, which applies the guard against text that opens too many blocks, parses
  short text at once, shares one parse among everything waiting for the same text, and keeps the
  results of the last 10 parses in the worker (`keptParses`), over-limit ones included, so opening a
  detail again parses nothing. Each place treats text that is not parsed alike: the renderer shows
  it as text, the export fences it whole, and read aloud says it as written.
- **The tree crosses as it is.** The worker sends the parser's tree by structured cloning, which
  recurses as deep as the tree. A tree nested deeper than that reaches, over a thousand levels,
  which only text written to be slow makes, cannot be sent; the worker answers without it, and the
  text shows as text.
- **One decoder of character references.** The browser build of `decode-named-character-reference`
  uses the DOM, which a worker lacks, so the page and the worker both take its build that carries
  its own table, and decode alike. The parse worker's packages are recorded for the server package's
  license notices as the diagram frame's and the service worker's are.

## Consequences

- No long text an agent writes can freeze the page. Short text still parses on the page: a thread
  page renders up to 50 messages' texts at once, so 50 hostile texts at their bound of 1,000 code
  points still hold it for about 0.5 to 0.8 seconds, measured as above, and several times that on a
  phone, each time the thread opens. The renderer's limits on nesting and its fallback to text still
  apply.
- A long text renders a moment after its field appears; a slow parse shows its text as written until
  it ends.
- On a slow phone, text written to be slow, and in principle a legitimate document of extreme shape,
  shows as plain text once its parse runs past the limit. Ordinary documents at the bound parse in a
  small fraction of it.
- The web UI ships a second script, the worker's, loaded the first time a long text parses and
  allowed by the content security policy's `worker-src 'self'`; the page's own script grows by the
  table of character references.
- Long texts parse one at a time, so a page that opens several slow ones at once, or an export of a
  thread of them, waits up to the limit for each in turn, while the page stays usable. Printing
  waits for long text to parse as it waits for diagrams to be drawn, but no more than its 20 seconds
  in all, so a print of a thread of slow texts, or one made while the worker is still loading (which
  it may take 60 seconds to do, apart from each text's limit), prints what has not parsed by then as
  plain text.
- Nested emphasis over a thousand levels deep, which the renderer would show as words below 32
  levels, shows as plain text when it is long enough to parse in the worker.
- Reading a message aloud waits for the parse of a long text or detail not yet parsed, offering
  **Stop** meanwhile.

## Alternatives considered

- **Counting markers and showing text with too many as plain text.** Cheap and synchronous, but any
  bound low enough to keep the page responsive turned legitimate long documents, such as reports
  with much emphasis, into plain text, and it guards only the constructs counted.
- **Leaving it.** A deliberately hostile detail stalled one thread's page for seconds each time it
  was opened, and an export or a print for that long per detail.
- **Sending the tree as a flat list of its nodes.** It crosses at any depth, so even the deepest
  nesting would render as on the page, but it adds a format of its own on both sides of the worker
  for text that only an attack writes, which shows as plain text robustly as it is.
- **Parsing all text in the worker.** No text would ever hold the page, but every message's text
  would render a moment after the page shows it, and read aloud could no longer speak within the
  tap; the short text left on the page costs a bounded time, under a second on a desktop.
