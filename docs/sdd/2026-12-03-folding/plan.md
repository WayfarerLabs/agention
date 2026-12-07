# Folding: Plan

- Status: Accepted with the [FRD](frd.md), 2026-12-03.
- Date: 2026-12-03
- Delivery: this design as one pull request; the build as one more, once accepted; the staging
  check's fixes, the fold controls fitted to the head's row among them, as a third. The HLA carries
  the design without an LLD.

## P0: Design

- [x] The operator accepts the FRD; rulings recorded verbatim in it.
- [x] On acceptance, the development contract names this effort as active.

## P1: Build

- [x] `useFolds` keeping a default and the names that differ from it, Fold all and Unfold all over
      the same store, the record's two shapes, and every kept set read as it reads today. (#268)
- [x] **Fold all** and **Unfold all** as icon buttons in the thread list's count row and the
      Sessions tab's head, with their two icons, reaching the tree's keys and keeping **Waiting for
      approval** as it was. (#268)
- [x] The stops and the one current stop: the headers' buttons and the rows' leads in the page's
      order, moved through by `j`, `k`, Down, and Up on both lists; `row-keys.ts` falling back to
      the open row only with focus on neither a header nor a row. (#268)
- [x] `h`, `l`, Left, and Right on headers and rows; `o` on a header; `z` with `m`, `r`, and `a`;
      `x`, `I`, `U`, `n`, and `N` on a header; the arrows acting on a stop alone. (#268)
- [x] Focus moved in the fold's toggle path before a fold hides it. (#268)
- [x] The keys in `keyboard.tsx`'s table, so `?`, Settings, and the off switch cover them. (#268)
- [x] Tests at the HLA's "Testing" levels; gates and CI pass. (#268, #282; the definition of done in
      Chromium in `apps/web/e2e/folding.spec.ts`, and the controls on staging on desktop and phone,
      2026-12-05 and 2026-12-06; the keyboard walk in Chromium alone, FRD ruling 8)
- [x] One button for **Fold all** and **Unfold all** on both lists, turning with the tree's folds
      (FRD ruling 6), from the staging check. (#282)
- [x] **Fold all** and **Unfold all** at the end of the head's row, fitted to its room: both, one
      that turns, or both on a line below (FRD ruling 7), from the second staging check. (#282)
- [x] Docs: `docs/web-ui.md` (the grouped list, the Sessions tab, and "Keyboard shortcuts");
      `docs/architecture.md` "What the browser keeps" (folds) and "Keyboard shortcuts" (the current
      stop, reaching across, and the arrows); and the screenshots in `docs/images/` that show a
      list's head, retaken. No screenshot shows a grouped list or the Sessions tab, so none changed.
      (#268)

Done when: the FRD's definition of done holds in Chromium and on the staging server.

## Closeout

- [x] Permanent docs describe folding with no reference to this SDD, the durable rationale (a
      default and exceptions, one current stop, no tree roles, the `z` prefix, and the arrows on a
      stop) in `docs/architecture.md`; `locked.md` written; the development contract no longer lists
      this effort as active. (#291)
