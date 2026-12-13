import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
} from "react";
import { useTapOutside } from "./components.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { followNavigation } from "./router.tsx";

// An options menu's way to close as an item is chosen.
const MenuChoice = createContext<() => void>(() => {});

// OptionsMenu is a button of three dots, or of icon, and the short menu of
// items it discloses over what is around it, below the button unless the
// stylesheet places it elsewhere, as it does Attach's. Escape, choosing an
// item, a tap elsewhere, focus moving on to another control, or the page
// following a navigation closes it, so none stays open over a page that
// moved on, as over a list hidden behind a thread gone forward to.
// Focus returns to the button, without scrolling to it, unless it went to
// that control or the tap landed on one. Choosing an item returns focus
// before the item acts, so an item that opens something, such as a sheet or a
// question, takes focus on to it. notes follow the items, such as why one
// waits. button, when given, is the caller's hold on the button, for focus to
// come back to later. buttonClass lets the button look as the control the
// menu stands in for, such as Attach.
export function OptionsMenu({
  label,
  open,
  setOpen,
  button,
  icon = "options",
  buttonClass = "options-button",
  disabled,
  notes,
  children,
}: {
  label: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  button?: RefObject<HTMLButtonElement | null>;
  icon?: IconName;
  buttonClass?: string;
  disabled?: boolean;
  notes?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const own = useRef<HTMLButtonElement>(null);
  const opener = button ?? own;
  const setOpenRef = useRef(setOpen);
  setOpenRef.current = setOpen;
  const shut = useCallback(() => setOpenRef.current(false), []);
  useTapOutside(open, root, opener, shut);
  useEffect(() => (open ? followNavigation(shut) : undefined), [open, shut]);
  const close = useCallback(() => {
    shut();
    opener.current?.focus({ preventScroll: true });
  }, [shut, opener]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  // Focus moving on to a control outside, as Tab past the last item does,
  // closes the menu so it never lies over that control. Focus a tap leaves on
  // a region that takes it only from script, such as the page's main region,
  // is the click's to settle.
  const onBlur = (event: FocusEvent) => {
    const next = event.relatedTarget;
    if (
      open &&
      next instanceof HTMLElement &&
      next.tabIndex >= 0 &&
      root.current?.contains(next) !== true
    ) {
      shut();
    }
  };
  return (
    <div
      className={open ? "options open" : "options"}
      ref={root}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      <button
        ref={opener}
        type="button"
        className={buttonClass}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <Icon name={icon} />
      </button>
      {open && (
        <div id={id} className="options-menu">
          <MenuChoice.Provider value={close}>
            <ul>{children}</ul>
          </MenuChoice.Provider>
          {notes}
        </div>
      )}
    </div>
  );
}

// anyMenuOpen says whether an options menu is open where it shows on the
// page, which keeps the page's keyboard shortcuts from acting over it; one in
// a hidden part of the page, until it closes, keeps nothing from acting.
export const anyMenuOpen = () =>
  Array.from(document.querySelectorAll(".options.open")).some(
    (menu) => menu.closest("[hidden]") === null,
  );

// MenuItem is an item of an options menu: choosing it closes the menu, focus
// returning to its button, and then does what the item does.
export function MenuItem({
  onChoose,
  disabled,
  describedBy,
  className,
  name,
  icon,
  children,
}: {
  onChoose: () => void;
  disabled?: boolean | undefined;
  describedBy?: string | undefined;
  className?: string | undefined;
  // Its full name, where that says more than what it shows, which its tooltip
  // says too, and an icon after its words.
  name?: string | undefined;
  icon?: IconName | undefined;
  children: ReactNode;
}) {
  const close = useContext(MenuChoice);
  return (
    <li>
      <button
        type="button"
        className={className}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-label={name}
        title={name}
        onClick={() => {
          close();
          onChoose();
        }}
      >
        {children}
        {icon !== undefined && (
          <span className="menu-then">
            <Icon name={icon} />
          </span>
        )}
      </button>
    </li>
  );
}
