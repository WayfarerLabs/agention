# Folding: Locked

- Locked: 2026-12-07
- Shipped in: agention#264 (this design), agention#268 (the build), and agention#282 (the staging
  checks' fixes); not yet in a release when locked

## What shipped

- **Fold all** and **Unfold all** on the thread list, grouped, and on the Sessions tab, folding or
  unfolding every header of the list's tree at every level, with the Sessions tab's **Waiting for
  approval** left as it was. They sit at the end of the head's row, fitted to its room by CSS alone:
  both where it has room for both, one button that turns between them where it has room for one,
  showing **Fold all** while any header is unfolded (ruling 6), and both on a line of their own
  beneath it otherwise (ruling 7).
- A list's folds kept as a default and the names that differ from it, so a header that arrives after
  **Fold all** arrives folded, and the folds a browser kept before the effort read as before.
- The keyboard: `j`, `k`, Down, and Up stop at every header and row in the page's order; `h`, `l`,
  Left, and Right fold, unfold, and move up and down the tree; `z` then `m`, `r`, or `a` folds all,
  unfolds all, or folds or unfolds the one stop; `o` on a header folds or unfolds it. One current
  stop serves every key, so a header is never taken for the open row, and with threads selected `I`
  and `U` on a header mark the selection (ruling 5). The arrows act only while focus is on a header
  or a row (ruling 3). Focus moves before a fold hides it, however the fold was made.
- The staging checks also moved the thread list's count into the header checkbox at the chips' row's
  end, one control on desktop and phone, in agention#282.

## Acceptance

The operator checked **Fold all** and **Unfold all** by pointer on staging on desktop and phone on
2026-12-05 and 2026-12-06, and accepted the fitted controls on 2026-12-06 in Agention thread 421 of
`agention-claude/agention-claude`. The definition of done, walked by key and by pointer on the
thread list grouped by **Group** and on the Sessions tab, runs in Chromium in
`apps/web/e2e/folding.spec.ts`, with the fitted controls checked there at each width. The operator
accepted the effort as done with the keyboard walk proven there alone on 2026-12-07, in the same
thread (FRD ruling 8).

## Where it lives now

The permanent record is in `docs/web-ui.md` (the grouped list, the Sessions tab, and "Keyboard
shortcuts") and `docs/architecture.md` "Folds and focus", "Keyboard shortcuts", and "What the
browser keeps", which carry the durable rationale: a default and exceptions, one current stop read
from the page, no tree roles, the `z` prefix, and the arrows on a stop alone. Nothing here is needed
to understand or work on the system.

## What follows

Nothing is planned. The FRD leaves out the thread page's folds (ruling 1), selecting a header's
threads from the keyboard, and acting on a header's threads as a whole.
