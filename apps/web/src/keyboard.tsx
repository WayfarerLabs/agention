import {
  createContext,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Sheet } from "./components.tsx";
import { anyMenuOpen } from "./OptionsMenu.tsx";
import { useDeviceChoice } from "./device.ts";
import { Link, useLocation } from "./router.tsx";
import { openSavedViews } from "./saved-views.ts";
import { goToTab, sessionsTab, settingsTab, threadsTab } from "./tabs.ts";
import { focusOnStop } from "./views/row-keys.ts";

// Keyboard shortcuts: single keys, in the manner of mail and code-review
// tools, that act only while focus is outside a text field, an open menu and
// a dialog, and never with Ctrl, Alt or Meta held unless the key itself needs
// them. Every shortcut is declared once, in shortcuts below, which the help
// overlay lists whole. While it is mounted, the view of each place gives every
// shortcut of that place its action (useShortcuts), and the field places
// (fieldPlaces) take their own, which act within them, their text fields and
// pick lists included, from a key handler on the place (useFieldShortcuts);
// each must give exactly its place's shortcuts, so none listed goes without
// an action. The operator turns them off in Settings, and this browser keeps
// the choice; staysOn says which stay on regardless.
//
// The handler listens on the document, after the page's own handlers, so a
// control that handles a key itself, such as a menu's Escape, keeps it. A
// screen reader in its browse mode takes single keys for its own navigation
// before the page sees them, so these act only once it passes keys through,
// as in its focus mode or where the operator lets a key through.
//
// Side by side, the thread list and a thread are on the page at once, each
// in its pane, which its view's ShortcutArea names. While focus is in one
// place's area, another place's keys act there only if they reach across
// (reachesAcross): the list's do, acting on the list from the thread beside
// it, as j moves focus into the list; but a thread's do not, so e, a digit, or u
// never acts on the thread while the operator is in the list. A key both
// places bind, as both bind n, I, and U, acts in the place whose area holds
// focus, or, with focus in neither, in the later place in shortcutPlaces:
// the thread. The Sessions tab's rows and the session open beside them are
// two places the same way: the rows' keys reach across, j and k moving
// through the rows from the session's pane, though o acts only on a row
// that holds focus, and the session's keys do not.
//
// A place whose area is hidden acts nowhere: one pane at a time, the list
// stays mounted, hidden behind the thread or the session open from it, and
// none of its keys reach it there.
//
// The lists' keys that fold, h, l, and z then a, act only on the header or
// row holding focus, as o does (views/row-keys.ts), so from the thread or
// the session beside the list they do nothing, and never fold the list from
// under what is being read; z then m and z then r, which fold and unfold the
// whole list, reach across as j and k do. The arrow keys stand in for the
// letters that move and fold, but only while focus is on a header or a row
// of a list (heldToStops): anywhere else, in the pane beside the list, on the
// page, in a field, a select, or on the divider between the panes, they keep
// doing what the browser does with them, scrolling or moving a cursor, a
// choice, or the divider, so they never reach across.

// Where a shortcut acts: anywhere, on the thread list, on a thread's page,
// on the sessions' rows, on a session's page, or within a field place
// (fieldPlaces), the new-thread sheet among them.
const shortcutPlaces = [
  "Anywhere",
  "Thread list",
  "List head",
  "Thread",
  "Session list",
  "Session",
  "Composer",
  "Reply sheet",
  "Ask card",
  "New thread",
  "Registration",
  "Settings",
] as const;
export type ShortcutPlace = (typeof shortcutPlaces)[number];

// The places whose shortcuts act within them, their text fields and pick
// lists included, from a key handler of their own: the thread list's head,
// whose pick lists take the single keys the other places use, and the
// places of text fields.
const fieldPlaces = [
  "List head",
  "Composer",
  "Reply sheet",
  "Ask card",
  "New thread",
  "Registration",
  "Settings",
] as const satisfies readonly ShortcutPlace[];
type FieldPlace = (typeof fieldPlaces)[number];

// What the switch in Settings turns off, and what stays on. The switch is
// there because single keys, and Escape, collide with screen readers, voice
// control, and the like, which take such keys for their own. A chord, a key
// with Ctrl or Meta held, pressed in a text field does not, so one exception
// stays on with the switch off: a shortcut of a field place whose every key
// is a chord, pressed in one of that place's text fields, as Send is from the
// composer's boxes, an ask's field, and the new-thread sheet's fields.
// Everything else follows the switch: single keys, Escape, and a chord
// pressed anywhere but a text field, such as on the composer's buttons.
// Classify any new shortcut by this rule (staysOn).

// Whether a place's keys act while focus is in another place's area.
const reachesAcross: Record<ShortcutPlace, boolean> = {
  Anywhere: true,
  "Thread list": true,
  "List head": false,
  Thread: false,
  "Session list": true,
  Session: false,
  Composer: false,
  "Reply sheet": false,
  "Ask card": false,
  "New thread": false,
  Registration: false,
  Settings: false,
};

// A key is a KeyboardEvent key value, such as "j", "?" or "Escape"; one with
// a modifier it needs, "Control+Enter" or "Meta+Enter"; "1-9", any digit from
// 1 through 9; or two such keys in turn, apart by a space, as "g t".
export interface Shortcut {
  place: ShortcutPlace;
  // The keys that do it, any one of them.
  keys: readonly string[];
  description: string;
  // Whether a key held down acts once, not again as it repeats: those that
  // leave the page, which would otherwise go on past where the operator
  // meant to stop; those that mark threads, which would otherwise mark the
  // selection and then, as it clears, the current row's thread too; and
  // those that send, which would otherwise send again after a send that
  // failed; and those that open, fold, or unfold a header, which would
  // otherwise fold one level after another, or flip a header back and forth.
  once?: true;
}

// The keys that send, from the composer, an ask's card, and the new-thread
// sheet alike.
const sendKeys = ["Control+Enter", "Meta+Enter"] as const;

export const shortcuts = {
  help: { place: "Anywhere", keys: ["?"], description: "Show the keyboard shortcuts" },
  goThreads: { place: "Anywhere", keys: ["g t"], description: "Go to Threads" },
  goSessions: { place: "Anywhere", keys: ["g s"], description: "Go to Sessions" },
  goSettings: { place: "Anywhere", keys: ["g ,"], description: "Go to Settings" },
  goSavedViews: { place: "Anywhere", keys: ["g v"], description: "Go to saved views" },
  nextThread: {
    place: "Thread list",
    keys: ["j", "ArrowDown"],
    description: "Move to the next thread or header",
  },
  previousThread: {
    place: "Thread list",
    keys: ["k", "ArrowUp"],
    description: "Move to the previous thread or header",
  },
  nextNeeding: {
    place: "Thread list",
    keys: ["n"],
    description:
      "Move to the next thread that is unread or blocked on you, snoozed ones too under the Snoozed filter",
  },
  previousNeeding: {
    place: "Thread list",
    keys: ["N"],
    description:
      "Move to the previous thread that is unread or blocked on you, snoozed ones too under the Snoozed filter",
  },
  openThread: {
    place: "Thread list",
    keys: ["o"],
    description: "Open the thread, or fold or unfold the header",
    once: true,
  },
  unfoldHeader: {
    place: "Thread list",
    keys: ["l", "ArrowRight"],
    description: "Unfold the header, or once unfolded, move to the first thing under it",
    once: true,
  },
  foldHeader: {
    place: "Thread list",
    keys: ["h", "ArrowLeft"],
    description: "Fold the header, or once folded, or from a thread, move to the header above",
    once: true,
  },
  toggleHeader: {
    place: "Thread list",
    keys: ["z a"],
    description: "Fold or unfold the header, or the thread's header",
    once: true,
  },
  foldAll: { place: "Thread list", keys: ["z m"], description: "Fold all of the list's headers" },
  unfoldAll: {
    place: "Thread list",
    keys: ["z r"],
    description: "Unfold all of the list's headers",
  },
  toggleSelected: {
    place: "Thread list",
    keys: ["x"],
    description: "Select or unselect the thread, to act on it with others",
  },
  markRead: {
    place: "Thread list",
    keys: ["I"],
    description: "Mark read the threads selected, or with none, the thread",
    once: true,
  },
  markUnread: {
    place: "Thread list",
    keys: ["U"],
    description: "Mark unread the threads selected, or with none, the thread",
    once: true,
  },
  search: { place: "Thread list", keys: ["/"], description: "Search the threads" },
  openFilters: { place: "Thread list", keys: ["f"], description: "Open the filters" },
  chooseSort: { place: "Thread list", keys: ["s"], description: "Choose how the list is sorted" },
  chooseGrouping: {
    place: "Thread list",
    keys: ["b"],
    description: "Choose how the list is grouped",
  },
  leaveListHead: {
    place: "List head",
    keys: ["Escape"],
    description: "Leave the list's head for the list",
  },
  backToList: {
    place: "Thread",
    keys: ["u", "Escape"],
    description: "Back to the thread list",
    once: true,
  },
  reply: { place: "Thread", keys: ["r"], description: "Write in the composer" },
  archive: {
    place: "Thread",
    keys: ["e"],
    description: "Archive all of the thread, then go where finishing a thread goes",
    once: true,
  },
  openAbove: {
    place: "Thread",
    keys: ["["],
    description: "Open the thread above in the list",
    once: true,
  },
  openBelow: {
    place: "Thread",
    keys: ["]"],
    description: "Open the thread below in the list",
    once: true,
  },
  markUnreadFrom: {
    place: "Thread",
    keys: ["U"],
    description:
      "Mark the thread unread from the message that has focus, or else from the first unread or the agent's latest loaded, then go where finishing a thread goes",
    once: true,
  },
  markThreadRead: {
    place: "Thread",
    keys: ["I"],
    description: "Mark the thread read through the newest message shown",
    once: true,
  },
  jump: {
    place: "Thread",
    keys: ["n"],
    description: "Jump to the next unread message or open ask",
  },
  toSendStrip: {
    place: "Thread",
    keys: ["a"],
    description: "Move to the Send strip's Send, while answers wait to be sent",
  },
  choose: {
    place: "Thread",
    keys: ["1-9"],
    description:
      "Choose a suggested answer by its number, on the ask that has focus or else the first open ask",
  },
  nextSession: {
    place: "Session list",
    keys: ["j", "ArrowDown"],
    description: "Move to the next session, registration waiting, or header",
  },
  previousSession: {
    place: "Session list",
    keys: ["k", "ArrowUp"],
    description: "Move to the previous session, registration waiting, or header",
  },
  openSession: {
    place: "Session list",
    keys: ["o"],
    description: "Open the session or registration, or fold or unfold the header",
    once: true,
  },
  unfoldSessionHeader: {
    place: "Session list",
    keys: ["l", "ArrowRight"],
    description: "Unfold the header, or once unfolded, move to the first thing under it",
    once: true,
  },
  foldSessionHeader: {
    place: "Session list",
    keys: ["h", "ArrowLeft"],
    description: "Fold the header, or once folded, or from a row, move to the header above",
    once: true,
  },
  toggleSessionHeader: {
    place: "Session list",
    keys: ["z a"],
    description: "Fold or unfold the header, or the row's header",
    once: true,
  },
  foldAllSessions: {
    place: "Session list",
    keys: ["z m"],
    description: "Fold all of the groups and agents",
  },
  unfoldAllSessions: {
    place: "Session list",
    keys: ["z r"],
    description: "Unfold all of the groups and agents",
  },
  findSession: {
    place: "Session list",
    keys: ["/"],
    description: "Find an agent or session by name",
  },
  backToSessions: {
    place: "Session",
    keys: ["u", "Escape"],
    description: "Back to the sessions",
    once: true,
  },
  send: { place: "Composer", keys: sendKeys, description: "Send", once: true },
  leaveComposer: { place: "Composer", keys: ["Escape"], description: "Leave the composer" },
  sendFromSheet: {
    place: "Reply sheet",
    keys: sendKeys,
    description: "Send, as the Send strip's Send does",
    once: true,
  },
  closeSheet: {
    place: "Reply sheet",
    keys: ["Escape"],
    description: "Close the sheet, keeping what you wrote",
  },
  sendFromAsk: {
    place: "Ask card",
    keys: sendKeys,
    description: "Send, as the Send strip's Send does while it shows, else as the composer's",
    once: true,
  },
  leaveAskWords: {
    place: "Ask card",
    keys: ["Escape"],
    description: "Leave the field for its card",
  },
  sendNewThread: {
    place: "New thread",
    keys: sendKeys,
    description: "Send",
    once: true,
  },
  leaveRegistrationName: {
    place: "Registration",
    keys: ["Escape"],
    description: "Leave the name field for the registration's heading",
  },
  leaveSettingsField: {
    place: "Settings",
    keys: ["Escape"],
    description: "Leave the field for the section's heading",
  },
} as const satisfies Record<string, Shortcut>;

type ShortcutId = keyof typeof shortcuts;

// The shortcuts of a place.
type IdsIn<P extends ShortcutPlace> = {
  [Id in ShortcutId]: (typeof shortcuts)[Id]["place"] extends P ? Id : never;
}[ShortcutId];

// An action given a shortcut, with the key that was pressed. One whose
// control cannot act, as Send cannot while there is nothing to send, does
// nothing, and the key is still taken from the browser: no key bound does
// anything of the browser's own where it acts, except / on the thread list
// and the sessions' rows, which takes Firefox's Quick Find, deliberately.
type ShortcutAction = (key: string) => void;

// The actions a place's view gives: one for each of its shortcuts.
type PlaceActions<P extends ShortcutPlace> = Record<IdsIn<P>, ShortcutAction>;

// How long the second key of two may follow the first.
export const prefixTimeout = 1500;

// Where this browser keeps whether the shortcuts are on.
export const shortcutsChoice = "agention.keyboard-shortcuts";

// Where the shortcuts are turned on and off.
const keyboardSettingsHref = "/settings/keyboard";

const digit = /^[1-9]$/;

// modified says whether Ctrl, Alt or Meta is held for its own sake. AltGr,
// which types a character on many layouts, as ] on a German keyboard, and
// which Chrome on Windows reports as Ctrl and Alt held together, holds none
// for a key it types, punctuation such as [ and ]: the key is the character
// it typed. Chrome on Windows reports AltGr for a real Ctrl and Alt chord
// too, so with a letter or a digit, which no shortcut needs AltGr to type,
// or a named key such as Escape, which types nothing, it counts as Ctrl and
// Alt.
function modified(event: KeyboardEvent | ReactKeyboardEvent): boolean {
  const typedByAltGr = event.getModifierState("AltGraph") && /^[^\p{L}\p{N}]$/u.test(event.key);
  return event.metaKey || (!typedByAltGr && (event.ctrlKey || event.altKey));
}

// chord says whether one key of a shortcut needs a modifier held.
const chord = (step: string) => step.includes("+") && step.length > 1;

// staysOn says whether a shortcut acts, as pressed, with the shortcuts off:
// one of a field place, every key of it a chord, pressed in a text field.
const staysOn = (shortcut: Shortcut, event: ReactKeyboardEvent) =>
  fieldPlaces.some((place) => place === shortcut.place) &&
  shortcut.keys.every(chord) &&
  textField(event.target);

// stepMatches says whether one key of a shortcut is the key pressed.
function stepMatches(step: string, event: KeyboardEvent | ReactKeyboardEvent): boolean {
  const [modifier, key] = chord(step) ? step.split("+") : [];
  if (modifier !== undefined && key !== undefined) {
    const held = modifier === "Control" ? event.ctrlKey : event.metaKey;
    const other = modifier === "Control" ? event.metaKey : event.ctrlKey;
    return held && !other && !event.altKey && !event.shiftKey && event.key === key;
  }
  if (modified(event)) {
    return false;
  }
  return step === "1-9" ? digit.test(event.key) : event.key === step;
}

const stepsOf = (key: string) => key.split(" ");

// The keys that act only while focus is on a header or a row of a list, and
// never with Shift held, since elsewhere, and with Shift, the browser uses
// them.
const heldToStops = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"]);

// alone says whether a key alone, one step, is the key pressed, where it
// acts.
const alone = (steps: string[], event: KeyboardEvent) => {
  const [step] = steps;
  return (
    steps.length === 1 &&
    step !== undefined &&
    stepMatches(step, event) &&
    (!heldToStops.has(step) || (!event.shiftKey && focusOnStop()))
  );
};

// The first keys of the shortcuts of two keys.
const prefixes = new Set(
  Object.values(shortcuts).flatMap((shortcut: Shortcut) =>
    shortcut.keys.flatMap((key) => {
      const steps = stepsOf(key);
      return steps.length > 1 && steps[0] !== undefined ? [steps[0]] : [];
    }),
  ),
);

// typing says whether a key goes to something that takes text: a text
// field, a select, which takes typed letters to choose, or editable content.
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return (
    textField(target) ||
    target instanceof HTMLSelectElement ||
    target.closest('[contenteditable]:not([contenteditable="false"])') !== null
  );
}

// textField says whether a key goes to a text field: a text area, or an input
// that takes text rather than a check, a choice, a file, or a press.
function textField(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) {
    return true;
  }
  return (
    target instanceof HTMLInputElement &&
    !["checkbox", "radio", "button", "submit", "reset", "file", "image", "range"].includes(
      target.type,
    )
  );
}

// composing says whether a key is an input method's, while it composes text:
// the Enter that commits what it composed acts on nothing else. WebKit sends
// that Enter with isComposing false, but with the key code 229, as every
// browser does while composing.
export const composing = (event: ReactKeyboardEvent) =>
  event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;

// plain says whether a key is pressed alone, with no modifier held, and is
// not an input method's while it composes text, whose Enter commits what it
// composed and whose Escape cancels it.
export const plain = (event: ReactKeyboardEvent) =>
  !composing(event) && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;

// cancelOnEscape gives a small form within a page or a sheet, such as one
// naming something in place of the button that opened it, a key handler for
// the whole form: Escape anywhere in it does what its Cancel or Done does,
// closing it alone, not the sheet or the page around it. It is the form's
// own key, as a dialog's Escape is, not a shortcut, so it stays on with the
// shortcuts off.
export function cancelOnEscape(cancel: () => void): (event: ReactKeyboardEvent) => void {
  return (event) => {
    if (!event.defaultPrevented && plain(event) && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };
}

// overlaid says whether a dialog or an options menu is open, which takes the
// keys for itself, the composer's own included. A field place within a
// dialog, as the new-thread sheet's is, names where it is, and its own dialog
// does not count: only another, such as one it opened, or a menu.
const overlaid = (place?: Element) => {
  const own = place?.closest("dialog");
  return (
    Array.from(document.querySelectorAll("dialog[open]")).some((dialog) => dialog !== own) ||
    anyMenuOpen()
  );
};

// heldBack says whether a key is the page's own: already handled, typed into
// a text field, where any composition is, or pressed while a dialog or a menu
// is open.
const heldBack = (event: KeyboardEvent) =>
  event.defaultPrevented || typing(event.target) || overlaid();

interface Keyboard {
  on: boolean;
  setOn: (on: boolean) => void;
  showHelp: () => void;
  // register gives a shortcut its action, through a getter of the latest,
  // in the area of the page its place holds, if it names one, until the
  // returned function takes it away. Only one component gives a shortcut its
  // action at a time.
  register: (id: ShortcutId, action: () => ShortcutAction, area?: Area) => () => void;
}

// The part of the page a place holds, its pane: side by side, where its keys
// act first while focus is within it, and one at a time, hidden while
// something open from the list stands in its place.
type Area = RefObject<HTMLElement | null>;

// ShortcutArea names, for the views within it, the area their place holds.
export const ShortcutArea = createContext<Area | undefined>(undefined);

const KeyboardContext = createContext<Keyboard | undefined>(undefined);

function useKeyboardContext(): Keyboard {
  const keyboard = useContext(KeyboardContext);
  if (keyboard === undefined) {
    throw new Error("The keyboard shortcuts need a KeyboardProvider");
  }
  return keyboard;
}

// useKeyboard gives whether the shortcuts are on, a way to turn them on or
// off, and a way to show their overlay.
export function useKeyboard(): Pick<Keyboard, "on" | "setOn" | "showHelp"> {
  return useKeyboardContext();
}

// useShortcuts gives a place's shortcuts their actions, all of them, while
// the calling component, the place's view, is mounted. The actions may change
// on every render; the latest given acts.
export function useShortcuts<P extends Exclude<ShortcutPlace, "Anywhere" | FieldPlace>>(
  _place: P,
  actions: PlaceActions<P>,
): void {
  useRegistered(useKeyboardContext().register, actions, useContext(ShortcutArea));
}

function useRegistered<P extends ShortcutPlace>(
  register: Keyboard["register"],
  actions: PlaceActions<P>,
  area?: Area,
): void {
  const latest = useRef(actions);
  latest.current = actions;
  const ids = Object.keys(actions).sort().join(" ");
  // In the commit that shows the view, as the handler is, so a key pressed
  // the moment the view shows reaches its action.
  useLayoutEffect(() => {
    const removals = (ids.split(" ") as IdsIn<P>[]).map((id) =>
      register(id, () => latest.current[id], area),
    );
    return () => removals.forEach((remove) => remove());
  }, [register, ids, area]);
}

// useFieldShortcuts gives a field place (fieldPlaces) a key handler for its
// shortcuts, all of them, while no dialog or menu is open, such as Attach's
// within the composer's form, but the dialog that holds the place, if one
// does: each while the shortcuts are on, anywhere in the place, and with them
// off only as staysOn allows.
export function useFieldShortcuts<P extends FieldPlace>(
  _place: P,
  actions: PlaceActions<P>,
): (event: ReactKeyboardEvent) => void {
  const { on } = useKeyboardContext();
  return (event) => {
    if (event.defaultPrevented || composing(event) || overlaid(event.currentTarget)) {
      return;
    }
    for (const [id, action] of Object.entries(actions) as [ShortcutId, ShortcutAction][]) {
      const shortcut: Shortcut = shortcuts[id];
      if (
        (on || staysOn(shortcut, event)) &&
        shortcut.keys.some((key) => stepMatches(key, event))
      ) {
        event.preventDefault();
        if (!(shortcut.once === true && event.repeat)) {
          action(event.key);
        }
        return;
      }
    }
  };
}

// KeyboardProvider holds the shortcuts for the signed-in pages: whether they
// are on, the actions the views give them, the handler on the document, and
// the help overlay, which shows the shortcuts whether or not they are on.
export function KeyboardProvider({ children }: { children: ReactNode }) {
  const [on, setOn] = useDeviceChoice(shortcutsChoice, true);
  // Each shortcut's action, and its place's area, by its id.
  const actions = useRef(new Map<ShortcutId, { action: () => ShortcutAction; area?: Area }>());
  const [helpOpen, setHelpOpen] = useState(false);
  const showHelp = useCallback(() => setHelpOpen(true), []);
  const register = useCallback((id: ShortcutId, action: () => ShortcutAction, area?: Area) => {
    const map = actions.current;
    if (map.has(id)) {
      throw new Error(`The shortcut ${id} already has an action`);
    }
    map.set(id, area === undefined ? { action } : { action, area });
    return () => map.delete(id);
  }, []);
  useRegistered<"Anywhere">(register, {
    help: () => setHelpOpen(true),
    goThreads: () => goToTab(threadsTab),
    goSessions: () => goToTab(sessionsTab),
    goSettings: () => goToTab(settingsTab),
    goSavedViews: openSavedViews,
  });

  // The handler goes on in the commit that shows a signed-in page, not after
  // it, so no key pressed once the page shows is lost.
  useLayoutEffect(() => {
    if (!on) {
      return;
    }
    // The first key of two, while the second may follow.
    let pending: { key: string; timer: ReturnType<typeof setTimeout> } | undefined;
    const clear = () => {
      clearTimeout(pending?.timer);
      pending = undefined;
    };
    // actionFor finds the action of the registered shortcut a key completes,
    // after the first key of two, before, or alone, among those that act
    // where focus is; of two places' that both bind it, the one in the area
    // that holds focus, or else the later place's.
    const actionFor = (event: KeyboardEvent, before: string | undefined) => {
      const completed = [...actions.current].flatMap(([id, registered]) => {
        const shortcut: Shortcut = shortcuts[id];
        const matches = shortcut.keys.some((key) => {
          const steps = stepsOf(key);
          const [first, second] = steps;
          return before === undefined
            ? alone(steps, event)
            : first === before && second !== undefined && stepMatches(second, event);
        });
        return matches
          ? [{ place: shortcut.place, once: shortcut.once === true, ...registered }]
          : [];
      });
      const focus = document.activeElement;
      const holds = (area: Area | undefined) =>
        focus !== null && area?.current?.contains(focus) === true;
      const shown = (area: Area | undefined) =>
        (area?.current?.closest("[hidden]") ?? null) === null;
      const inArea = [...actions.current.values()].some(({ area }) => holds(area));
      const acting = completed.filter(
        ({ place, area }) => shown(area) && (!inArea || holds(area) || reachesAcross[place]),
      );
      const order = ({ place }: { place: ShortcutPlace }) => shortcutPlaces.indexOf(place);
      const focused = acting.find(({ area }) => holds(area));
      const later = acting.sort((one, other) => order(other) - order(one))[0];
      return focused ?? later;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const before = pending?.key;
      clear();
      if (heldBack(event)) {
        return;
      }
      const second = before === undefined ? undefined : actionFor(event, before);
      if (second === undefined && !modified(event) && prefixes.has(event.key)) {
        event.preventDefault();
        pending = { key: event.key, timer: setTimeout(clear, prefixTimeout) };
        return;
      }
      const found = second ?? actionFor(event, undefined);
      if (found !== undefined) {
        event.preventDefault();
        if (!(found.once && event.repeat)) {
          found.action()(event.key);
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clear();
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [on]);

  return (
    <KeyboardContext.Provider value={{ on, setOn, showHelp, register }}>
      {children}
      {helpOpen && <ShortcutsHelp on={on} onClose={() => setHelpOpen(false)} />}
    </KeyboardContext.Provider>
  );
}

// The keys as the overlay names them.
const keyNames: Record<string, string> = {
  Escape: "Esc",
  "Control+Enter": "Ctrl+Enter",
  "Meta+Enter": "Cmd+Enter",
  "1-9": "1 to 9",
  ArrowDown: "Down",
  ArrowUp: "Up",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};

// Keys names a shortcut's keys, any one of which does it, each of two keys
// in turn as "g then t".
function Keys({ keys }: { keys: readonly string[] }) {
  return keys.map((key, index) => (
    <span key={key}>
      {index > 0 && " or "}
      {stepsOf(key).map((step, at) => (
        <span key={at}>
          {at > 0 && " then "}
          <kbd>{keyNames[step] ?? step}</kbd>
        </span>
      ))}
    </span>
  ));
}

// ShortcutsHelp is the overlay listing every shortcut, by where it acts, and
// where to turn them off or on. Closing it returns focus to where it was;
// going to another page, as its link to Settings does, closes it there.
function ShortcutsHelp({ on, onClose }: { on: boolean; onClose: () => void }) {
  const sheet = useRef<HTMLDialogElement>(null);
  const [opener] = useState(() => document.activeElement);
  const { pathname } = useLocation();
  const [openedAt] = useState(pathname);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (pathname !== openedAt) {
      close.current();
    }
  }, [pathname, openedAt]);
  return (
    <Sheet
      sheet={sheet}
      heading="Keyboard shortcuts"
      onClose={() => {
        onClose();
        if (opener instanceof HTMLElement && opener.isConnected) {
          opener.focus();
        }
      }}
      foot={
        <button type="button" onClick={() => sheet.current?.close()}>
          Close
        </button>
      }
    >
      <p>
        {on
          ? "Single keys act while focus is outside a text field. Turn them off in "
          : "Keyboard shortcuts are off in this browser, apart from Ctrl+Enter or Cmd+Enter to send. Turn them on in "}
        <Link to={keyboardSettingsHref}>Settings, under Keyboard</Link>.
      </p>
      {shortcutPlaces.map((place) => (
        <section key={place} className="shortcut-place">
          <h3>{place}</h3>
          <dl className="shortcut-list">
            {Object.values(shortcuts)
              .filter((shortcut: Shortcut) => shortcut.place === place)
              .map((shortcut: Shortcut) => (
                <div key={shortcut.description}>
                  <dt>
                    <Keys keys={shortcut.keys} />
                  </dt>
                  <dd>{shortcut.description}</dd>
                </div>
              ))}
          </dl>
        </section>
      ))}
    </Sheet>
  );
}
