# Ask types: Locked

- Locked: 2026-12-27
- Shipped in: agention#380, agention#381, and agention#382, released in 0.14.0 with general API
  version 15; every type's icon, and a decision's type shown, in agention#399, for the release after
  it

## What shipped

- **Every ask has a type**: decision, the default, review, merge, or action. It sets and limits none
  of an ask's other properties, and asks from before types are decisions.
- **Each type shows by its icon**: with its word on the ask's card and in the **Type** filter, and
  alone before the question on the thread's row. The filter takes any of the four, joins the other
  filters on open asks, and is kept in the address and in saved views, which can notify.
- **Agents choose the type**, by guidance in the agention skill. The bridge's instructions and the
  skill's description now send agents to Agention for whatever waits on the operator.
- **Older clients never meet a type**, except in a saved view's stored filter (ruling 3).

## Acceptance

The operator accepted the requirements (ruling 2). With 0.14.0 on their server they were asked, on
their phone, to filter to merges, merge agention#398 and answer its ask, and save a view of reviews,
and reported "All worked". They merged agention#398 and answered its ask later that day. Their view
of reviews was probably empty, as no review was open, so the tests alone show that such a view holds
reviews alone. In the same answer they asked why a decision showed no type, which led to ruling 4,
and pictures of the icons led to ruling 5.

In live runs on Claude Code (claude-sonnet-5-5), agents never told of types chose the expected one
for all 12 first asks. With a pull request ready to merge, 3 of 8 agents used Agention at all; with
the wider guidance, 6 of 6 brought it as a merge ask. One of two did not turn a review into a merge
once told the review was done.

Not tested live: Codex, Antigravity, and Grok Build.

## Where it lives now

ADR 0029 records the decision. `docs/architecture.md` carries the storage, the filter, and what
older versions see; `docs/web-ui.md` and `docs/operator-guide.md` what the operator sees;
`docs/operator-api.md` "Ask types" the API; and the agention skill the agents' guidance. Nothing
here is needed to understand or work on the system.

## What follows

Nothing is planned.
