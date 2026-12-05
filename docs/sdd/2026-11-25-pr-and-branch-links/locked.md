# Pull request and branch links: Locked

- Locked: 2026-12-05
- Shipped in: agention#148 (links on messages and the thread's roll-up), which settled agention#146,
  and agention#153 (the operator's filters and the rows), released in 0.7.0; and agention#228 (the
  operator writes them), released in 0.9.0

## What shipped

- Two lists on any message, `pull_requests` and `branches`, at most 20 of each, each entry once: a
  GitHub repository as `owner/name` with a pull request's number or a branch's name under git's
  rules, and an optional URL under the link rule. An entry's key is its short form, `owner/name#135`
  or `owner/name:branch`, with the owner and name folded to lower case and the number and branch
  compared exactly. A message keeps its lists as written, a replaced one included, in the
  append-only `message_links`.
- A thread's roll-up over its live messages, computed and never stored: each entry once, as its
  latest live mention wrote it with the latest URL given, the most recently named first, at most 500
  of each with `truncated`. A thread's summary carries `links`, the counts and the one entry while
  there is exactly one.
- Filters: a session's list by one pull request and one branch, which agents use to find their
  threads when a pull request moves, and the operator's list and counts by up to 50 of each, in the
  web UI's filter sheet, chips, and address and in the general API.
- In the web UI: a message's one entry or its fold, the thread head's fold, and a row's one entry or
  its mark counting several. Every entry leads to the thread list filtered by it, and on a thread
  page a small link beside it opens its URL.
- The operator writes them: the git control beside Attach in the composer and the New Thread sheet
  reads a GitHub pull request's or branch's URL, or a short form, and refuses any other host. The
  lists are kept in the draft and loaded by an edit or a change of answers, and the operator's start
  of a thread needs any part, so links or files alone start one.
- The bridge's answer fitting leaves the roll-up out first, and the agent usage skill tells agents
  to name pull requests and branches with their URLs and to bring their threads up to date when a
  pull request moves.
- Agention never calls a forge: ADR 0001's "Not doing", and the inert-content invariant in
  `SECURITY.md` and review check A9.

The operator's ruling that a thread's files roll up from its live messages alone, as these lists do,
shipped as its own change, agention#144, which settled agention#141, released in 0.7.0. The tests
cover the plan's done-when flows, and the released-bridge suite each agent field; no live run is on
record.

## Where it lives now

The permanent record is in `docs/architecture.md`, `docs/web-ui.md`, `docs/operator-guide.md`,
`docs/operator-api.md`, `SECURITY.md`, `docs/review-checklist.md`, `docs/live-testing.md`,
`docs/adrs/0001-agention-v1-architecture.md`, the API reference, `docs/api/openapi.json`, and the
agent usage skill. Nothing here is needed to understand or work on the system.

## What follows

Nothing is planned. The FRD leaves out a pull request's state, forges other than GitHub, fetching
anything from a forge or receiving its webhooks, and commits, tags, issues, and CI runs as kinds of
their own, which references still cover; the HLA leaves out a pull request's head branch.
