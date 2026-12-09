import { useId } from "react";
import { useKeyboard } from "../../keyboard.tsx";

// Settings' keyboard section: whether the keyboard shortcuts are on in this
// browser, which they are unless the operator turns them off, apart from the
// chords that stay on (staysOn in keyboard.tsx), and a way to see them all.
export function KeyboardSection() {
  const { on, setOn, showHelp } = useKeyboard();
  const id = useId();
  return (
    <>
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setOn(event.target.checked)}
        />
        Keyboard shortcuts
      </label>
      <p className="hint" id={`${id}-hint`}>
        Turns on the single keys that Show the shortcuts lists, such as j and k to move through the
        thread list, and the arrows standing in for them on its headers and rows, which act while
        focus is outside a text field, and Esc to leave the composer and the other text fields it
        lists. Turn them off if they get in the way of your screen reader, voice control, or another
        tool. Ctrl+Enter or Cmd+Enter, typed in the composer's boxes, an ask's answer, or the
        new-thread sheet's fields to send, stays on either way, since a chord typed in a text field
        does not get in the way of screen readers or voice control. The diagram viewer's own keys
        stay on too, and so does Esc in a small form, such as a rename, which cancels it. This
        browser keeps the choice.
      </p>
      <div className="actions">
        <button type="button" className="secondary" onClick={showHelp}>
          Show the shortcuts
        </button>
      </div>
    </>
  );
}
