import {
  type CodeLink,
  linkKey,
  maxLinks,
  readCodeLink,
  shortForm,
} from "@wayfarerlabs/agention-api";
import {
  type KeyboardEvent,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "../../icons.tsx";
import { composing } from "../../keyboard.tsx";
import { useRemoveFocus } from "../../remove-focus.ts";
import type { CodeLinks } from "./writer.ts";

// The pull requests and branches a draft's message names, as the operator
// writes them in the composer and the new-thread sheet: a control beside
// Attach and dictation, its icon two lines merging, the mark of no one
// forge, which opens a small form under the message's boxes. The form takes
// a GitHub URL of a pull request or a branch, or a short form,
// owner/name#135 or owner/name:branch, read as the API reads them
// (readCodeLink), and adds the entry to its list, refusing what the API
// would refuse and saying why. The list shows what the message will carry,
// each entry with Remove, whether the form is open or not. Enter in the form
// adds, and Escape closes it, focus returning to the control.

// What the form and its control share: the draft's lists and a way to change
// them, whether the form is open, and where focus goes.
export interface CodeLinksControl {
  links: CodeLinks;
  change: (update: <L extends CodeLinks>(current: L) => L) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  button: RefObject<HTMLButtonElement | null>;
  input: RefObject<HTMLInputElement | null>;
}

export function useCodeLinksControl(
  links: CodeLinks,
  change: (update: <L extends CodeLinks>(current: L) => L) => void,
): CodeLinksControl {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  return { links, change, open, setOpen, button, input };
}

// CodeLinksButton opens and closes the form, moving focus into it as it
// opens.
export function CodeLinksButton({
  control,
  disabled,
}: {
  control: CodeLinksControl;
  disabled: boolean;
}) {
  const { open, setOpen, button } = control;
  return (
    <button
      ref={button}
      type="button"
      className="secondary attach"
      aria-label="Add pull requests and branches"
      title="Add pull requests and branches"
      aria-expanded={open}
      disabled={disabled}
      onClick={() => setOpen(!open)}
    >
      <Icon name="branch" />
    </button>
  );
}

// added gives the lists with an entry added at the end of its kind, or why
// it cannot be: it is there already, or its list is full.
function added<L extends CodeLinks>(links: L, link: CodeLink): L | string {
  const pullRequest = "number" in link;
  const list: CodeLink[] = pullRequest ? links.pull_requests : links.branches;
  const kind = pullRequest ? "pull request" : "branch";
  if (list.some((each) => linkKey(each) === linkKey(link))) {
    return `That ${kind} is on the list already.`;
  }
  if (list.length >= maxLinks) {
    return `A message names at most ${maxLinks} ${pullRequest ? "pull requests" : "branches"}.`;
  }
  return "number" in link
    ? { ...links, pull_requests: [...links.pull_requests, link] }
    : { ...links, branches: [...links.branches, link] };
}

// CodeLinksField is the form, while it is open, and the list, while it
// names any.
export function CodeLinksField({
  control,
  disabled,
}: {
  control: CodeLinksControl;
  disabled: boolean;
}) {
  const id = useId();
  const { links, change, open, setOpen, button, input } = control;
  const [written, setWritten] = useState("");
  const [problem, setProblem] = useState<string>();
  // Remove moves focus to the next entry's Remove, else the previous one's,
  // else the form's field or the control.
  const focus = useRemoveFocus<string>(() => input.current ?? button.current);
  const wasOpen = useRef(open);
  // Opening moves focus into the field, in the commit that opened it.
  useLayoutEffect(() => {
    if (open && !wasOpen.current) {
      input.current?.focus();
    }
    wasOpen.current = open;
  });
  const all: CodeLink[] = [...links.pull_requests, ...links.branches];

  const add = () => {
    const read = readCodeLink(written);
    if ("problem" in read) {
      setProblem(read.problem);
      return;
    }
    const link: CodeLink = "pull_request" in read ? read.pull_request : read.branch;
    // Judged against the lists shown, and applied to the draft as it stands.
    const judged = added(links, link);
    if (typeof judged === "string") {
      setProblem(judged);
      return;
    }
    change((current) => {
      const next = added(current, link);
      return typeof next === "string" ? current : next;
    });
    setWritten("");
    setProblem(undefined);
  };
  const close = () => {
    setOpen(false);
    setWritten("");
    setProblem(undefined);
    button.current?.focus();
  };
  // A plain key, and not an input method's while it composes text, whose
  // Enter commits what it composed and whose Escape cancels it.
  const plain = (event: KeyboardEvent) =>
    !composing(event) && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  // Enter in the field adds rather than submitting the form the field sits
  // in, and Escape anywhere in this form closes it alone, not the sheet or
  // the composer around it.
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (plain(event) && event.key === "Enter") {
      event.preventDefault();
      add();
    }
  };
  const escape = (event: KeyboardEvent) => {
    if (plain(event) && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };
  const remove = (index: number) => {
    const gone = all[index]!;
    focus.removing(
      all.map((link) => linkKey(link)),
      index,
    );
    change((current) => ({
      ...current,
      pull_requests: current.pull_requests.filter((each) => linkKey(each) !== linkKey(gone)),
      branches: current.branches.filter((each) => linkKey(each) !== linkKey(gone)),
    }));
  };
  if (!open && all.length === 0) {
    return null;
  }
  return (
    <div className="code-links-field">
      {open && (
        <div
          className="code-links-form"
          role="group"
          aria-labelledby={`${id}-label`}
          onKeyDown={escape}
        >
          <label id={`${id}-label`} htmlFor={`${id}-input`}>
            Pull request or branch
          </label>
          <p className="hint" id={`${id}-hint`}>
            A GitHub URL, owner/name#135, or owner/name:branch.
          </p>
          <div className="code-links-form-row">
            <input
              ref={input}
              id={`${id}-input`}
              type="text"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              value={written}
              disabled={disabled}
              aria-invalid={problem === undefined ? undefined : true}
              aria-describedby={`${id}-hint${problem === undefined ? "" : ` ${id}-error`}`}
              onChange={(event) => {
                setWritten(event.target.value);
                setProblem(undefined);
              }}
              onKeyDown={enter}
            />
            <button type="button" className="secondary" disabled={disabled} onClick={add}>
              Add
            </button>
            <button type="button" className="secondary" onClick={close}>
              Done
            </button>
          </div>
          {problem !== undefined && (
            <p id={`${id}-error`} className="field-error">
              {problem}
            </p>
          )}
        </div>
      )}
      {all.length > 0 && (
        <ul className="draft-list" aria-label="Pull requests and branches to send">
          {all.map((link, index) => (
            <li key={linkKey(link)}>
              <p className="code-links-entry-name">
                <Icon name="branch" />
                <span className="code-link">{shortForm(link)}</span>
              </p>
              <button
                ref={focus.removeRef(linkKey(link))}
                type="button"
                className="secondary"
                aria-label={`Remove ${shortForm(link)}`}
                disabled={disabled}
                onClick={() => remove(index)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
