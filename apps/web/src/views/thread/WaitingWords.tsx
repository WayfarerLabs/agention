import {
  type AnswerDraft,
  maxAnswers,
  type ThreadDraft,
  type WaitingWords as Waiting,
} from "@wayfarerlabs/agention-api";
import { useId, useState } from "react";
import type { DraftHolder } from "../../drafts/holder.ts";
import type { OpenAsk } from "./thread-at.ts";
import { withAnswer } from "./writer.ts";

// Words that wait: what the operator wrote for an ask or a message that
// changed since, which showing the messages that changed it kept rather than
// dropped. Each says what it was written for, and the operator moves it to an
// open ask, puts it in the reply, or removes it. Send waits while any does.

// joined puts words after what a box holds, a blank line apart.
const joined = (holds: string, words: string) =>
  holds.trim() === "" ? words : `${holds}\n\n${words}`;

const without = (draft: ThreadDraft, index: number): Waiting[] =>
  draft.waiting.filter((_, at) => at !== index);

// stagedOn gives the answer staged on an ask's card, if any.
const stagedOn = (draft: ThreadDraft, ask: number) =>
  draft.staged?.kind === "answers"
    ? draft.staged.answers.find((each) => each.ask === ask)
    : undefined;

// moveToAsk moves waiting words onto an open ask's card, after any words it
// holds: notes beside its picks, or its answer. A card that takes no words,
// as one declined or one an edit holds, leaves them waiting.
export function moveToAsk(draft: ThreadDraft, index: number, to: OpenAsk): ThreadDraft {
  const waiting = draft.waiting[index];
  const answer: AnswerDraft = stagedOn(draft, to.ask)?.answer ?? {
    picks: [],
    other: false,
    words: "",
    declined: false,
  };
  if (waiting === undefined || answer.declined) {
    return draft;
  }
  const words = joined(answer.words, waiting.words);
  const staged = withAnswer(draft.staged, { ...to, answer: { ...answer, words } });
  if (staged === draft.staged) {
    return draft;
  }
  return { ...draft, staged, waiting: without(draft, index) };
}

// putInReply moves waiting words into the composer's boxes, after what they
// hold, opening Details for a detail.
export function putInReply(draft: ThreadDraft, index: number): ThreadDraft {
  const waiting = draft.waiting[index];
  if (waiting === undefined) {
    return draft;
  }
  return {
    ...draft,
    text: joined(draft.text, waiting.words),
    ...(waiting.detail === undefined
      ? {}
      : { detail: joined(draft.detail, waiting.detail), details_open: true }),
    waiting: without(draft, index),
  };
}

// waitingKey names words that wait by all they hold.
const waitingKey = (each: Waiting) =>
  JSON.stringify([each.seq, each.ask ?? null, each.words, each.detail ?? null]);

// entryKeys names each entry of words that wait by what it holds, two that
// hold the same told apart by their order.
function entryKeys(waiting: readonly Waiting[]): string[] {
  const seen = new Map<string, number>();
  return waiting.map((each) => {
    const key = waitingKey(each);
    const times = seen.get(key) ?? 0;
    seen.set(key, times + 1);
    return `${key}#${times}`;
  });
}

export function WaitingWords({
  draft,
  holder,
  thread,
  asks,
}: {
  draft: ThreadDraft;
  holder: DraftHolder<ThreadDraft>;
  thread: number;
  asks: readonly OpenAsk[];
}) {
  const id = useId();
  if (draft.waiting.length === 0) {
    return null;
  }
  // A change or an edit holds the asks' cards, and so does a full message.
  const { staged } = draft;
  const held =
    staged !== undefined &&
    (staged.kind === "edit" ||
      staged.replaces !== undefined ||
      staged.answers.length >= maxAnswers);
  // A declined card takes no words.
  const movable = (to: OpenAsk) =>
    stagedOn(draft, to.ask)?.answer.declined !== true &&
    (!held ||
      (staged?.kind === "answers" &&
        staged.replaces === undefined &&
        staged.answers.some((each) => each.ask === to.ask)));
  const targets = asks.filter(movable);
  // Each entry acts on the words it shows, wherever they stand in the draft
  // by the time it acts.
  const keys = entryKeys(draft.waiting);
  const at = (current: ThreadDraft, key: string) => entryKeys(current.waiting).indexOf(key);
  return (
    <section className="waiting" aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>Words waiting for you to place them</h3>
      <ul>
        {draft.waiting.map((waiting, index) => {
          const key = keys[index] ?? "";
          return (
            <WaitingEntry
              key={key}
              waiting={waiting}
              thread={thread}
              targets={waiting.ask === undefined ? [] : targets}
              move={(to) => holder.change((current) => moveToAsk(current, at(current, key), to))}
              put={() => holder.change((current) => putInReply(current, at(current, key)))}
              remove={() =>
                holder.change((current) => ({
                  ...current,
                  waiting: without(current, at(current, key)),
                }))
              }
            />
          );
        })}
      </ul>
    </section>
  );
}

function WaitingEntry({
  waiting,
  thread,
  targets,
  move,
  put,
  remove,
}: {
  waiting: Waiting;
  thread: number;
  targets: readonly OpenAsk[];
  move: (to: OpenAsk) => void;
  put: () => void;
  remove: () => void;
}) {
  const id = useId();
  // The ask chosen to move the words to, by number, or the first.
  const [chosen, setChosen] = useState<number>();
  const target = targets.find((each) => each.ask === chosen) ?? targets[0];
  const written =
    waiting.ask === undefined
      ? `For message #${thread}.${waiting.seq}, since replaced`
      : `For ask ${waiting.ask}, on message #${thread}.${waiting.seq}, since changed`;
  return (
    <li>
      <p id={`${id}-for`}>{written}</p>
      <blockquote className="waiting-words">
        <p>{waiting.words}</p>
        {waiting.detail !== undefined && <p>{waiting.detail}</p>}
      </blockquote>
      <div className="actions">
        {targets.length > 0 && target !== undefined && (
          <>
            <label htmlFor={`${id}-ask`} className="visually-hidden">
              Ask to move these words to
            </label>
            <select
              id={`${id}-ask`}
              value={target.ask}
              onChange={(event) => setChosen(Number(event.target.value))}
            >
              {targets.map((each) => (
                <option key={each.ask} value={each.ask}>
                  Ask {each.ask}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="secondary"
              aria-describedby={`${id}-for`}
              onClick={() => move(target)}
            >
              Move to ask
            </button>
          </>
        )}
        <button type="button" className="secondary" aria-describedby={`${id}-for`} onClick={put}>
          Put in reply
        </button>
        <button type="button" className="secondary" aria-describedby={`${id}-for`} onClick={remove}>
          Remove
        </button>
      </div>
    </li>
  );
}
