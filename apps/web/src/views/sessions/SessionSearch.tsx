import { nameSearch, type SessionNameMatch, type SessionNames } from "@wayfarerlabs/agention-api";
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { describeFailure, query, request } from "../../api.ts";
import { PathBadge, pathWord } from "../../components.tsx";
import { composing } from "../../keyboard.tsx";
import { navigate, sessionHref } from "../../router.tsx";
import { searchPause } from "../list/search.tsx";
import { useArranged } from "./arrangement.ts";

// SessionSearch finds an agent or a session by name and opens it, reaching
// every session, not only those the rows hold: a combobox at the top of the
// rows, owning the suggestions beneath it, which the server finds once
// typing pauses, as the thread list's search does (findSessionNames), at
// most shown of them, saying when more match. Each suggestion carries its A
// or S mark, a session written agent/session. Picking an agent puts it in
// the box as a chip, narrowing the suggestions to its sessions, which
// Backspace in the empty box, or a press on the chip, takes out again;
// picking a session opens its page, which reads it whatever the rows hold
// (SessionPane). The arrow keys move through the suggestions, Enter picks
// one, the first unless another is active, and Escape clears the box and its
// chip, or, with both empty, leaves it (leave). It finds and opens only: the
// rows beneath it stay as they are.
//
// Enter never goes unheard: pressed while a search waits for its pause or its
// answer, it searches at once and picks the first of that answer, unless the
// operator types on, moves with an arrow, chooses, or leaves the box first,
// as opening a row beside the box does; pressed after a search failed, it
// searches again.

// The most suggestions show; the search asks for one more, to tell whether
// more match.
const shown = 20;

// What the box searches for: an agent's sessions while a chip holds the
// agent, written agent/text, as the API takes it.
const searchOf = (agent: string | undefined, text: string) =>
  agent === undefined ? text : `${agent}/${text}`;

// What a search found, or why it could not, for the text it searched, and
// how many times Enter had asked for a search as it started.
type Found = { search: string; asked: number } & (
  { matches: SessionNameMatch[] } | { failure: unknown }
);

export function SessionSearch({
  box,
  leave,
}: {
  box: RefObject<HTMLInputElement | null>;
  // Moves focus out of the box, which Escape in the empty box does.
  leave: () => void;
}) {
  const id = useId();
  const arranged = useArranged();
  const [text, setText] = useState("");
  const [agent, setAgent] = useState<string>();
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<Found>();
  // Each search the operator asks for again, by Enter, counts up, searching
  // anew at once.
  const [asked, setAsked] = useState(0);
  // The search, by how many times Enter has asked, whose answer's first
  // match Enter asked to pick, while the operator stays in the box.
  const [picking, setPicking] = useState<number>();
  const search = searchOf(agent, text.trim());
  // The search's text the API would refuse, which searches nothing and says
  // why in the API's words.
  const read = nameSearch.safeParse(search);
  const problem = read.success
    ? undefined
    : `The search ${read.error.issues[0]?.message ?? "cannot be used"}.`;
  // Nothing typed and no chip searches nothing.
  const wanted = search !== "" && problem === undefined;

  // Each search waits for typing to pause, but for an agent's sessions just
  // picked and a search Enter asked for, and a newer one aborts the one
  // before. A new answer starts again from its first suggestion.
  const now = useRef(false);
  useEffect(() => {
    if (!wanted) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        request<SessionNames>("GET", `/sessions/names${query({ search, limit: shown + 1 })}`, {
          signal: controller.signal,
        }).then(
          (answer) => {
            if (!controller.signal.aborted) {
              setFound({ search, asked, matches: answer.matches });
              setActive(0);
            }
          },
          (failure: unknown) => {
            if (!controller.signal.aborted) {
              setFound({ search, asked, failure });
            }
          },
        );
      },
      now.current ? 0 : searchPause,
    );
    now.current = false;
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, wanted, asked]);

  // The suggestions shown are the latest search's, which stay while a newer
  // one runs, so they do not flicker as the operator types; Enter picks from
  // them only once they are the box's own.
  const current = found?.search === search ? found : undefined;
  const answered = found !== undefined && "matches" in found ? found.matches : [];
  const matches = answered.slice(0, shown);
  const more = answered.length > shown;
  const at = Math.min(active, matches.length - 1);
  const optionId = (index: number) => `${id}-option-${index}`;
  const showing = focused && wanted && found !== undefined;
  const expanded = showing && (matches.length > 0 || "failure" in found);

  // The suggestion moved to stays in view as the list scrolls.
  useEffect(() => {
    if (expanded) {
      document.getElementById(`${id}-option-${at}`)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [expanded, at, found, id]);

  const clear = () => {
    setText("");
    setAgent(undefined);
    setActive(0);
    setFound(undefined);
    setPicking(undefined);
  };
  // Choosing anything ends an Enter still waiting for its answer, so a tap
  // made meanwhile never lets that answer choose as well.
  const pick = (match: SessionNameMatch | undefined) => {
    setPicking(undefined);
    if (match === undefined) {
      return;
    }
    if (match.kind === "agent") {
      now.current = true;
      setAgent(match.agent);
      setText("");
      setActive(0);
      box.current?.focus();
      return;
    }
    clear();
    box.current?.blur();
    navigate(`${sessionHref(match.agent, match.session)}${arranged}`);
  };
  // The answer Enter waited for picks its first match, if it has one.
  useEffect(() => {
    if (picking === undefined || found?.asked !== picking) {
      return;
    }
    setPicking(undefined);
    if ("matches" in found) {
      pick(found.matches[0]);
    }
  });
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // While an input method composes text, its keys are its own.
    if (composing(event)) {
      return;
    }
    const count = matches.length;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && count > 0) {
      event.preventDefault();
      setPicking(undefined);
      setActive(event.key === "ArrowDown" ? (at + 1) % count : (at - 1 + count) % count);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (current !== undefined && "matches" in current) {
        pick(matches[at]);
      } else if (wanted) {
        now.current = true;
        setPicking(asked + 1);
        setAsked(asked + 1);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (text !== "" || agent !== undefined) {
        clear();
      } else {
        leave();
      }
    } else if (event.key === "Backspace" && agent !== undefined && text === "") {
      event.preventDefault();
      setAgent(undefined);
      setActive(0);
    }
  };
  const label = agent === undefined ? "Find an agent or session" : `Find a session of ${agent}`;
  // What the polite region says beneath the box: why the text cannot search,
  // or that nothing matches, or that more match than show.
  const note =
    problem ??
    (!showing || current === undefined || !("matches" in current)
      ? undefined
      : matches.length === 0
        ? "No agent or session matches."
        : more
          ? agent === undefined
            ? "More match: pick an agent or type more."
            : "More match: type more."
          : undefined);
  return (
    <div className="session-search">
      <div className="session-search-field">
        {agent !== undefined && (
          <button
            type="button"
            className="chip"
            aria-label={`Remove agent ${agent}`}
            onClick={() => {
              setPicking(undefined);
              setAgent(undefined);
              setActive(0);
              box.current?.focus();
            }}
          >
            <PathBadge kind="agent" /> {agent}
            <span aria-hidden="true"> ×</span>
          </button>
        )}
        <input
          ref={box}
          type="search"
          role="combobox"
          aria-label={label}
          placeholder={label}
          aria-expanded={expanded}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={expanded && at >= 0 ? optionId(at) : undefined}
          aria-invalid={problem === undefined ? undefined : true}
          aria-describedby={problem === undefined ? undefined : `${id}-note`}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={127}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
            setPicking(undefined);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setPicking(undefined);
          }}
        />
      </div>
      <div className="search-problem" aria-live="polite">
        {note !== undefined && (
          <p id={`${id}-note`} className={problem === undefined ? "muted" : "field-error"}>
            {note}
          </p>
        )}
      </div>
      {/* Pressing a suggestion keeps focus in the box, which owns them. */}
      <div
        className="session-search-popup"
        hidden={!expanded}
        onMouseDown={(event) => event.preventDefault()}
      >
        <ul
          id={`${id}-list`}
          className="labels-picker-list"
          role="listbox"
          aria-label="Agents and sessions"
          aria-busy={current === undefined || undefined}
        >
          {matches.map((match, index) => (
            <li
              key={
                match.kind === "agent" ? `a ${match.agent}` : `s ${match.agent}/${match.session}`
              }
              id={optionId(index)}
              role="option"
              className={index === at ? "labels-picker-item active" : "labels-picker-item"}
              aria-selected={index === at}
              onMouseMove={() => setActive(index)}
              onClick={() => pick(match)}
            >
              <MatchName match={match} />
            </li>
          ))}
        </ul>
        {found !== undefined && "failure" in found && (
          <p className="field-error" role="alert">
            Searching failed. {describeFailure(found.failure)} Press Enter to try again.
          </p>
        )}
      </div>
    </div>
  );
}

// MatchName is a suggestion: its mark, said as its kind, and its name, a
// session's after its agent's.
function MatchName({ match }: { match: SessionNameMatch }) {
  const kind = match.kind;
  return (
    <span className="path-part">
      <PathBadge kind={kind} />
      <span className="visually-hidden">{pathWord(kind)}</span>{" "}
      <span className="path-name">
        {kind === "agent" ? match.agent : `${match.agent}/${match.session}`}
      </span>
    </span>
  );
}
