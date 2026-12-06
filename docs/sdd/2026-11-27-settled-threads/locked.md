# Settled threads: Locked

- Locked: 2026-12-02
- Shipped in: agention#208, released in 0.8.0; and agention#237 (Settled made visible), released in
  0.9.0

## What shipped

- A message may settle its thread, saying why in its text, which is required. A thread is Settled
  while its latest message settles it; nothing on the thread stores it, and any later message from
  either party ends it.
- Either party may settle, but never in a thread's first message and never while an ask would stay
  open after it, so a Settled thread has nothing waiting on anyone. Settling reads and archives
  nothing for anyone.
- `settles` on a message and `settled_by` on a thread's summary, in agent API version 8; the agent
  tools settle with a message. Older bridges work unchanged.
- In the web UI: the composer's settle toggle, the row mark and the thread's head naming who settled
  it, and a Settled filter, also in saved views, for reading and archiving Settled threads together.
- Settled made visible (rulings 6 and 7): the row's and the head's Settled flag in a color of its
  own, and counts of Settled threads on each session, agent, and group, opening the list filtered to
  them, from `threads.settled` on a session's summary in general API version 10.
- ADR 0009, which defines "settle" and narrows ADR 0001's "no lifecycle" limit.

On the staging server, a test agent driving the packed bridge withdrew its asks and settled its
threads.

## Where it lives now

The permanent record is in `docs/adrs/0009-settled-threads.md`, `docs/architecture.md`,
`docs/web-ui.md`, `docs/operator-guide.md`, `SECURITY.md`, `docs/review-checklist.md`,
`docs/live-testing.md`, `CONTRIBUTING.md`, the API reference, `docs/api/openapi.json`, and the agent
usage skill. Nothing here is needed to understand or work on the system.

## What follows

Nothing is planned. The FRD leaves out automatic settling on outside events, settling many threads
at once, a setting limiting who may settle, and deleting threads.
