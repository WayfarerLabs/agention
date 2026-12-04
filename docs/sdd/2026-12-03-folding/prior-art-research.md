# Folding: Prior Art

<!-- cspell:ignore activedescendant treegrid treeitem treeview Fastmail foldlevel posinset setsize -->

- Date: 2026-12-03; sources read on 2026-12-02 and 2026-12-03.
- Question: how do trees, editors, and keyboard-driven mail and issue apps fold a whole list, fold
  and unfold one item, and move through what folds, from the keyboard; what happens to focus when a
  fold hides it; and which keys collide with browsers and screen readers?

Grades: A, primary source code or a normative spec read directly; B, official documentation; C, bug
tracker or forum; D, secondary or inferred.

## Summary

- Moving and folding one item has one convention everywhere it exists: Right unfolds a folded item
  or moves to its first child, Left folds an unfolded item or moves to its parent, Down and Up move
  through what shows (WAI-ARIA, VS Code's explorer, Thunderbird, Primer). The design's `l` and `h`,
  with Right and Left, follow it exactly (HLA "Folding and moving").
- Folding or unfolding everything has no shared key. Vim has `zM` and `zR`, VS Code `Ctrl+K Ctrl+0`
  and `Ctrl+K Ctrl+J`, Thunderbird `*` and `\`, Fastmail `<` and `>`; WAI-ARIA and Primer have none.
  The design's `z` prefix follows Vim's, beside the web UI's `g` prefix (ruling 2).
- When a fold hides the item with focus, editors and mail move it to the fold that hid it (VS Code's
  editor, Vim, Thunderbird for one thread), so it never vanishes (FRD K5, HLA "Focus").
- The tree roles do not fit rows holding links and buttons; a treegrid does, at the cost of
  rebuilding the lists (HLA "Assistive technology").
- None of the keyboard-driven mail and tracker apps checked folds grouped lists from the keyboard.

## Findings

### WAI-ARIA tree and treegrid patterns (A)

The tree pattern: Down and Up move to the next and previous node shown; Right on a closed node opens
it, on an open one moves to its first child, and on an end node does nothing; Left on an open node
closes it, and on an end or closed node moves to its parent; Home and End go to the first and last
node; Enter performs the node's default action; `*` optionally expands every sibling of the focused
node. There is no collapse-all key. Only parent nodes carry `aria-expanded`. The pattern's items
hold no interactive content of their own.

The treegrid pattern carries rows with links and controls: Right on a collapsed row expands it, and
on an expanded or childless row moves into its first cell; Left collapses an expanded row; Tab moves
through the row's controls, then leaves. Arrow keys belong to the grid, so fields inside need an
edit mode.

### VS Code (A, B)

The editor: Fold All `Ctrl+K Ctrl+0`, Unfold All `Ctrl+K Ctrl+J`, fold and unfold one region, and
recursive and per-level variants. When a fold hides the cursor's line, the cursor moves to the
fold's header line (`hiddenRangeModel.ts`). The explorer: Left collapses or moves to the parent,
Right expands or moves to the first child, `Ctrl+Left` collapses all, Space toggles; its Collapse
Folders button has no key.

### Vim (A)

`zo`, `zc`, and `za` open, close, and toggle the fold under the cursor; `zO`, `zC`, and `zA` act
recursively; `zM` closes every fold and `zR` opens every fold; `zj` and `zk` move to the next and
previous fold. A closed fold shows as one line with the cursor on it, so closing all never hides the
cursor.

### Mozilla Thunderbird's thread pane (A)

`*` expands all threads and `\` collapses them. Left and Right act on a thread as the WAI-ARIA tree
pattern does. Collapsing one thread moves the selection to its first message; collapsing all appears
from the source to drop the selection rather than move it (D, untested).

### Emacs Org mode (B)

TAB cycles one heading through folded, its children, and its whole subtree; Shift+TAB cycles the
whole file through an overview, its contents, and everything. Point leaves hidden text after each
command, landing on the folded heading.

### GitHub and Primer (A, B)

Primer's TreeView follows the WAI-ARIA tree pattern, adds Backspace for the parent and type-ahead,
and has no collapse-all key. GitHub's single-key shortcuts fold nothing; collapsing every file of a
pull request's diff is Alt with a click on one file's toggle.

### Mail and tracker web apps (B, D)

Gmail: `;` and `:` expand and collapse a conversation's messages; nothing folds the inbox's
sections. Fastmail: `>` and `<` expand and collapse every folder, and `e` with Shift and Alt
variants for messages. Linear: `T` toggles a board's swimlane; nothing folds a list's groups.
Superhuman (D): Shift+O expands every message. Each pairs its "all" commands as shifted or
punctuation keys.

### Collisions (A, B, D)

- NVDA's browse mode takes `h` (heading) and `l` (list) among its single-letter keys, and by default
  swallows every other letter too, so no single-key shortcut of any web app acts there; its focus
  mode passes keys through, and it enters focus mode on its own on a tree item, a list item, or a
  table row, but not on a button or a link (A). The web UI's shortcuts already document this, and
  keeping the headers' buttons keeps it as it is.
- JAWS's virtual cursor takes `h` and `l` the same way (D).
- Browsers scroll on unhandled arrows, Space, Page Up and Down, Home, and End; Firefox opens Quick
  Find on `/` and `'` unless the page handles the key (A). Unmodified `h`, `l`, `z`, `*`, and `\`
  have no browser binding.

## Refuted or do not rely on

- WAI-ARIA's `*` folds or unfolds a whole tree: no, it expands the focused node's siblings alone,
  and the pattern has no collapse-all.
- Primer or GitHub has a key to collapse all: no.
- Gmail or Linear folds a list's groups from the keyboard: no.
- VS Code's explorer keeps focus on a node a fold hid, and Thunderbird's collapse-all drops the
  selection: read from source only, untested; the design does not rely on either.

## Open, for the build

- Whether the operator's screen reader, if any, is in focus mode on a header's button; the web UI's
  shortcuts already depend on it.

## Sources

| Source                                                                                               | Grade | Angle                         |
| ---------------------------------------------------------------------------------------------------- | ----- | ----------------------------- |
| [WAI-ARIA APG Tree View](https://www.w3.org/WAI/ARIA/apg/patterns/treeview/)                         | A     | Keys and roles of a tree      |
| [WAI-ARIA APG Treegrid](https://www.w3.org/WAI/ARIA/apg/patterns/treegrid/)                          | A     | Rows with links and controls  |
| [VS Code basic editing](https://code.visualstudio.com/docs/editing/codebasics)                       | B     | Fold all and unfold all       |
| VS Code `folding.ts`, `hiddenRangeModel.ts`, `listCommands.ts`                                       | A     | Keys and focus when hidden    |
| [Vim `fold.txt`](https://vimhelp.org/fold.txt.html)                                                  | A     | `z` commands                  |
| Thunderbird `messenger.dtd`, `about3Pane.js`, `tree-view.mjs`                                        | A     | `*` and `\`, Left and Right   |
| [Org mode, global and local cycling](https://orgmode.org/manual/Global-and-local-cycling.html)       | B     | Cycling visibility            |
| [Primer TreeView accessibility](https://primer.style/product/components/tree-view/accessibility/)    | B     | A web tree's keys             |
| [GitHub keyboard shortcuts](https://docs.github.com/en/get-started/accessibility/keyboard-shortcuts) | B     | Single keys that fold nothing |
| [Gmail keyboard shortcuts](https://support.google.com/mail/answer/6594)                              | B     | Mail's single keys            |
| [Fastmail keyboard shortcuts](https://www.fastmail.help/hc/en-us/articles/360058753534)              | B     | `<` and `>` for all           |
| [Linear board layout](https://linear.app/docs/board-layout)                                          | B     | Swimlanes                     |
| [NVDA user guide](https://download.nvaccess.org/documentation/userGuide.html), `browseMode.py`       | A     | Browse and focus modes        |
| Firefox `FindBarChild.sys.mjs`                                                                       | A     | Quick Find on `/`             |
