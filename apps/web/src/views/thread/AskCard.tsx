import { carriesAPart, type Message, maxAnswers } from "@wayfarerlabs/agention-api";
import {
  Fragment,
  type ReactNode,
  type RefObject,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { askTypeIcon, Icon } from "../../icons.tsx";
import { useFieldShortcuts } from "../../keyboard.tsx";
import {
  absoluteTime,
  askTypeLabel,
  effortLabel,
  impactLabel,
  messageName,
  otherLabel,
  priorityLabel,
  Spoken,
  Time,
} from "../../format.tsx";
import { useDictationInto } from "../../voice/Dictation.tsx";
import type { MessageContext } from "./Messages.tsx";
import {
  type AnswerDraft,
  holdsAnswer,
  withAnswer,
  withoutAnswer,
  wordsMissing,
} from "./writer.ts";

// An ask as its message carries it.
type Ask = NonNullable<Message["asks"]>[number];

// AnswerWords shows an answer's own words, plain text with its line breaks.
export function AnswerWords({ text }: { text: string }) {
  return <p className="plain own-words">{text}</p>;
}

// Picked marks a choice as picked: a check to see, an icon so that it shows
// whatever the font, and words for assistive technology.
function Picked() {
  return (
    <>
      <Icon name="check" />
      <span className="visually-hidden">Picked: </span>
    </>
  );
}

// Suggestions lists an ask's suggested answers. Under an answer, the ones it
// picked are marked and the rest set apart, and its own words follow: as
// Other when it picked none, and else as notes beneath the list.
function Suggestions({ ask }: { ask: Ask }) {
  const answer = ask.answer?.declined === false ? ask.answer : undefined;
  const marked = (picked: boolean) =>
    answer === undefined ? undefined : picked ? "picked" : "unpicked";
  const notes = answer?.picks === undefined ? undefined : answer.text;
  return (
    <>
      <ul className="suggestions">
        {ask.suggestions.map((suggestion, index) => {
          const picked = answer?.picks?.includes(index) === true;
          return (
            <li key={index} className={marked(picked)}>
              {picked && <Picked />}
              {suggestion.label}
              {suggestion.description !== "" && (
                <span className="choice-description">{suggestion.description}</span>
              )}
            </li>
          );
        })}
        {answer?.text !== undefined && answer.picks === undefined && (
          <li className="picked">
            <Picked />
            {otherLabel}
            <AnswerWords text={answer.text} />
          </li>
        )}
      </ul>
      {notes !== undefined && (
        <div className="answer-notes">
          <p className="notes-label">Notes</p>
          <AnswerWords text={notes} />
        </div>
      )}
    </>
  );
}

const emptyDraft: AnswerDraft = { picks: [], other: false, words: "", declined: false };

// suggestionChoices gives the controls choosing an ask's suggested answers,
// in order: on the ask card that holds focus, alone, whatever it offers; or,
// while focus is on no card, on the first card of an open ask where answers
// can be chosen.
export function suggestionChoices(): HTMLInputElement[] {
  const choices = (card: Element | null | undefined) =>
    Array.from(card?.querySelectorAll<HTMLInputElement>("input[data-suggestion]") ?? []);
  const focused = document.activeElement?.closest("section.ask");
  if (focused !== null && focused !== undefined) {
    return choices(focused);
  }
  const open = Array.from(document.querySelectorAll("section.ask.open"));
  return choices(open.find((card) => choices(card).length > 0));
}

export function AskCard({
  message,
  ask,
  context,
}: {
  message: Message;
  ask: Ask;
  context: MessageContext;
}) {
  const id = useId();
  // Whether the operator left the own-words field incomplete, which is when
  // it says so: never as it opens.
  const [wordsLeft, setWordsLeft] = useState(false);
  // Declining and undoing it replace the control that was used, so focus
  // moves to the one that takes its place; choosing Other moves it to the
  // Notes field, to write the answer in; clearing the card moves it to the
  // card.
  const targets = {
    card: useRef<HTMLElement>(null),
    decline: useRef<HTMLButtonElement>(null),
    undo: useRef<HTMLButtonElement>(null),
    words: useRef<HTMLTextAreaElement>(null),
  };
  const focusNext = useRef<keyof typeof targets>(undefined);
  // The own-words field going away with focus in it, as it does once a send
  // takes the answer it held, leaves focus on the card. The field says so
  // from its layout cleanup, which StrictMode also runs, in simulation, as
  // the field first mounts; only a field really gone has had its ref
  // detached by the time the card's layout effect runs.
  const wordsLeftWithFocus = useRef(false);
  const wordsGone = useCallback(() => {
    wordsLeftWithFocus.current = true;
  }, []);
  useLayoutEffect(() => {
    const gone = wordsLeftWithFocus.current && targets.words.current === null;
    wordsLeftWithFocus.current = false;
    const next = focusNext.current ?? (gone ? "card" : undefined);
    focusNext.current = undefined;
    if (next !== undefined) {
      targets[next].current?.focus();
    }
  });
  const { actions } = context;
  const others = actions?.staged;
  const staged =
    others?.kind === "answers" ? others.answers.find((each) => each.ask === ask.number) : undefined;
  const choosing = actions !== undefined && message.live && (ask.open || staged !== undefined);
  // Answers on several cards go together, up to what one message carries; a
  // change or an edit staged elsewhere holds the composer until it is sent or
  // removed; and nothing starts while a change or an edit loads.
  const full = others?.kind === "answers" && others.answers.length >= maxAnswers;
  const held =
    actions !== undefined &&
    (actions.loading ||
      (staged === undefined &&
        others !== undefined &&
        (others.kind === "edit" || others.replaces !== undefined || full)));
  const replacement =
    message.replaced_by === undefined ? undefined : context.find(message.replaced_by);
  const details: ReactNode[] = [
    <span className="ask-type">
      <Icon name={askTypeIcon[ask.type]} />
      {askTypeLabel[ask.type]}
    </span>,
    priorityLabel[ask.priority],
    impactLabel[ask.impact],
    ...(ask.effort === undefined ? [] : [<Spoken {...effortLabel[ask.effort]} />]),
  ];
  const draft = staged?.answer ?? emptyDraft;
  const suggested = ask.suggestions.length > 0;
  // What is wrong with the own words: the server's refusal of them, or, once
  // the field is left, that they are missing.
  const wordsError =
    (staged === undefined ? undefined : actions?.wordsFailure(ask.number)) ??
    (wordsLeft && staged !== undefined && wordsMissing(staged)
      ? suggested
        ? "Write your answer, or choose another."
        : "Write your answer."
      : undefined);

  // write stages the answer as the card now holds it, beside any others. A
  // new answer that holds nothing stages nothing; a change of answers stays
  // staged, with the text it loaded, until it is removed.
  const write = (change: Partial<AnswerDraft>) => {
    const answer = { ...draft, ...change };
    if (!holdsAnswer(answer) && others?.replaces === undefined) {
      actions?.stage((current) => withoutAnswer(current, ask.number));
      return;
    }
    const labels = ask.suggestions.map((suggestion) => suggestion.label);
    actions?.stage((current) =>
      withAnswer(current, { ask: ask.number, seq: message.seq, labels, answer }),
    );
  };
  // pick chooses a suggested answer, unchecking Other: the one answer, or on
  // an ask that allows several, one more or one fewer.
  const pick = (index: number) =>
    write({
      picks: !ask.multiple
        ? [index]
        : draft.picks.includes(index)
          ? draft.picks.filter((each) => each !== index)
          : [...draft.picks, index].sort((a, b) => a - b),
      other: false,
    });
  // chooseOther checks Other, whose answer is the Notes field's words, in
  // place of any picks, or where several may be picked unchecks it; the
  // words stay in the card either way.
  const chooseOther = () => {
    const other = !ask.multiple || !draft.other;
    setWordsLeft(false);
    if (other) {
      focusNext.current = "words";
    }
    write({ picks: [], other });
  };
  const decline = (declined: boolean) => {
    focusNext.current = declined ? "undo" : "decline";
    write({ declined });
  };
  // A new answer staged on the card, picks, words or a decline, clears from
  // it as the composer's Remove removes it. A change of answers holds an
  // answer on every card it opened, so it is removed whole, in the composer.
  const clearable = staged !== undefined && others?.replaces === undefined;
  const clear = () => {
    setWordsLeft(false);
    focusNext.current = "card";
    actions?.stage((current) => withoutAnswer(current, ask.number));
  };

  // A withdrawn ask says where and why first, whatever became of its message
  // since; then one whose message was replaced says whether the replacement
  // revised it, retracted the message, or replaced it otherwise.
  const name = (seq: number) => messageName(context.target.id, seq);
  const replacedBy =
    message.live || message.replaced_by === undefined ? undefined : name(message.replaced_by);
  const state =
    ask.withdrawal !== undefined
      ? `Withdrawn in ${name(ask.withdrawal.seq)}: ${ask.withdrawal.reason}`
      : replacedBy !== undefined
        ? replacement?.asks !== undefined
          ? `Revised in ${replacedBy}.`
          : replacement !== undefined && !carriesAPart(replacement)
            ? `Retracted in ${replacedBy}.`
            : `Replaced by ${replacedBy}.`
        : ask.open
          ? "Open."
          : ask.answer === undefined
            ? "Answered."
            : ask.answer.declined
              ? `Declined in ${name(ask.answer.seq)}.`
              : `Answered in ${name(ask.answer.seq)}.`;
  const facts = (
    <>
      <p className="ask-state">{state}</p>
      <p className="ask-details">
        {details.map((detail, index) => (
          <Fragment key={index}>
            {index > 0 && " · "}
            {detail}
          </Fragment>
        ))}
      </p>
      {ask.answer_by !== undefined && (
        <p>
          Answer by {absoluteTime(ask.answer_by)} (<Time value={ask.answer_by} />
          ).
        </p>
      )}
      {ask.fallback !== undefined && ask.fallback !== "" && (
        <div className="fallback">
          <p>
            {ask.answer_by === undefined
              ? "If there is no answer:"
              : `If there is no answer by ${absoluteTime(ask.answer_by)}:`}
          </p>
          <p className="plain">{ask.fallback}</p>
        </div>
      )}
    </>
  );

  const words = (labelledBy: string) => (
    <OwnWords
      box={targets.words}
      id={`${id}-words`}
      labelledBy={labelledBy}
      value={draft.words}
      disabled={held}
      error={wordsError}
      onChange={(words) => write({ words })}
      onBlur={() => setWordsLeft(staged !== undefined && wordsMissing(staged))}
      voiceOn={actions?.voiceOn === true}
      writing={actions?.writing === true}
      draftsEnded={() => actions?.draftsEnded() ?? 0}
      onRecording={(active) => actions?.recording(ask.number, active)}
      onSend={() => actions?.send()}
      onLeave={() => targets.card.current?.focus()}
      onGone={wordsGone}
    />
  );

  // The ask's number leads the card, before its question.
  const number = (
    <>
      <span className="ask-number">Ask {ask.number}</span>{" "}
    </>
  );
  return (
    <section
      ref={targets.card}
      id={context.printed === true ? undefined : `ask-${ask.number}`}
      tabIndex={-1}
      className={`ask${ask.open ? " open" : ""}`}
      aria-label={`Ask ${ask.number}: ${ask.question}`}
    >
      {choosing ? (
        <fieldset
          className="answer-form"
          aria-describedby={
            [
              ...(suggested && !draft.declined ? [`${id}-how`] : []),
              ...(held ? [`${id}-held`] : []),
            ].join(" ") || undefined
          }
        >
          <legend>
            {number}
            {ask.question}
          </legend>
          {facts}
          {draft.declined ? (
            <div className="declining">
              <p id={`${id}-declining`} role="status">
                You are declining to answer this ask.
              </p>
              <button
                ref={targets.undo}
                type="button"
                className="link"
                aria-describedby={`${id}-declining`}
                onClick={() => decline(false)}
              >
                Undo
              </button>
            </div>
          ) : suggested ? (
            <>
              <p id={`${id}-how`} className="hint">
                {ask.multiple ? "Choose any that apply" : "Choose one"}
              </p>
              <ul className="choices">
                {ask.suggestions.map((suggestion, index) => (
                  <li key={index}>
                    <label>
                      <input
                        type={ask.multiple ? "checkbox" : "radio"}
                        name={`${id}-answer`}
                        data-suggestion=""
                        checked={draft.picks.includes(index)}
                        disabled={held}
                        onChange={() => pick(index)}
                      />
                      <span>
                        <span className="choice-label">{suggestion.label}</span>
                        {suggestion.description !== "" && (
                          <span className="choice-description">{suggestion.description}</span>
                        )}
                      </span>
                    </label>
                  </li>
                ))}
                <li>
                  <label>
                    <input
                      type={ask.multiple ? "checkbox" : "radio"}
                      name={`${id}-answer`}
                      checked={draft.other}
                      disabled={held}
                      onChange={chooseOther}
                    />
                    <span className="choice-label">{otherLabel}</span>
                  </label>
                </li>
              </ul>
              {/* The notes go with whatever is chosen, so their field shows
                  once the card holds an answer and stays as the choice
                  changes, and while words are left with nothing chosen. */}
              {holdsAnswer(draft) && (
                <div className="answer-notes">
                  <label id={`${id}-notes-label`} htmlFor={`${id}-words`}>
                    Notes
                  </label>
                  {words(`${id}-notes-label`)}
                </div>
              )}
            </>
          ) : (
            <>
              <label id={`${id}-words-label`} htmlFor={`${id}-words`}>
                Your answer
              </label>
              {words(`${id}-words-label`)}
            </>
          )}
          {(!draft.declined || clearable) && (
            <div className="ask-actions">
              {!draft.declined && (
                <button
                  ref={targets.decline}
                  type="button"
                  className="link"
                  disabled={held}
                  onClick={() => decline(true)}
                >
                  Decline to answer
                </button>
              )}
              {clearable && (
                <button type="button" className="link" disabled={held} onClick={clear}>
                  Clear
                </button>
              )}
            </div>
          )}
          {held && (
            <p id={`${id}-held`} className="hint">
              {full && others?.replaces === undefined
                ? `One message carries up to ${maxAnswers} answers: send these first.`
                : "Send or remove what you are writing first."}
            </p>
          )}
        </fieldset>
      ) : (
        <>
          <h3>
            {number}
            {ask.question}
          </h3>
          {facts}
          {suggested ? (
            <Suggestions ask={ask} />
          ) : (
            ask.answer?.text !== undefined && <AnswerWords text={ask.answer.text} />
          )}
        </>
      )}
    </section>
  );
}

// OwnWords is an ask card's field for the operator's own words, notes beside
// a pick or the whole answer, with why they cannot be sent when they cannot,
// and dictation while voice is on, which puts its text at the field's caret
// unless the composer's draft was discarded since the recording started, and
// waits while the composer's message is on its way. It tells the card as a
// recording starts and once none is left, its going away included. Its
// shortcuts act in the field and on its dictation controls alike, as the
// composer's act on its whole form: Send sends as the composer's does, since
// the answer goes with the composer's message, and Escape leaves for its card
// (onLeave), where the thread's keys act again, as Escape leaves the composer
// for its heading. Going away with focus in it, it tells the card, from its
// layout cleanup, which runs before React removes it from the page.
function OwnWords({
  box,
  id,
  labelledBy,
  value,
  disabled,
  error,
  onChange,
  onBlur,
  voiceOn,
  writing,
  draftsEnded,
  onRecording,
  onSend,
  onLeave,
  onGone,
}: {
  box: RefObject<HTMLTextAreaElement | null>;
  id: string;
  labelledBy: string;
  value: string;
  disabled: boolean;
  error: string | undefined;
  onChange: (words: string) => void;
  onBlur: () => void;
  voiceOn: boolean;
  writing: boolean;
  draftsEnded: () => number;
  onRecording: (active: boolean) => void;
  onSend: () => void;
  onLeave: () => void;
  // Stable across renders, since a new one would tell the card on every
  // render while the field has focus.
  onGone: () => void;
}) {
  const tools = useRef<HTMLDivElement>(null);
  const keys = useFieldShortcuts("Ask card", { sendFromAsk: onSend, leaveAskWords: onLeave });
  useLayoutEffect(() => {
    const field = box.current;
    return () => {
      if (field !== null && field === document.activeElement) {
        onGone();
      }
    };
  }, [box, onGone]);
  // How many drafts had ended as a recording started.
  const endedAtRecording = useRef(0);
  const { dictation } = useDictationInto({
    boxes: { words: box },
    first: "words",
    set: (_, words) => onChange(words),
    accepts: () => draftsEnded() === endedAtRecording.current,
    disabled: disabled || writing,
    onActive: (active) => {
      if (active) {
        endedAtRecording.current = draftsEnded();
      }
      onRecording(active);
    },
  });
  return (
    <div onKeyDown={keys}>
      <textarea
        ref={box}
        id={id}
        rows={2}
        maxLength={4_000}
        value={value}
        disabled={disabled}
        aria-labelledby={labelledBy}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : `${id}-error`}
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => {
          // Moving to Dictate is not leaving the field.
          const to = event.relatedTarget;
          if (!(to instanceof Node && tools.current?.contains(to) === true)) {
            onBlur();
          }
        }}
      />
      {error !== undefined && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
      {voiceOn && (
        <div ref={tools} className="own-words-dictation">
          {dictation.problem}
          {dictation.controls}
          {dictation.said}
        </div>
      )}
    </div>
  );
}
