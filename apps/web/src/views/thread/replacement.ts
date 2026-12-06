import {
  isEmptyThreadDraft,
  type Message,
  type ThreadDraft,
  type ThreadGetResult,
} from "@wayfarerlabs/agention-api";
import { type SetStateAction, useCallback, useRef } from "react";
import { query, request, threadPath } from "../../api.ts";
import type { DraftFiles } from "../../attach/attach.ts";
import { useAction } from "../../data.ts";
import type { DraftState } from "../../drafts/draft-state.ts";
import type { DraftHolder } from "../../drafts/holder.ts";
import type { Place } from "./loading.ts";
import { liveAtPoint } from "./thread-at.ts";
import {
  keptParts,
  linksLeft,
  loadedFrom,
  type Staged,
  type StagedAnswer,
  staleChange,
  type ThreadTarget,
} from "./writer.ts";

// useDraftPart gives a setter of one part of the draft, as a state's setter
// is, which changes nothing when the part stays as it is.
export function useDraftPart<K extends "text" | "detail" | "details_open" | "settles">(
  holder: DraftHolder<ThreadDraft>,
  part: K,
): (value: SetStateAction<ThreadDraft[K]>) => void {
  return useCallback(
    (value: SetStateAction<ThreadDraft[K]>) =>
      holder.change((current) => {
        const next =
          typeof value === "function"
            ? (value as (previous: ThreadDraft[K]) => ThreadDraft[K])(current[part])
            : value;
        return next === current[part] ? current : { ...current, [part]: next };
      }),
    [holder, part],
  );
}

// useStaged gives a setter for the draft's staged change, edit, or answers.
export function useStaged(
  holder: DraftHolder<ThreadDraft>,
): (value: SetStateAction<Staged | undefined>) => void {
  return useCallback(
    (value: SetStateAction<Staged | undefined>) =>
      holder.change((current) => {
        const next = typeof value === "function" ? value(current.staged) : value;
        if (next === current.staged) {
          return current;
        }
        const { staged: _, ...rest } = current;
        return next === undefined ? rest : { ...rest, staged: next };
      }),
    [holder],
  );
}

// A change or an edit is a whole message, so it starts only from an empty
// composer, with Settle the thread unchecked, no pull request or branch
// named, and no words waiting, loading the text, detail, files, pull
// requests, and branches of the message it replaces, before anything is
// staged, and stages the references it carries again unchanged. A change
// also needs the asks its message answered, from the page or from the
// server; a message that fails to load stages nothing, and one that loads
// after the composer came to hold something meanwhile, as a draft loaded
// from another device brings, stages nothing either, so it never overwrites
// it. composing judges a draft, with the uploads the page holds, which join
// it once they finish.
export function useReplacementStaging({
  target,
  lastSeq,
  draft,
  files,
  messages,
  holdPoint,
  focusOn,
}: {
  target: ThreadTarget;
  lastSeq: number;
  draft: DraftState<ThreadDraft> & { holder: DraftHolder<ThreadDraft> };
  files: DraftFiles;
  messages: Message[];
  holdPoint: number | undefined;
  focusOn: (place: Place) => void;
}) {
  const { holder } = draft;
  const setText = useDraftPart(holder, "text");
  const setDetail = useDraftPart(holder, "detail");
  const setDetailsShown = useDraftPart(holder, "details_open");
  const setSettles = useDraftPart(holder, "settles");
  const setStaged = useStaged(holder);
  const composing = (current: ThreadDraft, uploads: number) =>
    !isEmptyThreadDraft(current) || uploads > 0;
  const drafting = composing(draft.draft, files.files.length);
  // The messages and uploads as the page last rendered, for a judgement after
  // a wait that a refresh can end; a refresh can still land one render too
  // late to count.
  const shownNow = useRef(messages);
  shownNow.current = messages;
  const pointNow = useRef(holdPoint);
  pointNow.current = holdPoint;
  const uploadsNow = useRef(files.files.length);
  uploadsNow.current = files.files.length;
  const loading = useAction();

  const find = (seq: number) => messages.find((message) => message.seq === seq);

  const messagesAt = async (seqs: number[]): Promise<Message[] | undefined> => {
    const onPage = seqs.flatMap((seq) => find(seq) ?? []);
    const missing = seqs.filter((seq) => find(seq) === undefined);
    if (missing.length === 0) {
      return onPage;
    }
    const fetched = await loading.run(() =>
      Promise.all(
        missing.map(async (seq) => {
          const answer = await request<ThreadGetResult>(
            "GET",
            `${threadPath(target.id)}${query({ after: seq - 1, limit: 1 })}`,
          );
          const [message] = answer.messages;
          if (message?.seq !== seq) {
            throw new Error(`message #${seq} is not in this thread`);
          }
          return message;
        }),
      ),
    );
    // Read now, alone; as at the point, any later replacement is not yet.
    const point = pointNow.current;
    return fetched === undefined
      ? undefined
      : [
          ...onPage,
          ...fetched.map((message) =>
            point === undefined ? message : liveAtPoint(message, point),
          ),
        ];
  };

  const replace = (message: Message, staging: Staged) => {
    setText(message.text ?? "");
    setDetail(message.detail ?? "");
    if (message.detail !== undefined) {
      setDetailsShown(true);
    }
    // It settles again only while the message is the thread's latest, so the
    // Settled thread stays so; an older settling message's replacement would
    // otherwise settle the thread over a later reply.
    setSettles(message.settles === true && message.seq === lastSeq);
    files.keep(message);
    holder.change((current) => ({
      ...current,
      pull_requests: message.pull_requests ?? [],
      branches: message.branches ?? [],
    }));
    setStaged(loadedFrom(message, staging));
  };

  // changeAnswers turns the card of every live ask a message answered back
  // into choices with its answers loaded, and moves focus to the first.
  const changeAnswers = async (message: Message) => {
    // An answer to an ask its requester since revised or retracted goes with
    // the message; the change answers again the rest.
    const answers = (message.answers ?? []).filter((answer) => answer.ask_live);
    const dropped = (message.answers ?? [])
      .filter((answer) => !answer.ask_live)
      .map((answer) => answer.ask);
    const asking = await messagesAt([...new Set(answers.map((answer) => answer.ask_seq))]);
    if (asking === undefined || composing(holder.snapshot().draft, uploadsNow.current)) {
      return;
    }
    const staging = answers.flatMap((answer): StagedAnswer[] => {
      const ask = asking
        .find((each) => each.seq === answer.ask_seq)
        ?.asks?.find((each) => each.number === answer.ask);
      if (ask === undefined) {
        return [];
      }
      const labels = ask.suggestions.map((suggestion) => suggestion.label);
      return [
        {
          ask: answer.ask,
          seq: answer.ask_seq,
          labels,
          answer: {
            picks: answer.picks ?? [],
            // Words beside picks are notes; without them, they are Other's.
            other: labels.length > 0 && answer.picks === undefined && answer.text !== undefined,
            words: answer.text ?? "",
            declined: answer.declined,
          },
        },
      ];
    });
    if (staging.length === 0) {
      return;
    }
    // What the page learned while the asks loaded, as the page refreshed, a
    // stale write missed it or the asks arrived, judges the change as it
    // would one staged then: a message that replaced this one drops it, and
    // one that revised an ask drops its answer. A message no longer live was
    // replaced, by a message the page may not hold, since a page shows only
    // part of the thread, so it counts as replaced too.
    const change: Staged = {
      kind: "answers",
      answers: staging,
      replaces: message.seq,
      kept: keptParts(message),
      ...(dropped.length === 0 ? {} : { dropped }),
    };
    const learned = [...shownNow.current, ...asking];
    const judged = staleChange(change, [
      ...learned,
      ...learned.filter((each) => !each.live).map((each) => ({ replaces: each.seq })),
    ]);
    const left = judged === undefined ? change : judged.left;
    if (left === undefined) {
      return;
    }
    replace(message, left);
    // With no live ask left, the change is an edit of the message's text.
    const cards = left.kind === "answers" ? left.answers : [];
    const [first] = cards;
    if (first === undefined) {
      return;
    }
    focusOn({ seq: first.seq, ask: first.ask });
  };

  // unstage drops what is staged; a change or an edit takes the text,
  // detail, settling, pull requests, and branches it loaded with it, as the
  // files it kept, and folds the Details box. Files, pull requests, and
  // branches added meanwhile stay (linksLeft).
  const unstage = () => {
    if (draft.draft.staged?.replaces !== undefined) {
      setText("");
      setDetail("");
      setDetailsShown(false);
      setSettles(false);
      holder.change((current) => ({ ...current, ...linksLeft(current) }));
    }
    setStaged(undefined);
  };

  return {
    drafting,
    loading,
    changeAnswers: (message: Message) => void changeAnswers(message),
    edit: (message: Message) =>
      replace(message, { kind: "edit", replaces: message.seq, kept: keptParts(message) }),
    unstage,
  };
}
