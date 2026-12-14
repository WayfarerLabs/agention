import { createContext, type RefObject } from "react";

// Whether the list's bar owes the rows focus: from a mark key pressed on a
// row until its action is done, when the bar returns focus to that row, or
// the row in its place should the action take it out of the list, unless the
// operator has moved focus meanwhile. A row that goes while it holds focus
// leaves focus to the bar while it does, rather than passing it on itself,
// since the list may load afresh, and the row go, before the action is done.
export const RowFocusOwed = createContext<RefObject<boolean> | undefined>(undefined);

// Where a row that goes while it holds focus, and no bar owes the rows focus,
// tells the list its place among the rows, so the list gives focus to the
// row now in that place once it has changed, as the bar does after its
// action (ListBody).
export const RowFocusLeft = createContext<((at: number) => void) | undefined>(undefined);
