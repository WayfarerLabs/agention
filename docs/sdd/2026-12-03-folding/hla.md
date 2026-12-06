# Folding: High-Level Architecture

- Status: Accepted with the [FRD](frd.md), 2026-12-03.
- Date: 2026-12-03
- Builds on: the web UI's shared `Fold` header (`apps/web/src/components.tsx`), the folds a browser
  keeps (`useFolds`, `apps/web/src/device.ts`), the rows' keys (`apps/web/src/views/row-keys.ts`),
  and the keyboard shortcuts (`apps/web/src/keyboard.tsx`, `docs/web-ui.md` "Keyboard shortcuts").

The operator ruled on 2026-12-03 (FRD rulings 1 to 3): the lists, file-tree keys with a `z` prefix,
and the arrows standing in for the letters.

## Decisions at a glance

| Decision                  | Choice                                                                       |
| ------------------------- | ---------------------------------------------------------------------------- |
| What a browser keeps      | Per storage key, a default (folded or not) and the names that differ from it |
| Fold all and unfold all   | Set the default for the tree's keys and clear their exceptions               |
| Keeping old folds         | A kept set is the names folded, the exceptions to an unfolded default        |
| The controls              | At the end of the head's row: both, one that turns, or both on a line below  |
| Moving through a list     | One ordered set of stops read from the page: headers and rows                |
| The current stop          | The header or row holding focus; elsewhere, the open row as today            |
| Folding from the keyboard | The stop's header button, by its `aria-expanded`; the parent by its `Fold`   |
| Focus as a fold hides it  | Moved to the header that folds it, in the fold's toggle                      |
| The arrows                | Act only while focus is on a stop; never reach across                        |
| Assistive technology      | The disclosure headers as they are; no tree roles                            |

## What a browser keeps

Today a storage key holds a set of names, those folded: the thread list's headers under each way of
grouping, and the Sessions tab's groups (with **Waiting for approval**) and agents. A set cannot say
"everything, including what has not loaded yet", which F2 needs.

`useFolds` takes a key and answers `folded(name)` from a default, folded or unfolded, and the names
that differ from it. Every header starts unfolded, so the set a key kept before this effort is read
as the exceptions to an unfolded default: the same meaning it has now (FRD F3). Fold all and unfold
all are plain functions over the same store, not part of the hook, since no list needs to read
anything to call them; they set the default and clear the exceptions, so a header that arrives later
takes the default (F2). Toggling one header adds or removes its name as today.

The record stays the plain array it is today while the default is unfolded, and becomes an object
holding the default and the exceptions only once fold all folds everything. An older release's
reader takes an object for no names, showing everything unfolded, and an older tab's next toggle
writes a plain array back, dropping the default; nothing worse follows.

Fold all and unfold all reach the tree's keys alone: the thread list's key for its grouping, and the
Sessions tab's groups and agents keys, which hold its folds across its groupings, as now. The groups
key also holds **Waiting for approval**, which F1 keeps out of the tree, so the Sessions tab's fold
all and unfold all keep that name's state as it was, writing it as an exception where the default
changes.

## The controls

**Fold all**, with the icon Material calls `unfold_less`, and **Unfold all**, with `unfold_more`,
are icon buttons whose names are their tooltips and accessible names. They show while the list has a
tree: the thread list grouped any way, and the Sessions tab grouped by **Group** or **Agent**. They
take effect at once and are kept with the folds.

They stand at the end of the row of the head's controls, the thread list's and the Sessions tab's
alike, pushed to its right end, in one of three fits (FRD ruling 7):

- **Both**, where the row has room for two buttons beside its other controls.
- **One**, where it has room for one: a single button showing **Fold all** while any header of the
  tree is unfolded and **Unfold all** once every one is folded (ruling 6). **Waiting for approval**
  and folds outside the tree do not count. The same element stays, so focus stays on it as it turns.
- **Below**, otherwise: both, on a line of their own beneath the row.

The fit follows the room actually left, not the screen's width, since the two heads hold different
controls and a label can widen one: the fold controls fill what the row's other controls leave and
query their own width, wrapping to a line of their own when not even one button fits. Beside a
thread, the list's pane keeps its scrollbar's room steady, so a scrollbar coming or going there does
not change the fit. A change of room that moves the fit between the pair and the one button, as on
turning a phone, leaves focus on the page rather than on a fold button. While the search field takes
the thread list's row, they go with the other controls; `z` then `m` and `z` then `r` still fold and
unfold.

## The keyboard

### Stops and the current stop

The lists find their rows from the page today: the thread list's row links (`rowLinks`) and the
Sessions tab's row leads (`rowLeads`), which skip what a folded header does not render. The stops
become the headers' fold buttons and the rows' leads together, in the page's order (FRD K1). A
stop's header is the fold button of the nearest element with `Fold`'s classes that holds it, not of
any `section`.

One rule says which stop is current, for every key: focus anywhere in a header's bar (`.fold-head`,
its links, marks, and options included) is on that header, with no fallback, and anywhere in a row
is on that row. Anywhere else, in the list's head, its blank space, or the thread beside it, the
open row (`aria-current`) stands in as it does today, so `j` from the list's blank space still moves
on from the open thread and `U` still marks it unread. Today `currentRow` (`row-keys.ts`) falls back
to the open row whenever focus is on no row, so a header button reached by Tab makes `x`, `I`, and
`U` act on the open thread; the rule ends that alone (K7).

### Folding and moving

- `j` and Down move to the next stop, `k` and Up to the previous, stopping at either end.
- `l` and Right on a folded header unfold it; on an unfolded one, move to the next stop, its first
  child. On a row they do nothing.
- `h` and Left on an unfolded header fold it; on a folded one, or on a row, move to its header, and
  at the top level do nothing.
- `z` then `a` folds or unfolds the current header, or a row's header, moving focus to it first.
- `h`, `l`, `z` then `a`, and `o` act once per press, so a held key cannot fold several levels; `j`
  and `k` repeat. The arrows act only without Shift, which stays the browser's.
- `z` then `m` folds all, and `z` then `r` unfolds all, as the controls do, the second key within
  the time the `g` prefix allows.
- `o` on a header folds or unfolds it, as `Enter` on its button does; on a row it opens it as today.
- On a header, `x` does nothing, and `I` and `U` mark the selection when there is one and do nothing
  otherwise, never the open thread; `n` and `N` search from the header's place (K7).

Each key acts through the header's own button and its `toggle`, so a fold from the keyboard is kept
as one by click (F3). With the open row folded away, `j` from the thread beside the list starts from
the first stop, as it does today when the open row is not shown, and `[` and `]` go through folded
groups as they do today (E3).

### Reaching across

`j`, `k`, and `z` then `m` or `r` reach across side by side, as the list's keys do today. `h`, `l`,
and `z` then `a` act only on the stop holding focus, as `o` does, so from the thread they never fold
its row's header out from under it (K6). The arrows act only while focus is on a stop (K8), so they
never reach across; in a field, a `select` such as **Sort** and **Group**, or the divider between
the panes, focus is on no stop, and they keep doing what they do there. Menus and dialogs already
hold every shortcut back while open. In `keyboard.tsx`, the arrow keys are bound beside their
letters and `actionFor` lets an arrow act only with focus on a stop; `?` and Settings list them as
`j or Down` and the like. With focus on a stop, Down and Up no longer scroll the list by a line,
since moving focus brings the next stop into view.

### Focus

A fold renders nothing under it, so what holds focus can leave the page as it folds. The move lives
in the fold's own toggle path, so every fold covers it, the keys, the controls, and a click alike (a
browser that does not focus a clicked button would otherwise drop focus from a nested row): before a
header folds, if focus is within its body, focus moves to its button; before fold all, to the
outermost header holding focus, when that header folds, and nowhere when focus is in **Waiting for
approval**, which fold all leaves open (K5).

### The shortcut table

The keys are declared in `keyboard.tsx`'s one table under the thread list's and the sessions'
places, so `?`, Settings, and the off switch cover them (K6). `z` joins `g` as a prefix: the
prefixes are derived from the table, and any other key after one does what it does alone.

## Assistive technology

The headers stay headings holding a disclosure button with `aria-expanded` (E1). On reaching one, a
screen reader says its name, that it is a button, and whether it is expanded, but may not say its
depth, its position among its siblings, or its marks, which follow it in reading order. A tree's
roles would add depth and position, but a tree item is one focus and one action, and these headers
carry several links and controls beside their button (a name that filters, marks, an options menu),
which a tree's keys cannot reach; a treegrid would carry them at the cost of rebuilding both lists'
markup. As with every shortcut today, a screen reader in browse mode keeps letters and arrows for
itself on buttons and links, so the keys act once it passes keys through; NVDA enters focus mode on
its own only on roles such as a tree item, which these are not (prior art, "Collisions").

## Security model additions

None: the change is the web UI's own presentation and keys, and what the browser keeps is folds.

## Testing

- Unit: `useFolds` with its default and exceptions, fold all and unfold all, a name kept through
  them, an old key's set read as before, and the record's two shapes.
- Component, on each list: the stops in order through nested headers; the current stop from a
  header's link and from a row's checkbox; `h`, `l`, Left, and Right on a folded and unfolded header
  and on a row; the `z` keys; `o` on a header; `x`, `I`, `U`, `n`, and `N` on a header; focus moved
  before a fold hides it, by key, control, and click; a header that arrives after fold all arrives
  folded; the arrows held back in a `select`, on the divider, and in the thread pane; `h` from the
  thread pane doing nothing; `j` and `U` from the list's blank space acting as today.
- Browser: the FRD's definition of done on the thread list and the Sessions tab in Chromium.

## Decision record

- **A default and exceptions, not a set of every name.** Fold all over a set would write every name
  loaded, and miss what loads after it (F2).
- **Stops read from the page.** The lists already find their rows by the page's order, which holds
  exactly what is shown; a parallel model of the tree would have to track loading and filtering.
- **One current stop.** Every key reads the same rule, so a header is never taken for the open row.
- **No tree roles.** Above, under "Assistive technology".
- **`z` beside `g`.** One more prefix keeps fold all and unfold all off single keys the operator
  could press by accident on a long list.
- **Arrows on a stop alone.** One positive rule in place of a list of the places arrows already
  serve, and the reason they never reach across: the thread beside the list scrolls by them.
