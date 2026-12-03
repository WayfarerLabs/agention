# Folding: Plan

- Status: Draft, with the [FRD](frd.md); the operator ruled on Q1 and Q2 on 2026-12-03, and nothing
  is built until the operator accepts the FRD.
- Date: 2026-12-03
- Delivery: this design as one pull request; the build as one more, once accepted. The HLA carries
  the design without an LLD.

## P0: Design

- [ ] The operator accepts the FRD; rulings recorded verbatim in it.
- [ ] On acceptance, the development contract names this effort as active.

## P1: Build

- [ ] `useFolds` with a starting default from its caller, the names that differ from it, `foldAll`
      and `unfoldAll`, the record's two shapes, and every kept set read as it reads today, the
      inverted key's caller passing folded.
- [ ] **Fold all** and **Unfold all** as icon buttons in the thread list's count row and the
      Sessions tab's head, with their two icons, reaching the tree's keys and keeping **Waiting for
      approval** as it was.
- [ ] The stops and the one current stop: the headers' buttons and the rows' leads in the page's
      order, moved through by `j`, `k`, Down, and Up on both lists; `row-keys.ts` falling back to
      the open row only with focus on neither a header nor a row.
- [ ] `h`, `l`, Left, and Right on headers and rows; `o` on a header; `z` with `m`, `r`, and `a`;
      `x`, `I`, `U`, `n`, and `N` on a header; the arrows acting on a stop alone.
- [ ] Focus moved in the fold's toggle path before a fold hides it.
- [ ] The keys in `keyboard.tsx`'s table, so `?`, Settings, and the off switch cover them.
- [ ] Tests at the HLA's "Testing" levels; gates and CI pass.
- [ ] Docs: `docs/web-ui.md` (the grouped list, the Sessions tab, and "Keyboard shortcuts");
      `docs/architecture.md` "What the browser keeps" (folds) and "Keyboard shortcuts" (the current
      stop, reaching across, and the arrows); and the screenshots in `docs/images/` that show a
      list's head, retaken.

Done when: the FRD's definition of done holds in Chromium and on the staging server.

## Closeout

- [ ] Permanent docs describe folding with no reference to this SDD, the durable rationale (a
      default and exceptions, one current stop, no tree roles, the `z` prefix, and the arrows on a
      stop) in `docs/architecture.md`; `locked.md` written; the development contract no longer lists
      this effort as active.
