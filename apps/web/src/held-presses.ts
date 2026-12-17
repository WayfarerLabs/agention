// The bars at the foot of the list's pane and of a thread's page rest in
// place instead of floating while a text field in that pane has focus, as a
// phone's keyboard rises for it (styles.css, beside `.action-bar`). A press
// that moved focus off the field would float the bar back in, moving
// whatever stands within the bar's height of the screen's foot, such as the
// composer's Send row or the Send strip, before the press was released, so
// the release would land elsewhere and the click would never happen.
// holdFocusThroughPresses keeps focus in the field through a press on a
// control in the same pane, and once the click lands gives the control the
// focus the press would have, before the control's own handler runs, so
// code that follows focus, such as dictation moving on to Retry, works the
// same. Text outside controls stays selectable, and a pick list, which opens
// only with focus, takes it at the press as before.

// The fields whose focus rests a pane's bar, as the stylesheet names them.
const barRestingField = 'textarea, input:not([type="checkbox"], [type="radio"])';

// The panes whose bar rests, and the controls a press is held for.
// A thread's page is the article that holds its bar, around the articles
// of its messages, whose asks' boxes rest the bar too.
const panes = "article:has(> .action-bar), .list-pane";
const controls = "button, a[href], label, summary, input";

// heldControl is the control a press lands on whose focus would move the
// layout under it: one in the pane of the text field that has focus.
function heldControl(target: EventTarget | null): HTMLElement | undefined {
  const focused = document.activeElement;
  if (!(target instanceof Element) || focused === null || !focused.matches(barRestingField)) {
    return undefined;
  }
  if (target.closest("select, textarea") !== null) {
    return undefined;
  }
  const control = target.closest<HTMLElement>(controls);
  const pane = focused.closest(panes);
  if (control === null || pane === null || !pane.contains(control)) {
    return undefined;
  }
  return control.matches(barRestingField) ? undefined : control;
}

// holdFocusThroughPresses listens for the page's presses until the returned
// function stops it.
export function holdFocusThroughPresses(): () => void {
  // The control the last press was held for, until its click lands; a click
  // no held press began, such as one Enter makes in a form, is left alone.
  let held: HTMLElement | undefined;
  const press = (event: MouseEvent) => {
    held = event.button === 0 ? heldControl(event.target) : undefined;
    if (held !== undefined) {
      event.preventDefault();
    }
  };
  const click = (event: MouseEvent) => {
    const control = held;
    held = undefined;
    if (
      control === undefined ||
      !(event.target instanceof Node) ||
      !control.contains(event.target)
    ) {
      return;
    }
    const focusable = control instanceof HTMLLabelElement ? control.control : control;
    focusable?.focus({ preventScroll: true });
  };
  document.addEventListener("mousedown", press, true);
  document.addEventListener("click", click, true);
  return () => {
    document.removeEventListener("mousedown", press, true);
    document.removeEventListener("click", click, true);
  };
}
