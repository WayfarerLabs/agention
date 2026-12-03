import {
  carriesAPart,
  type Message,
  maxAnswers,
  type Reference,
  type ThreadsView,
} from "@wayfarerlabs/agention-api";
import {
  type Dispatch,
  Fragment,
  type ReactNode,
  type RefCallback,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { describeFailure } from "../../api.ts";
import { MenuItem, OptionsMenu, Status, ThreadTitle } from "../../components.tsx";
import { CopyButton, useCopy } from "../../copy.tsx";
import { Icon, Mark } from "../../icons.tsx";
import { useFieldShortcuts } from "../../keyboard.tsx";
import {
  absoluteTime,
  authorName,
  effortLabel,
  impactLabel,
  messageName,
  otherLabel,
  priorityLabel,
  quoted,
  Spoken,
  Time,
} from "../../format.tsx";
import { ExternalLink, type FileLinks, liveUrl, Markdown } from "../../markdown/Markdown.tsx";
import { ThreadLink } from "../../router.tsx";
import { threadHref } from "../../routes.ts";
import { useDictationInto } from "../../voice/Dictation.tsx";
import {
  speak,
  speechSupported,
  stopSpeaking,
  useSpeaking,
  useSpeechFailed,
  wordsOf,
} from "../../voice/speech.ts";
import { MessageCodeLinks } from "./CodeLinks.tsx";
import { markdownOf } from "./message-markdown.ts";
import { useMessageFiles } from "./files/FileList.tsx";
import {
  type AnswerDraft,
  holdsAnswer,
  type Staged,
  type ThreadTarget,
  withAnswer,
  withoutAnswer,
  wordsMissing,
} from "./writer.ts";

// A thread's messages, each as it reads now: a replaced message collapses to
// a line naming its replacement, each ask is a card with its number and
// state, and each answer and withdrawal names the ask it answers or
// withdraws.

// What the operator, the audience, can do from a message: write answers on
// its asks, change the answers a message of theirs carries, edit a message of
// their own, mark the thread unread from it, or archive through it. Answers on
// several asks' cards go together, up to what one message carries. A change
// or an edit loads the whole message it replaces, so it needs an empty
// composer, and while one is staged nothing else can be started.
export interface MessageActions {
  staged: Staged | undefined;
  stage: Dispatch<SetStateAction<Staged | undefined>>;
  // Whether the composer holds a draft: text, or something staged.
  drafting: boolean;
  // Whether a change or an edit is loading the messages it needs.
  loading: boolean;
  // Why the server refused the own words of the answer to an ask last sent.
  wordsFailure(ask: number): string | undefined;
  // Whether to offer dictation, into an ask's own words as in the composer.
  voiceOn: boolean;
  // Whether the composer's message is on its way, which dictation waits for,
  // since the draft it would be for may be the one sent.
  writing: boolean;
  // How many drafts the composer has ended, sent or discarded, so a
  // transcript for a draft that ended while it was recorded goes nowhere.
  draftsEnded(): number;
  // send does what the composer's Send shortcut does: sends what the
  // composer holds, the answers on the asks' cards with it, while its Send
  // can.
  send(): void;
  // Told when an ask's card starts recording its own words, and when it has
  // none left, which holds the composer's draft open as its own does.
  recording(ask: number, active: boolean): void;
  // changeAnswers turns every card a message of the operator's answered back
  // into choices, as a replacement of that message.
  changeAnswers(message: Message): void;
  edit(message: Message): void;
  // markUnread marks the thread unread from a message, and leaves the page.
  markUnread(message: Message): void;
  // archiveThrough archives a message and every earlier one, staying on the
  // page.
  archiveThrough(message: Message): void;
  // Why archiving through a message must wait, while it must: an ask open to
  // the operator in it or before it.
  archiveHint(message: Message): string | undefined;
  // How far the operator has archived the thread.
  archivedThrough: number;
  // Whether marking unread or archiving waits: on reading, or on another
  // mark.
  markingHeld: boolean;
  // Which mark from a message failed, and why, shown by that message.
  markFailure?: { seq: number; action: string; failure: unknown } | undefined;
}

const replacementHint =
  "Available when the message box and Details are empty, and nothing is attached or staged.";

// mine says whether the operator wrote a message: they are the one person.
export const mine = (message: Message) => message.author.kind === "person";

export interface MessageContext {
  target: ThreadTarget;
  // The list the page returns to, whose order and grouping the lists a
  // message's pull requests and branches lead to keep.
  origin: ThreadsView;
  // A message on screen, by its sequence.
  find(seq: number): Message | undefined;
  actions?: MessageActions | undefined;
  // The latest message the agent has read, when known.
  agentRead?: number | undefined;
  // The message the page's address names, which is marked as its target.
  addressed?: number | undefined;
}

// MessageDetail is a message's detail, folded into one Details line under
// its text that opens it in place. Folded, the detail is not parsed: a
// detail at its bound can take seconds to parse, so the page parses only the
// details the operator opens. Its links may name the message's own files.
function MessageDetail({
  seq,
  detail,
  files,
  open,
  setOpen,
}: {
  seq: number;
  detail: string;
  files: FileLinks | undefined;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="detail">
      <button
        type="button"
        className="quiet detail-fold"
        aria-label={`Details of message ${seq}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon name="expand" />
        Details
      </button>
      {open && (
        <div id={id} className="detail-body">
          <Markdown text={detail} files={files} />
        </div>
      )}
    </div>
  );
}

// References lists links to things outside Agention and to other threads of
// the session, each led by its number, as in "#123 Release checklist". Only a
// URL that passes the link rule is live.
export function References({ references }: { references: Reference[] }) {
  return (
    <ul className="references">
      {references.map((reference, index) => {
        const url = reference.url === undefined ? undefined : liveUrl(reference.url);
        return (
          <li key={index}>
            {url !== undefined ? (
              <ExternalLink url={url} text={reference.label}>
                {reference.label}
              </ExternalLink>
            ) : reference.thread_id !== undefined ? (
              <ThreadLink id={reference.thread_id}>
                <ThreadTitle thread={{ id: reference.thread_id, title: reference.label }} />
              </ThreadLink>
            ) : (
              reference.label
            )}
            {reference.identifier !== undefined && (
              <>
                {" "}
                <code>{reference.identifier}</code>
              </>
            )}
            {url !== undefined && reference.thread_id !== undefined && (
              <>
                {" "}
                <ThreadLink id={reference.thread_id}>#{reference.thread_id}</ThreadLink>
              </>
            )}
            {url === undefined && reference.url !== undefined && <> {reference.url}</>}
          </li>
        );
      })}
    </ul>
  );
}

// An answer as a message carries it, and an ask as its message carries it.
type AnswerRead = NonNullable<Message["answers"]>[number];
type Ask = NonNullable<Message["asks"]>[number];

// AnswerWords shows an answer's own words, plain text with its line breaks.
function AnswerWords({ text }: { text: string }) {
  return <p className="plain own-words">{text}</p>;
}

// answered says what an answer chose in the card's terms, after the message
// that carries it: the suggestions it picked, with notes when its words go
// beside them, or Other when its words go instead; the words follow beneath.
// On an ask without suggestions, the words follow alone.
function answered(answer: Pick<AnswerRead, "labels" | "text">, suggested: boolean): string {
  if (answer.labels !== undefined) {
    return `: ${quoted(answer.labels)}${answer.text === undefined ? "." : ", with notes"}`;
  }
  return suggested && answer.text !== undefined ? `: ${otherLabel}` : ":";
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

// focusedMessage gives the sequence of the message that holds focus, itself
// or within it, if one does.
export function focusedMessage(): number | undefined {
  const seq = document.activeElement?.closest<HTMLElement>("article.message")?.dataset.seq;
  return seq === undefined ? undefined : Number(seq);
}

function AskCard({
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
      id={`ask-${ask.number}`}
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

// One answer a message carries: which ask it answers, and what it chose in
// the card's terms, with its own words beneath. The ask, when the page holds
// it, says whether it suggested answers; an answer that picked one shows that
// it did.
function AnswerEvent({
  answer,
  find,
}: {
  answer: AnswerRead;
  find: (seq: number) => Message | undefined;
}) {
  const asked = find(answer.ask_seq)?.asks?.find((each) => each.number === answer.ask);
  const suggested = answer.labels !== undefined || (asked?.suggestions.length ?? 0) > 0;
  return (
    <>
      <p className="event">
        {answer.declined
          ? `Declined ask ${answer.ask}.`
          : `Answered ask ${answer.ask}${answered(answer, suggested)}`}
      </p>
      {answer.text !== undefined && <AnswerWords text={answer.text} />}
      {!answer.ask_live && (
        <p className="event">Ask {answer.ask} has since been revised or retracted.</p>
      )}
    </>
  );
}

// What a message does besides its text: replace or retract another, answer
// asks, withdraw asks, set the topic, settle the thread.
function Events({ message, context }: { message: Message; context: MessageContext }) {
  const replaces =
    message.replaces === undefined ? undefined : messageName(context.target.id, message.replaces);
  return (
    <>
      {replaces !== undefined && (
        <p className="event">
          {!carriesAPart(message) ? `Retracted ${replaces}.` : `Replaces ${replaces}.`}
        </p>
      )}
      {message.answers?.map((answer) => (
        <AnswerEvent key={answer.ask} answer={answer} find={context.find} />
      ))}
      {message.withdrawals?.map((withdrawal) => (
        <p key={withdrawal.ask} className="event">
          Withdrew ask {withdrawal.ask}: {withdrawal.reason}
        </p>
      ))}
      {message.topic !== undefined && <p className="event">Set the topic to “{message.topic}”.</p>}
      {message.settles === true && <p className="event settles">Settled the thread.</p>}
    </>
  );
}

// Which message's options menu is open, of the messages shown, so only one
// is open at a time.
export interface OpenMenu {
  open: number | undefined;
  set(update: (open: number | undefined) => number | undefined): void;
}

interface Option {
  label: string;
  disabled: boolean;
  // Whether it replaces the message, and so waits for an empty composer.
  replaces: boolean;
  // Why it must wait for something else, while it must.
  hint?: string | undefined;
  choose(): void;
}

// offersMarks says whether a message offers the marks made from it, Mark
// unread from here and Archive through here: while it is live and the
// archive mark has not reached it.
export const offersMarks = (message: Message, archivedThrough: number) =>
  message.live && message.seq > archivedThrough;

// optionsOf lists what the operator can do from a live message: mark the
// thread unread from it and archive through it, until the archive mark
// reaches it; change the answers it carries while any ask they answer is
// live and they are not already being changed; and edit any other message of
// theirs, which drops answers to asks since revised or retracted.
function optionsOf(message: Message, actions: MessageActions): Option[] {
  const held = actions.drafting || actions.loading;
  const changing = actions.staged?.kind === "answers" && actions.staged.replaces === message.seq;
  const answersLive = message.answers?.some((answer) => answer.ask_live) === true;
  const changeable = answersLive && mine(message) && !changing;
  const archiveHint = actions.archiveHint(message);
  return [
    ...(!offersMarks(message, actions.archivedThrough)
      ? []
      : [
          {
            label: "Mark unread from here",
            disabled: actions.markingHeld,
            replaces: false,
            choose: () => actions.markUnread(message),
          },
          {
            label: "Archive through here",
            disabled: actions.markingHeld || archiveHint !== undefined,
            replaces: false,
            hint: archiveHint,
            choose: () => actions.archiveThrough(message),
          },
        ]),
    ...(mine(message) && !answersLive
      ? [{ label: "Edit", disabled: held, replaces: true, choose: () => actions.edit(message) }]
      : []),
    ...(changeable
      ? [
          {
            label: "Change answer",
            disabled: held,
            replaces: true,
            choose: () => actions.changeAnswers(message),
          },
        ]
      : []),
  ];
}

// useReadAloud gives a message's Read aloud option where the browser can
// speak, which reads Stop while that message is being read, and whether the
// device could not read it.
function useReadAloud(
  message: Message,
  target: ThreadTarget,
): { options: Option[]; failed: boolean } {
  const speaking = useSpeaking();
  const failed = useSpeechFailed();
  if (!speechSupported()) {
    return { options: [], failed: false };
  }
  const key = messageName(target.id, message.seq);
  const options: Option[] = [
    speaking === key
      ? { label: "Stop", disabled: false, replaces: false, choose: stopSpeaking }
      : {
          label: "Read aloud",
          disabled: false,
          replaces: false,
          choose: () => speak(key, wordsOf(message)),
        },
  ];
  return { options, failed: failed === key };
}

// MessageOptions is a message's options menu, on a message that offers any,
// each option saying why it waits while it must.
function MessageOptions({
  message,
  options,
  drafting,
  menu,
}: {
  message: Message;
  options: Option[];
  // Whether the composer holds a draft, which options that replace the
  // message wait on.
  drafting: boolean;
  menu: OpenMenu;
}) {
  const id = useId();
  const { seq } = message;
  const { set } = menu;
  const waiting = drafting && options.some((option) => option.replaces);
  return (
    <OptionsMenu
      label={`Options for message ${seq}`}
      open={menu.open === seq}
      setOpen={(open) => set((current) => (open ? seq : current === seq ? undefined : current))}
      notes={
        <>
          {options.map(
            (option, index) =>
              option.hint !== undefined && (
                <p key={option.label} id={`${id}-hint-${index}`} className="hint">
                  {option.hint}
                </p>
              ),
          )}
          {waiting && (
            <p id={`${id}-hint`} className="hint">
              {replacementHint}
            </p>
          )}
        </>
      }
    >
      {options.map((option, index) => (
        <MenuItem
          key={option.label}
          disabled={option.disabled}
          describedBy={
            option.hint !== undefined
              ? `${id}-hint-${index}`
              : option.replaces && waiting
                ? `${id}-hint`
                : undefined
          }
          onChoose={option.choose}
        >
          {option.label}
        </MenuItem>
      ))}
    </OptionsMenu>
  );
}

// MessageReadMark says, in the head of a live message of the agent's,
// whether the operator had read it when the page first showed it: the closed
// envelope, accented, if not. It says nothing where the page does not know.
function MessageReadMark({ message, unread }: { message: Message; unread: boolean | undefined }) {
  if (!message.live || mine(message) || unread === undefined) {
    return null;
  }
  return unread ? (
    <Mark icon="unread" label="Unread" tone="accent" />
  ) : (
    <Mark icon="read" label="Read" />
  );
}

// AgentReadMark says, at the foot of a live message of the operator's,
// whether the agent has read it: the envelope, closed and in the accent color
// until it has, beside the word agent, muted either way. It says nothing where
// the page does not know how far the agent has read.
function AgentReadMark({
  message,
  agentRead,
}: {
  message: Message;
  agentRead: number | undefined;
}) {
  if (!message.live || !mine(message) || agentRead === undefined) {
    return null;
  }
  const unread = message.seq > agentRead;
  return (
    <p className={unread ? "agent-read unread" : "agent-read"}>
      <Mark
        icon={unread ? "unread" : "read"}
        label={unread ? "Unread by agent" : "Read by agent"}
        shown="agent"
      />
    </p>
  );
}

function MessageBody({
  message,
  context,
  unread,
  menu,
}: {
  message: Message;
  context: MessageContext;
  unread?: boolean | undefined;
  menu?: OpenMenu | undefined;
}) {
  const { actions, agentRead } = context;
  const failure = actions?.markFailure?.seq === message.seq ? actions.markFailure : undefined;
  const readAloud = useReadAloud(message, context.target);
  const files = useMessageFiles(message, context.target);
  // Whether the detail is open, which Copy follows. The list keeps each
  // message's place by its sequence, so a refresh keeps an opened detail
  // open.
  const [detailOpen, setDetailOpen] = useState(false);
  const copying = useCopy();
  const copyingLink = useCopy();
  const name = messageName(context.target.id, message.seq);
  // The message's address, which opens its thread at it.
  const link = new URL(threadHref(context.target.id, message.seq), window.location.origin).href;
  const markdown = markdownOf(message, detailOpen);
  const options: Option[] = [
    ...(actions !== undefined && message.live ? optionsOf(message, actions) : []),
    ...readAloud.options,
    {
      label: "Copy address",
      disabled: false,
      replaces: false,
      choose: () => copyingLink.copy(link),
    },
  ];
  return (
    <>
      <div className="message-head">
        <p>
          <MessageReadMark message={message} unread={unread} />{" "}
          <span className="author">{authorName(message.author)}</span>
          {/* The operator's program wrote it, with one of their API keys. */}
          {message.method === "api_key" && (
            <span title="Written by a program with one of your API keys"> by program</span>
          )}{" "}
          · <Time value={message.created_at} /> · {name}
          {actions !== undefined && message.seq <= actions.archivedThrough && (
            <>
              {" "}
              <Mark icon="archive" label="Archived" />
            </>
          )}
        </p>
        {(markdown !== undefined || (menu !== undefined && options.length > 0)) && (
          <div className="head-controls">
            {markdown !== undefined && (
              <CopyButton label={`Copy message ${message.seq}`} copying={copying} text={markdown} />
            )}
            {menu !== undefined && options.length > 0 && (
              <MessageOptions
                message={message}
                options={options}
                drafting={actions?.drafting === true}
                menu={menu}
              />
            )}
          </div>
        )}
      </div>
      {failure !== undefined && (
        <div className="notice danger" role="alert">
          <p>
            {failure.action} failed: {describeFailure(failure.failure)}
          </p>
        </div>
      )}
      {readAloud.failed && <Status>This device could not read this message aloud.</Status>}
      {copying.outcome === "refused" && (
        <Status>This browser refused to copy this message: select it to copy it by hand.</Status>
      )}
      {copyingLink.outcome === "copied" && <Status>Copied the address of {name}.</Status>}
      {copyingLink.outcome === "refused" && (
        <Status>
          This browser refused to copy the address of {name}: it is {link}
        </Status>
      )}
      {message.seq === 1 && <p className="event">Started this thread.</p>}
      <Events message={message} context={context} />
      {message.text !== undefined && <Markdown text={message.text} files={files.links} />}
      {message.detail !== undefined && (
        <MessageDetail
          seq={message.seq}
          detail={message.detail}
          files={files.links}
          open={detailOpen}
          setOpen={setDetailOpen}
        />
      )}
      {message.references !== undefined && <References references={message.references} />}
      <MessageCodeLinks
        pullRequests={message.pull_requests}
        branches={message.branches}
        origin={context.origin}
      />
      {files.list}
      {message.asks?.map((ask) => (
        <AskCard key={ask.number} message={message} ask={ask} context={context} />
      ))}
      <AgentReadMark message={message} agentRead={agentRead} />
    </>
  );
}

export function MessageView({
  message,
  context,
  unread,
  menu,
}: {
  message: Message;
  context: MessageContext;
  // Whether the message was unread when the page showed it.
  unread?: boolean | undefined;
  menu?: OpenMenu | undefined;
}) {
  const label = `Message ${message.seq} by ${authorName(message.author)}`;
  const name = (seq: number) => messageName(context.target.id, seq);
  // The message the page's address names is marked as its target, and takes
  // focus from script as the page opens at it, replaced or not.
  const addressed = context.addressed === message.seq;
  const current = addressed ? "location" : undefined;
  if (!message.live) {
    // A replacement carrying nothing retracts the message.
    const replacement =
      message.replaced_by === undefined ? undefined : context.find(message.replaced_by);
    const retracted = replacement !== undefined && !carriesAPart(replacement);
    return (
      <article
        id={`message-${message.seq}`}
        data-seq={message.seq}
        tabIndex={addressed ? -1 : undefined}
        className="message replaced"
        aria-label={label}
        aria-current={current}
      >
        <details>
          <summary>
            {name(message.seq)} by {authorName(message.author)}
            {message.replaced_by !== undefined && (
              <>
                , {retracted ? "retracted in" : "replaced by"} {name(message.replaced_by)}
              </>
            )}
            {context.actions !== undefined && message.seq <= context.actions.archivedThrough && (
              <>
                {" "}
                <Mark icon="archive" label="Archived" />
              </>
            )}
          </summary>
          <MessageBody message={message} context={{ ...context, actions: undefined }} menu={menu} />
        </details>
      </article>
    );
  }
  // A live message takes focus from script, as the jump to unread moves it.
  return (
    <article
      id={`message-${message.seq}`}
      data-seq={message.seq}
      tabIndex={-1}
      className={unread ? "message unread" : "message"}
      aria-label={label}
      aria-current={current}
    >
      <MessageBody message={message} context={context} unread={unread} menu={menu} />
    </article>
  );
}

// ArchivedDivider is the quiet rule after the last message the operator
// archived, setting the messages after it apart. Its words are its name, so
// a screen reader says them once.
function ArchivedDivider() {
  const label = "Archived through here";
  return (
    <div role="separator" aria-label={label} className="archived-divider">
      <span aria-hidden="true">{label}</span>
    </div>
  );
}

// MessageList lists messages in order, marking unread those the page counts
// unread. Each live message has its options menu, one open at a time. The
// archived divider leads the first message after the archive mark, where the
// page divides the two. Each message ends with an empty marker, after any
// folded part of it, which the page watches to know the message was seen
// (endOf).
export function MessageList({
  messages,
  unread,
  context,
  firstAfterArchived,
  endOf,
}: {
  messages: Message[];
  unread: ReadonlySet<number>;
  context: MessageContext;
  firstAfterArchived?: number | undefined;
  endOf?: ((seq: number) => RefCallback<HTMLElement>) | undefined;
}) {
  const [open, setOpen] = useState<number>();
  const menu: OpenMenu = { open, set: setOpen };
  // Leaving the thread stops reading aloud.
  useEffect(() => stopSpeaking, []);
  return (
    <ol className="messages">
      {messages.map((message) => (
        <li key={message.seq}>
          {message.seq === firstAfterArchived && <ArchivedDivider />}
          <MessageView
            message={message}
            context={context}
            unread={unread.has(message.seq)}
            menu={menu}
          />
          {endOf !== undefined && (
            <div className="message-end" aria-hidden="true" ref={endOf(message.seq)} />
          )}
        </li>
      ))}
    </ol>
  );
}
