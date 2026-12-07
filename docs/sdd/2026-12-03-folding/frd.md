# Folding: Functional Requirements

- Status: Accepted by the operator 2026-12-03 (ruling 4).
- Date: 2026-12-03
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: the operator's direction in Agention (thread 436 of `agention-claude/agention-claude`,
  2026-12-03). Research: [prior art](prior-art-research.md).

## The operator's direction (2026-12-03)

> So wherever we have folds, there should be easy, idiomatic ways to fold all and unfold all.
>
> And with keyboard shortcuts, we should have a nice way to control this. For example, I should be
> able to:
>
> 1. Fold all
> 2. Navigate amongst folded top level entities
> 3. Selectively unfold my currently-selected entity
> 4. Navigate amonst its children, possibly unfolding again
> 5. Refold things as needed
> 6. Select a leaf item

<!-- cspell:ignore amonst -->

## Why this exists

The thread list, grouped, and the Sessions tab fold their headers one at a time, by click or by the
header's button. A long list has many headers, two levels of them above the rows on the thread list
grouped by **Group** and on the Sessions tab, so seeing its shape means folding each one by hand,
and the keyboard reaches only the rows: `j` and `k` pass over every header, and nothing folds
without a pointer or tabbing to the header's button.

## Who this is for

- **The operator at a keyboard**, who moves through a list's shape and into the part that needs them
  without a pointer.
- **The operator with a pointer or a phone**, who folds or unfolds a whole list in one tap.

## Functional requirements

### Folding a whole list

- **F1.** The thread list, grouped, and the Sessions tab, grouped by **Group** or **Agent**, each
  offer **Fold all** and **Unfold all** at the end of the row of its head's controls: both, where
  that row has room for both; one button where it has room for one, showing **Fold all** while any
  header of the tree is unfolded and **Unfold all** once every one is folded (ruling 6); and
  otherwise both, on a line of their own beneath it (ruling 7). They fold or unfold every header of
  the list's tree, at every level: the thread list's group, session, topic, and agent headers, and
  the Sessions tab's groups and agents (ruling 1). The Sessions tab's **Waiting for approval**,
  which holds what needs the operator now, and any fold outside the tree keep their own state.
- **F2.** After **Fold all**, a header that arrives later, as the list loads more or a new group,
  agent, or session appears, arrives folded, and after **Unfold all** unfolded, until the operator
  folds or unfolds it on its own. Unfolding one header after **Fold all** shows the headers under it
  folded, so the operator opens the list one level at a time.
- **F3.** The browser keeps what **Fold all** and **Unfold all** did with the folds it keeps today:
  the thread list's for each way of grouping, and the Sessions tab's across its groupings, as now.
  The folds a browser kept before this effort keep their meaning.

### The keyboard

- **K1.** On a list that folds, the keys that move from row to row stop at every header shown as
  well as every row, in the order they appear, so a list folded whole is a list of its top-level
  headers to move through. Focus anywhere on a header, its links and controls included, is on that
  header, and anywhere on a row is on that row.
- **K2.** On a header, `l` unfolds it, or, already unfolded, moves to the first thing under it; `h`
  folds it, or, already folded, moves to the header above it in the tree. On a row, `h` moves to the
  row's header (ruling 2).
- **K3.** `z` then `m` folds all and `z` then `r` unfolds all, as F1's controls do, and `z` then `a`
  folds or unfolds the header with focus, or a row's header (ruling 2).
- **K4.** The key that opens a row opens it as today; on a header, it folds or unfolds it.
- **K5.** Focus is never lost: when a fold hides the header or row that has it, however the fold was
  made, focus moves to the header whose fold hid it, or, for fold all, to the top-level header that
  held it.
- **K6.** The new keys follow every rule the shortcuts follow today: listed by `?` and in Settings,
  acting only outside text fields, menus, and dialogs, and turned off with the others. Side by side,
  `j`, `k`, and fold all and unfold all reach across from the thread into the list, as `j` and `k`
  do today; `h`, `l`, and `z` then `a` act only on the header or row with focus, as `o` does, so
  they never fold the list from under the thread being read.
- **K7.** On a header, the keys that act on a row's thread (selecting it, marking it read or unread)
  do nothing, and the next and previous thread that needs the operator are found from the header's
  place; they never act on the thread open beside the list instead. With threads selected, `I` and
  `U` on a header still mark the selection (ruling 5).
- **K8.** The arrow keys stand in for the letters that move and fold (ruling 3): Down and Up for `j`
  and `k`, Right and Left for `l` and `h`, while focus is on a header or a row of the list.
  Elsewhere they keep doing what they do today: in the thread beside the list and on the page they
  scroll, and in a field, a choice such as **Sort**, or the divider between the panes they move the
  cursor, the choice, or the divider. Unlike `j` and `k`, they never reach across, since that would
  take arrow scrolling from the thread being read.

### Compatibility

- **E1.** Folding by click, tap, and the header's own button works as today, and every list keeps
  its headers' meaning to assistive technology: a heading whose button says whether it is expanded.
- **E2.** Nothing folded loads or renders, as today; **Unfold all** on a long list shows only what
  the list has loaded.
- **E3.** `j` from the thread beside the list, `[` and `]` on a thread, and every other key the
  lists have today keep their meaning, beyond K1's stops and K7's header.

## Out of scope

- Folds that are not a list's headers: the thread page's keep their own controls (ruling 1).
- Selecting a header's threads from the keyboard, and acting on a header's threads as a whole.

## Definition of done

On the thread list grouped by **Group** with folded and unfolded headers, the operator presses fold
all and sees only the top-level headers; moves among them by letter and by arrow; unfolds one and
sees its sessions folded; moves among them, unfolds one, moves to a thread, and opens it; returns,
folds back up to the top, and unfolds all. Fold all with focus on a thread leaves focus on its
top-level header. On a header, `x` and `U` change nothing with nothing selected (ruling 5). The same
holds on the Sessions tab, down to a session's row. A header that loads after fold all arrives
folded. With a pointer, **Fold all** and **Unfold all** do the same. Side by side, the arrows scroll
the thread, and `h` there does nothing.

## Questions ruled

- **Q1. Which folds.** Ruled: the lists (ruling 1).
  - **The lists (recommended).** The thread list's headers and the Sessions tab's groups and agents.
    The thread page's folds, the archived and replaced messages, a message's details, **Files**, and
    **Pull requests and branches**, stay as they are: each is one fold, not a tree, and the thread
    page's keys already reach them.
  - **The lists and the thread page.** The thread page gains **Fold all** and **Unfold all** across
    its folds as well.
- **Q2. Which keys.** Ruled: file-tree keys and a `z` prefix, with the arrows too (rulings 2 and 3).
  `j` and `k` move from row to row today, and `h` and `l` are free.
  - **File-tree keys and a `z` prefix (recommended).** `j` and `k`, and Down and Up, move through
    rows and headers; `h` and Left fold or go to the header above, `l` and Right unfold or go to the
    first thing under; `z` then `m` folds all, `z` then `r` unfolds all, and `z` then `a` folds or
    unfolds the header with focus, after Vim's folds and beside the `g` prefix the web UI has.
  - **File-tree keys, shifted for all.** As above for moving and folding one; `H` folds all and `L`
    unfolds all, single keys with no prefix.
  - **Arrows only.** Left and Right fold and unfold as in a file tree, and fold all and unfold all
    only by their controls.

## Operator rulings, 2026-12-03 onward

Answers in Agention (thread 436 of `agention-claude/agention-claude`, 2026-12-03), transcribed:

1. Q1, which folds: "The lists (recommended)": the thread list's group headers and the Sessions
   tab's groups and agents; the thread page keeps its folds as they are.
2. Q2, which keys: "File-tree keys plus z (recommended)": `j` and `k` (and Down and Up) move through
   rows, headers included; `h` and `l` (and Left and Right) fold or go to the parent, and unfold or
   go to the first child; `z` then `m` folds all, `z` then `r` unfolds all, `z` then `a` toggles the
   one selected.
3. With ruling 2, verbatim: "Arrows should work as stand-ins for the vim bindings in all situations,
   too. Lmk if that's a problem."
4. Acceptance: "Accept" for "Accept the folding design (#264) as it stands, including the three
   decisions above?", the three being that the arrows act only while focus is on a header or row,
   that **Waiting for approval** stays out of fold all, and where the two buttons go.
5. On K7, 2026-12-04: "Mark the selection (Recommended)" for "With threads selected and focus on a
   group header, should I and U mark the selected threads?", the recommendation reading "As the
   build does now; nothing selected means nothing happens on a header."
6. On the staging check, 2026-12-05, in thread 421, verbatim: "My only other complaint is that the
   fold and unfold buttons are quite large on mobile and seem to force another row. Maybe this is a
   toggle? I think fold all is more valuable that unfold all. So maybe if anything is unfolded, the
   button is fold all. Then if everything is folded, it's unfold all? It should visually toggle."
   This replaces the two buttons of ruling 4's placement with one.
7. On the second staging check, 2026-12-06, in thread 421, verbatim: "On desktop, we have room for
   both buttons. I was expecting that they'd stay. On mobile, even though we have room (at least I
   do), it goes on the next line. [...] my thinking was that wed squeeze it into the same row as the
   filter/sort/group, maybe right justified to set it off slightly. [...] My thinking is that it's
   responsive. If we have room for both on the one row, do it. Else if we could have one row with
   only one, do it with the toggle logic that I specified, else show both on the second row." This
   narrows ruling 6's one button to a head with room for one, and moves the thread list's controls
   from the count row, where ruling 4 placed them, to the head's row.
8. Closeout, 2026-12-07, in thread 421: "Accept as is" to "Accept folding as done, with the keyboard
   walk proven in automated Chromium and only the buttons checked on staging?"
