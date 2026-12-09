// Moving through a list by the keyboard, as the thread list's and the
// sessions' rows do. The keys stop at every header shown and every row, in
// the page's order: a header by its fold's button, a row by its lead, the
// control that opens it. A list folded whole is then a list of its top-level
// headers to move through. Stops are read from the page, which holds exactly
// what is shown: a folded header renders nothing under it, so nothing under
// it is a stop.
//
// The current stop is the one holding focus: focus anywhere in a header's
// bar, its links, marks, and options included, is on that header, and
// anywhere in a row, on that row. Moving from stop to stop moves focus, which
// a screen reader follows, and the focus ring shows it. With focus on no
// stop, side by side, the row of what is open beside the list is current, so
// moving starts from it and opens nothing; with none current, moving goes to
// the first stop. Opening, folding, and unfolding act only on the stop
// holding focus, never on the open row's from what is open beside the list,
// which would only take focus from where the operator is, or fold the list
// from under the thread being read.

// A list's rows: the selector of a row and of the lead within it.
export interface Rows {
  row: string;
  lead: string;
}

export const threadRows: Rows = { row: ".thread-row", lead: "a.thread-link" };
export const sessionRows: Rows = { row: ".session-row", lead: ".session-lead" };

// A header's bar, beside the body it folds, and its fold's button
// (Fold.tsx, Fold).
const head = ".fold-head";
const foldBody = ".fold-body";
const headerButton = ".fold-toggle";

// stopsOf gives a list's stops on the page, in order: only the lists render
// headers and rows.
export const stopsOf = ({ lead }: Rows): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>(`:is(${headerButton}, ${lead})`));

// isHeader says whether a stop is a header's.
const isHeader = (stop: HTMLElement): boolean => stop.matches(headerButton);

// focusOnStop says whether focus is on a stop of either list, which the
// arrow keys need to act.
export function focusOnStop(): boolean {
  const focus = document.activeElement;
  return focus !== null && focus.closest(`${head}, ${threadRows.row}, ${sessionRows.row}`) !== null;
}

// focusedStop gives the place, among a list's stops, of the stop holding
// focus, or -1.
function focusedStop(stops: HTMLElement[], { row }: Rows): number {
  const focus = document.activeElement;
  const holding = focus?.closest(head) ?? focus?.closest(row);
  return holding === null || holding === undefined
    ? -1
    : stops.findIndex((stop) => holding.contains(stop));
}

// currentStop gives the place of the current stop: the stop holding focus,
// or, with focus on no header and no row, the open row's, or -1.
export function currentStop(stops: HTMLElement[], rows: Rows): number {
  const at = focusedStop(stops, rows);
  return at !== -1 ? at : stops.findIndex((stop) => stop.getAttribute("aria-current") === "page");
}

// stopOf gives the stop of the header or the row holding an element, if
// it is in one.
export function stopOf(element: Element, { row, lead }: Rows): HTMLElement | undefined {
  const holding = element.closest(head) ?? element.closest(row);
  return holding?.querySelector<HTMLElement>(`:is(${headerButton}, ${lead})`) ?? undefined;
}

// identityOf gives what a stop stands for across the list's redraws: a
// header by where its fold is kept (Fold's kept), the key of its view's
// folds and its name under that key, since a name is unique under its key
// alone; and a row by the path its lead goes to, whatever query it carries,
// as a session's carries the arrangement of the rows.
function identityOf(stop: HTMLElement): string | undefined {
  const { foldKey, keptAs } = stop.dataset;
  if (foldKey !== undefined && keptAs !== undefined) {
    return JSON.stringify(["header", foldKey, keptAs]);
  }
  return stop instanceof HTMLAnchorElement ? JSON.stringify(["row", stop.pathname]) : undefined;
}

// enterList moves focus into a list from outside it, as from its head:
// onto the stop that last held focus while the list still shows it, the
// same element or, where the list was drawn afresh, the header or row that
// stands for the same thing (identityOf); or else onto the current stop,
// side by side the row of what is open beside the list; or else onto the
// first. It says whether the list had a stop to move to.
export function enterList(rows: Rows, last?: HTMLElement): boolean {
  const stops = stopsOf(rows);
  const identity = last === undefined ? undefined : identityOf(last);
  const to =
    stops.find((stop) => stop === last) ??
    (identity === undefined ? undefined : stops.find((stop) => identityOf(stop) === identity)) ??
    stops[currentStop(stops, rows)] ??
    stops[0];
  to?.focus();
  return to !== undefined;
}

// The stop holding focus, if any.
function focused(rows: Rows): HTMLElement | undefined {
  const stops = stopsOf(rows);
  return stops[focusedStop(stops, rows)];
}

// headerAbove gives the button of the header that folds what holds a stop:
// a row's header, or a header's own parent, if it has one.
const headerAbove = (stop: HTMLElement): HTMLElement | null =>
  stop.closest(foldBody)?.previousElementSibling?.querySelector<HTMLElement>(headerButton) ?? null;

const expanded = (header: HTMLElement) => header.getAttribute("aria-expanded") === "true";

// step moves focus by one stop, stopping at either end.
export function step(rows: Rows, by: 1 | -1): void {
  const stops = stopsOf(rows);
  const at = currentStop(stops, rows);
  (at === -1 ? stops[0] : stops[at + by])?.focus();
}

// open follows the lead of the row holding focus, as a click on it does, or
// folds or unfolds the header holding focus, as its button does; with focus
// on neither, it does nothing.
export function open(rows: Rows): void {
  focused(rows)?.click();
}

// unfold unfolds the header holding focus, or, unfolded already, moves focus
// to the first stop under it, if it holds one yet, as it may not while what
// it holds loads. On a row it does nothing.
export function unfold(rows: Rows): void {
  const stops = stopsOf(rows);
  const at = focusedStop(stops, rows);
  const header = stops[at];
  if (header === undefined || !isHeader(header)) {
    return;
  }
  if (!expanded(header)) {
    header.click();
    return;
  }
  const first = stops[at + 1];
  if (first !== undefined && header.closest(head)?.nextElementSibling?.contains(first) === true) {
    first.focus();
  }
}

// fold folds the header holding focus, or, folded already, or on a row,
// moves focus to the header above it, if there is one.
export function fold(rows: Rows): void {
  const stop = focused(rows);
  if (stop === undefined) {
    return;
  }
  if (isHeader(stop) && expanded(stop)) {
    stop.click();
    return;
  }
  headerAbove(stop)?.focus();
}

// toggle folds or unfolds the header holding focus, or a row's header,
// whose fold moves focus to it from the row it hides.
export function toggle(rows: Rows): void {
  const stop = focused(rows);
  (stop === undefined || isHeader(stop) ? stop : headerAbove(stop))?.click();
}

// What marks the element holding a list's tree of headers, those Fold all
// and Unfold all reach, apart from any header of the list outside it, such
// as the sessions' Waiting for approval.
export const foldTree = { "data-fold-tree": "" } as const;
const treeMark = "[data-fold-tree]";

// beforeFoldingAll moves focus, before Fold all, to the top-level header of
// the tree that folds what holds it, if any, so folding all hides nothing
// that holds focus.
export function beforeFoldingAll(): void {
  let body = document.activeElement?.closest(foldBody);
  let outermost: Element | undefined;
  while (body !== null && body !== undefined && body.closest(treeMark) !== null) {
    outermost = body;
    body = body.parentElement?.closest(foldBody);
  }
  outermost?.previousElementSibling?.querySelector<HTMLElement>(headerButton)?.focus();
}
