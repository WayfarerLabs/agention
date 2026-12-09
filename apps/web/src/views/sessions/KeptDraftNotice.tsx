import { isEmptyNewThreadDraft, type NewThreadDraft } from "@wayfarerlabs/agention-api";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { describeFailure } from "../../api.ts";
import { useFilesInDraft } from "../../attach/attach.ts";
import { focusLeftWith } from "../../components.tsx";
import { newThreadKey } from "../../drafts/device.ts";
import { useDraft } from "../../drafts/use-draft.ts";
import { useLocation } from "../../router.tsx";
import { emptyNewThreadDraft } from "./new-thread-draft.ts";
import { sessionKey } from "./SessionRow.tsx";

// The notice the new-thread sheet leaves when it closes holding a draft, by
// Close or Escape rather than a start: a short line on the page beneath,
// docked at the foot of the screen above any bar docked there (styles.css,
// .kept-draft), saying the draft is kept for its session, with Discard
// draft, which discards at once, as the sheet's own does, and Dismiss. It
// takes no focus and announces itself politely. It goes by itself after a
// while, though not while the pointer is over it, focus is in it, or a
// discard is on its way, so the operator can always reach and finish with
// it; and at once when dismissed, which waits for a discard on its way, when
// the page goes to another path, or when the sheet opens again. One notice
// shows at a time, for the sheet closed last.
//
// While it shows it holds the session's draft as the sheet does (useDraft,
// useFilesInDraft), so Discard draft ends it as the sheet's does, removing
// its files. Once the draft has ended, by its discard or elsewhere, the
// notice says so alone for a moment and goes, focus in it going back where
// it came from; a discard that fails says why, and one refused as the draft
// changed elsewhere says the newer draft is kept, Discard draft trying again
// on either.

// How long the notice stays, in milliseconds, once nothing holds it.
export const keptNoticeTime = 10_000;

// How long it stays once the draft has ended, by its discard or elsewhere,
// saying so: no longer, and held by nothing, since it then offers nothing to
// do.
export const endedNoticeTime = 3_000;

interface KeptDraft {
  // Says the draft of the session's new thread is kept.
  keep: (agent: string, session: string) => void;
  // Takes the notice away, as the sheet opens again: the caller opening it
  // clears the notice in the same update, so the notice lets go of the
  // draft before the sheet takes it up.
  clear: () => void;
}

const Context = createContext<KeptDraft | undefined>(undefined);

// Whether the notice shows, which the thread page's reading leaves out of
// the screen while it does (seen.ts), since it lies over the messages.
const Shown = createContext(false);

export function useKeptDraftShown(): boolean {
  return useContext(Shown);
}

// useKeptDraft gives the notice's controls to the new-thread sheet and to
// what opens it.
export function useKeptDraft(): KeptDraft {
  const kept = useContext(Context);
  if (kept === undefined) {
    throw new Error("useKeptDraft needs a KeptDraftProvider");
  }
  return kept;
}

// KeptDraftProvider holds the notice for every page of the signed-in web UI,
// showing it after them, last in the document's order, as it shows last on
// the screen.
export function KeptDraftProvider({ children }: { children: ReactNode }) {
  // The session the notice is for. Whatever opens the sheet clears it
  // first, so each notice mounts afresh.
  const [shown, setShown] = useState<{ agent: string; session: string }>();
  const clear = useCallback(() => setShown(undefined), []);
  const keep = useCallback((agent: string, session: string) => setShown({ agent, session }), []);
  const { pathname } = useLocation();
  useEffect(() => {
    clear();
  }, [pathname, clear]);
  const controls = useMemo(() => ({ keep, clear }), [keep, clear]);
  return (
    <Context.Provider value={controls}>
      <Shown.Provider value={shown !== undefined}>{children}</Shown.Provider>
      {shown !== undefined && (
        <KeptDraftNotice agent={shown.agent} session={shown.session} onDone={clear} />
      )}
    </Context.Provider>
  );
}

function KeptDraftNotice({
  agent,
  session,
  onDone,
}: {
  agent: string;
  session: string;
  onDone: () => void;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const dismissButton = useRef<HTMLButtonElement>(null);
  const draft = useDraft<NewThreadDraft>(newThreadKey(agent, session), emptyNewThreadDraft);
  const { holder } = draft;
  const target = useMemo(() => ({ agent, session }), [agent, session]);
  useFilesInDraft(holder, target);
  // How the last discard answered: it landed, failed, or was refused as the
  // draft changed elsewhere, the notice then holding the newer draft, or
  // ended there, by a start or a discard on another device. Each answer is a
  // fresh object, so one alike to the last still moves focus.
  const [outcome, setOutcome] = useState<{
    kind: "discarded" | "failed" | "changed" | "ended";
  }>();
  // What holds the notice on screen: the pointer over it, and focus in it.
  const [pointer, setPointer] = useState(false);
  const [focus, setFocus] = useState(false);
  const discarding = draft.operation === "discard";
  const ended = outcome?.kind === "discarded" || outcome?.kind === "ended";
  useEffect(() => {
    if (ended || pointer || focus || discarding) {
      return;
    }
    const timer = window.setTimeout(onDone, keptNoticeTime);
    return () => window.clearTimeout(timer);
  }, [ended, pointer, focus, discarding, onDone]);
  useEffect(() => {
    if (!ended) {
      return;
    }
    const timer = window.setTimeout(onDone, endedNoticeTime);
    return () => window.clearTimeout(timer);
  }, [ended, onDone]);
  // Where focus came from when it entered the notice, which it returns to as
  // its buttons go.
  const came = useRef<HTMLElement | null>(null);
  const giveFocusBack = () => {
    if (focusLeftWith(box.current)) {
      const back = came.current;
      if (back?.isConnected === true) {
        back.focus({ preventScroll: true });
      } else {
        document.getElementById("main")?.focus({ preventScroll: true });
      }
    }
  };
  const dismiss = () => {
    giveFocusBack();
    onDone();
  };
  // Once a discard answers, focus it left on nothing, as Discard draft waited
  // for the answer or went with it, or in the notice: goes back where it
  // came from once the draft has ended, as the notice then holds no button,
  // and otherwise moves to Dismiss.
  // Focus that left with the button the discard removed fired no blur here,
  // so whether focus is in the notice is read afresh, or the notice would
  // never go by itself.
  useLayoutEffect(() => {
    if (outcome === undefined) {
      return;
    }
    if (outcome.kind === "discarded" || outcome.kind === "ended") {
      giveFocusBack();
    } else if (focusLeftWith(box.current)) {
      dismissButton.current?.focus();
    }
    setFocus(box.current?.contains(document.activeElement) === true);
  }, [outcome]);
  const path = sessionKey(agent, session);
  const failure = draft.status.kind === "pending" ? draft.status.failure : undefined;
  const why = failure === undefined ? "" : ` ${describeFailure(failure)}`;
  const said =
    outcome?.kind === "discarded"
      ? `Draft for ${path} discarded.`
      : outcome?.kind === "failed"
        ? `The draft for ${path} could not be discarded.${why}`
        : outcome?.kind === "changed"
          ? `The draft for ${path} changed elsewhere and is still kept.`
          : outcome?.kind === "ended"
            ? `The draft for ${path} ended elsewhere.`
            : `Draft kept for ${path}.`;
  return (
    <div
      ref={box}
      className="notice kept-draft"
      role="group"
      aria-labelledby={`${id}-said`}
      onPointerEnter={() => setPointer(true)}
      onPointerLeave={() => setPointer(false)}
      onFocus={(event) => {
        if (
          event.relatedTarget instanceof HTMLElement &&
          box.current?.contains(event.relatedTarget) !== true
        ) {
          came.current = event.relatedTarget;
        }
        setFocus(true);
      }}
      onBlur={(event) => {
        if (!(event.relatedTarget instanceof Node && box.current?.contains(event.relatedTarget))) {
          setFocus(false);
        }
      }}
    >
      <p id={`${id}-said`} role="status">
        {said}
      </p>
      {/* Once the draft has ended, the notice says so alone. */}
      {!ended && (
        <div className="actions">
          <button
            type="button"
            className="secondary"
            disabled={
              !draft.ready || draft.operation !== undefined || draft.status.kind === "conflict"
            }
            onClick={() => {
              void holder.discard().then((result) => {
                // Refused, it changed nothing, as Discard draft waits while
                // it would be.
                if (result === "conflict") {
                  // Only a read that answered says what the draft is now; one
                  // that failed leaves the discard to try again.
                  const now = holder.snapshot();
                  setOutcome({
                    kind:
                      now.status.kind === "pending"
                        ? "failed"
                        : isEmptyNewThreadDraft(now.draft)
                          ? "ended"
                          : "changed",
                  });
                } else if (result !== "refused") {
                  setOutcome({ kind: result });
                }
              });
            }}
          >
            Discard draft
          </button>
          {/* The discard's answer is what removes the draft's files, which
            the notice must stay to hear. */}
          <button
            ref={dismissButton}
            type="button"
            className="secondary"
            disabled={discarding}
            onClick={dismiss}
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
