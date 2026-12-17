import {
  type AnswerDraft,
  type Attachment,
  type BranchLink,
  codePointLength,
  type DraftStanding,
  type KeptParts,
  linkKey,
  type Message,
  maxMessageDetail,
  maxMessageText,
  namesAny,
  type PullRequestLink,
  type Staged,
  type StagedAnswer,
  type ThreadDraft,
  type WaitingWords,
  type WebMessageSendRequest,
  type WebWriteResult,
} from "@wayfarerlabs/agention-api";
import { useCallback, useRef, useState } from "react";
import { ApiFailure, describeFailure, request, threadPath } from "../../api.ts";
import { newRequestId, useUnauthenticatedCheck } from "../../data.ts";
import { sentWords } from "../../drafts/device.ts";
import { spentRefusal } from "../../drafts/sync.ts";
import { useSession } from "../../session.tsx";

// A thread, by its number, with its session's names, which its uploads go
// to.
export interface ThreadTarget {
  id: number;
  agent: string;
  session: string;
}

// What the operator stages besides the composer's text, as the draft keeps
// it (packages/api drafts.ts): answers written on asks' cards, each an
// AnswerDraft (the suggested answers picked, whether Other is checked
// instead, the words in its Notes field, and whether it declines), which
// change the answers of an earlier message when they replace it; or an edit of
// one of the operator's own messages. Beside picks the words are notes; with
// Other, or on an ask without suggested answers, they are the whole answer.
// On an ask with suggested answers, words with nothing chosen keep the answer
// staged but incomplete until something is chosen or they are cleared.
// Declining keeps the rest, so undoing it brings the choices back as they
// were. A replacement is a whole message, so a change or an edit loads the
// message's text, detail, files, pull requests, and branches into the
// composer, and carries its references, which the composer has no box for,
// again unchanged (KeptParts).
export type {
  AnswerDraft,
  KeptParts,
  Staged,
  StagedAnswer,
  StagedAnswers,
  StagedEdit,
} from "@wayfarerlabs/agention-api";

// keptParts takes them from the message a change or an edit replaces.
export function keptParts({ references }: Message): KeptParts {
  return references === undefined ? {} : { references };
}

// loadedFrom records, on a replacement staged from a message, the pull
// requests and branches it loads from it into the draft's lists.
export function loadedFrom(message: Message, staging: Staged): Staged {
  const pullRequests = (message.pull_requests ?? []).map(({ repo, number }) => ({
    repo,
    number,
  }));
  const branches = (message.branches ?? []).map(({ repo, branch }) => ({ repo, branch }));
  return pullRequests.length === 0 && branches.length === 0
    ? staging
    : { ...staging, loaded: { pull_requests: pullRequests, branches } };
}

export const blank = (text: string) => text.trim() === "";

// wordsNeeded says whether a staged answer needs words, being them whole:
// while Other is checked, or on an ask without suggested answers. Beside
// picks alone they are optional notes.
const wordsNeeded = ({ answer, labels }: StagedAnswer) => answer.other || labels.length === 0;

// holdsAnswer says whether a draft holds anything of an answer: a decline,
// something chosen, or words. A new answer that holds nothing stages nothing.
export function holdsAnswer(answer: AnswerDraft): boolean {
  return answer.declined || answer.picks.length > 0 || answer.other || answer.words !== "";
}

// wordsMissing says whether a staged answer, new or changed, cannot be sent
// for want of words: they are needed, and are blank.
export function wordsMissing(staged: StagedAnswer): boolean {
  return !staged.answer.declined && wordsNeeded(staged) && sentWords(staged) === undefined;
}

// complete says whether a staged answer can be sent: it is a decline, or has
// words where they are needed and else picks.
function complete(staged: StagedAnswer): boolean {
  return (
    staged.answer.declined ||
    (wordsNeeded(staged) ? sentWords(staged) !== undefined : staged.answer.picks.length > 0)
  );
}

// The pull requests and branches a draft's message names, as the draft keeps
// them.
export interface CodeLinks {
  pull_requests: PullRequestLink[];
  branches: BranchLink[];
}

// What the operator writes in the composer: the message's text, a summary,
// and its detail, which the thread shows folded under the text; the files it
// carries, once each is ready to send; the pull requests and branches it
// names; and whether it settles the thread.
export interface Draft extends CodeLinks {
  text: string;
  detail: string;
  attachments: Attachment[];
  settles: boolean;
}

// Why each of the composer's boxes, and its settling, cannot be sent as it
// stands, if it cannot.
interface DraftProblems {
  text?: string;
  detail?: string;
  settles?: string;
}

const count = (value: number) => value.toLocaleString("en");

// overBy says how far text is over a bound, counted in code points as the
// server counts it, or undefined when it is within it.
function overBy(text: string, max: number): string | undefined {
  const length = codePointLength(text);
  return length > max
    ? `${count(length)} characters, ${count(length - max)} over the ${count(max)}`
    : undefined;
}

// draftProblems says why a draft cannot be sent: a box over its bound, detail
// without text, which it goes under, or settling without text, which says
// why. Neither box cuts what is typed or pasted into it, so the operator sees
// what is over and moves it; the message box, a summary, says where the rest
// belongs. Whether asks are left open is the server's to say, since what this
// message answers or declines counts.
export function draftProblems({
  text,
  detail,
  settles = false,
}: Pick<Draft, "text" | "detail"> & Partial<Pick<Draft, "settles">>): DraftProblems {
  const textOver = overBy(text, maxMessageText);
  const detailOver = overBy(detail, maxMessageDetail);
  return {
    ...(settles && blank(text) ? { settles: "Say in the message why the thread is settled." } : {}),
    ...(textOver === undefined
      ? {}
      : {
          text: `${textOver} a message holds: keep it to a summary, and put the rest in Details.`,
        }),
    ...(detailOver !== undefined
      ? { detail: `${detailOver} Details hold.` }
      : !blank(detail) && blank(text)
        ? { detail: "Details go under a message: write one above." }
        : {}),
  };
}

// linksLeft gives a draft's pull requests and branches as removing or ending
// its staged replacement leaves them: those the replacement loaded go,
// matched by identity (linkKey), and those the operator added stay, as files
// do.
export function linksLeft({ pull_requests, branches, staged }: ThreadDraft): CodeLinks {
  const loaded = new Set(
    [...(staged?.loaded?.pull_requests ?? []), ...(staged?.loaded?.branches ?? [])].map(linkKey),
  );
  return {
    pull_requests: pull_requests.filter((each) => !loaded.has(linkKey(each))),
    branches: branches.filter((each) => !loaded.has(linkKey(each))),
  };
}

// sendable says whether the composer holds something complete to send, each
// box within its bound: answers, each complete, with text, files, pull
// requests or branches or without; or any of those alone. An edit replaces a
// message, so it needs one of them: the page never sends a bare withdrawal.
export function sendable(draft: Draft, staged: Staged | undefined): boolean {
  const problems = draftProblems(draft);
  if (
    problems.text !== undefined ||
    problems.detail !== undefined ||
    problems.settles !== undefined
  ) {
    return false;
  }
  if (staged?.kind === "answers") {
    return staged.answers.length > 0 && staged.answers.every(complete);
  }
  return !blank(draft.text) || draft.attachments.length > 0 || namesAny(draft);
}

// withAnswer stages the answer on one ask's card, beside the others staged.
export function withAnswer(staged: Staged | undefined, answer: StagedAnswer): Staged | undefined {
  if (staged?.kind === "edit") {
    return staged;
  }
  const others = (staged?.answers ?? []).filter((each) => each.ask !== answer.ask);
  return {
    ...staged,
    kind: "answers",
    answers: [...others, answer].sort((a, b) => a.ask - b.ask),
  };
}

// withoutAnswer drops the answer on one ask's card, and with the last answer
// what is staged.
export function withoutAnswer(staged: Staged | undefined, ask: number): Staged | undefined {
  if (staged?.kind !== "answers") {
    return staged;
  }
  const answers = staged.answers.filter((each) => each.ask !== ask);
  return answers.length === 0 ? undefined : { ...staged, answers };
}

// ForDraft gives the revision of the draft a write is sent from, which the
// write ends, for the write's request id, which the draft it ends keeps
// (DraftHolder.forSend).
type ForDraft = (requestId: string) => Promise<number>;

// What a write says, without the fields the writer adds.
export type WriteContent = Omit<
  WebMessageSendRequest,
  "request_id" | "seen_through" | "read_through" | "draft_revision"
>;

function answerOf(staged: StagedAnswer): NonNullable<WriteContent["answers"]>[number] {
  const { answer } = staged;
  if (answer.declined) {
    return { ask: staged.ask, declined: true };
  }
  const words = sentWords(staged);
  return {
    ask: staged.ask,
    ...(answer.picks.length === 0 ? {} : { picks: answer.picks }),
    ...(words === undefined ? {} : { text: words }),
  };
}

// contentOf builds the message the composer sends: its text, its detail, its
// files, and its pull requests and branches, each when it has any, whether it
// settles the thread, and what is staged. A replacement is a whole message,
// so an edit carries the text, detail, files, pull requests, and branches it
// keeps again, and settles again while the toggle it loaded stays on, and a
// change of answers the same, if any, and every answer; both carry the
// references, which the composer has no box for, again.
export function contentOf(
  { text, detail, attachments, pull_requests, branches, settles }: Draft,
  staged: Staged | undefined,
): WriteContent {
  const written = {
    ...(blank(text) ? {} : { text }),
    ...(blank(detail) ? {} : { detail }),
    ...(attachments.length === 0 ? {} : { attachments }),
    ...(pull_requests.length === 0 ? {} : { pull_requests }),
    ...(branches.length === 0 ? {} : { branches }),
    ...(settles ? { settles: true as const } : {}),
  };
  if (staged === undefined) {
    return written;
  }
  if (staged.kind === "edit") {
    return { ...written, ...staged.kept, replaces: staged.replaces };
  }
  return {
    ...written,
    ...staged.kept,
    answers: staged.answers.map(answerOf),
    ...(staged.replaces === undefined ? {} : { replaces: staged.replaces }),
  };
}

// failureAt says why a write failed when the server's refusal names a field
// at or within the given one.
export function failureAt(failure: unknown, field: string): string | undefined {
  return failure instanceof ApiFailure &&
    (failure.field === field || failure.field?.startsWith(`${field}.`) === true)
    ? describeFailure(failure)
    : undefined;
}

// wordsRefusedAt gives the place, among the answers sent, of the answer whose
// own words the server refused, which show at their field on the ask's card,
// or undefined when it refused none.
export function wordsRefusedAt(failure: unknown): number | undefined {
  const refused =
    failure instanceof ApiFailure ? /^answers\.(\d+)\.text$/.exec(failure.field ?? "") : null;
  return refused === null ? undefined : Number(refused[1]);
}

// wordsRefused says whether the server refused the own words of an answer.
export const wordsRefused = (failure: unknown): boolean => wordsRefusedAt(failure) !== undefined;

// wordsFailure says why the server refused the own words of the answer to an
// ask, as staged when it was sent: the refusal names that answer by its place
// among those sent.
export function wordsFailure(
  failure: unknown,
  staged: Staged | undefined,
  ask: number,
): string | undefined {
  const index =
    staged?.kind === "answers" ? staged.answers.findIndex((each) => each.ask === ask) : -1;
  return index < 0 ? undefined : failureAt(failure, `answers.${index}.text`);
}

// What messages that landed changed of what is staged, so the page can say
// so: a change or an edit that ends, because the message it replaces was
// replaced, or an answer that goes, because its ask was revised, withdrawn
// or answered; for a change of answers, an answer that stays with the
// message being changed, its ask since revised or retracted. words says
// whether words the operator wrote moved to wait for them to place them, and
// links whether an ending replacement takes pull requests and branches it
// loaded out of the draft's lists.
export type StagedChange =
  | { kind: "edit" | "change"; replaces: number; words: boolean; links: boolean }
  | {
      kind: "ask";
      ask: number;
      how: "revised" | "withdrawn" | "answered";
      of: "answers" | "change";
      words: boolean;
    };

// A message that landed, as far as judging what is staged needs it.
export type Landed = Pick<WriteContent, "replaces" | "answers" | "withdrawals">;

// loadsLinks says whether a replacement loaded pull requests or branches,
// which leave the draft with it (linksLeft).
const loadsLinks = (staged: Staged) =>
  (staged.loaded?.pull_requests.length ?? 0) + (staged.loaded?.branches.length ?? 0) > 0;

// waitingFor gives an answer's words as words that wait for its ask, unless
// they are blank.
const waitingFor = (each: StagedAnswer): WaitingWords[] =>
  blank(each.answer.words) ? [] : [{ seq: each.seq, ask: each.ask, words: each.answer.words }];

// staleChange says how messages that landed, those after the point the
// page showed or the one a write just wrote, change what is staged, and what
// of it can still be sent. A new answer goes when its ask was revised,
// withdrawn or answered, and the rest stay. A replacement goes whole when the
// message it replaces was replaced; a change of answers drops only the
// answers whose asks were revised or retracted, by replacing their message,
// which go with the message it changes. A withdrawal needs an open ask, so it
// never reaches an answered one and changes no change of answers. Words
// written in what goes are kept to wait (waiting), never dropped; the words
// a replacement loaded into the composer's boxes are the page's to keep
// (draftAfter).
export function staleChange(
  staged: Staged | undefined,
  landed: readonly Landed[],
): { changes: StagedChange[]; left: Staged | undefined; waiting: WaitingWords[] } | undefined {
  if (staged === undefined) {
    return undefined;
  }
  const replaced = (seq: number) => landed.some((message) => message.replaces === seq);
  if (staged.kind === "edit") {
    return replaced(staged.replaces)
      ? {
          changes: [
            { kind: "edit", replaces: staged.replaces, words: false, links: loadsLinks(staged) },
          ],
          left: undefined,
          waiting: [],
        }
      : undefined;
  }
  if (staged.replaces !== undefined) {
    if (replaced(staged.replaces)) {
      const waiting = staged.answers.flatMap(waitingFor);
      return {
        changes: [
          {
            kind: "change",
            replaces: staged.replaces,
            words: waiting.length > 0,
            links: loadsLinks(staged),
          },
        ],
        left: undefined,
        waiting,
      };
    }
    // An answer to an ask revised or retracted meanwhile goes with the
    // message being changed; the change answers again the rest.
    const gone = staged.answers.filter((each) => replaced(each.seq));
    if (gone.length === 0) {
      return undefined;
    }
    const answers = staged.answers.filter((each) => !replaced(each.seq));
    return {
      changes: gone.map((each) => ({
        kind: "ask",
        ask: each.ask,
        how: "revised",
        of: "change",
        words: waitingFor(each).length > 0,
      })),
      // With no live ask left to answer again, the change is an edit of the
      // message's text.
      left:
        answers.length === 0
          ? {
              kind: "edit",
              replaces: staged.replaces,
              kept: staged.kept ?? {},
              ...(staged.loaded === undefined ? {} : { loaded: staged.loaded }),
            }
          : {
              ...staged,
              answers,
              dropped: [...(staged.dropped ?? []), ...gone.map((each) => each.ask)].sort(
                (a, b) => a - b,
              ),
            },
      waiting: gone.flatMap(waitingFor),
    };
  }
  const answered = (ask: number) =>
    landed.some((message) => message.answers?.some((each) => each.ask === ask) === true);
  const withdrawn = (ask: number) =>
    landed.some((message) => message.withdrawals?.some((each) => each.ask === ask) === true);
  // An open ask closes when it is withdrawn or answered, or when its message
  // is replaced, by asks that revise it. One a replacement of its message
  // withdraws by name reads as withdrawn, not revised.
  const how = (each: StagedAnswer): "revised" | "withdrawn" | "answered" | undefined =>
    withdrawn(each.ask)
      ? "withdrawn"
      : answered(each.ask)
        ? "answered"
        : replaced(each.seq)
          ? "revised"
          : undefined;
  const gone = staged.answers.filter((each) => how(each) !== undefined);
  if (gone.length === 0) {
    return undefined;
  }
  const answers = staged.answers.filter((each) => how(each) === undefined);
  return {
    changes: gone.map((each) => ({
      kind: "ask",
      ask: each.ask,
      how: how(each) ?? "revised",
      of: "answers",
      words: waitingFor(each).length > 0,
    })),
    left: answers.length === 0 ? undefined : { ...staged, answers },
    waiting: gone.flatMap(waitingFor),
  };
}

// draftAfter gives the draft as messages that landed leave it, and what they
// changed, or undefined when they change nothing of it. What is staged is
// judged as staleChange judges it, its words kept to wait. A change or an
// edit that ends takes with it what it loaded, as removing it does, its pull
// requests and branches included (linksLeft), but the words in the
// composer's boxes, which the operator may have rewritten, wait too, for the
// message it was to replace, rather than staying to be sent as a message of
// their own. It judges only what is staged, so applying it again changes
// nothing more.
export function draftAfter(
  draft: ThreadDraft,
  landed: readonly Landed[],
): { draft: ThreadDraft; changes: StagedChange[] } | undefined {
  const judged = staleChange(draft.staged, landed);
  if (judged === undefined) {
    return undefined;
  }
  const { staged: _, ...rest } = draft;
  let next: ThreadDraft = {
    ...rest,
    ...(judged.left === undefined ? {} : { staged: judged.left }),
    waiting: [...draft.waiting, ...judged.waiting],
  };
  let { changes } = judged;
  const ended = changes.find((change) => change.kind === "edit" || change.kind === "change");
  if (ended !== undefined && ended.kind !== "ask") {
    const boxes =
      blank(draft.text) && blank(draft.detail)
        ? []
        : [
            {
              seq: ended.replaces,
              words: draft.text,
              ...(blank(draft.detail) ? {} : { detail: draft.detail }),
            },
          ];
    next = {
      ...next,
      ...linksLeft(draft),
      text: "",
      detail: "",
      details_open: false,
      settles: false,
      waiting: [...next.waiting, ...boxes],
    };
    changes = changes.map((change) =>
      change === ended ? { ...ended, words: ended.words || boxes.length > 0 } : change,
    );
  }
  return { draft: next, changes };
}

// How a write ended: the message written, with where the draft it was sent
// from stands after it; refused as stale, with the latest message the refusal
// names, since messages landed after the point it was written against; or why
// it failed otherwise, as a refusal, no answer or a lost sign-in.
export type Outcome =
  { written: number; draft: DraftStanding } | { stale: number } | { failed: unknown };

export interface Writer {
  pending: boolean;
  // Why the last write failed, unless it was stale.
  failure: unknown;
  // write sends content as seen through seenThrough, the newest message the
  // page shows, which the draft was written against, from the draft at the
  // revision forDraft gives for the write's request id, which the write ends.
  // Given readThrough, how far the operator has read, the write states it, so
  // the server reads the thread no further, but for the messages whose asks
  // it answers; without it the server reads the thread through the message.
  // Refused as stale, the draft is the page's to keep, which it is, never
  // lost. Before it sends, it waits for before, if given, while it is
  // pending, as for what a way on after it must ask before the message lands.
  write(
    content: WriteContent,
    seenThrough: number,
    readThrough: number | undefined,
    forDraft: ForDraft,
    before?: () => Promise<void>,
  ): Promise<Outcome>;
}

// useWriter writes messages to one thread, and calls onWritten whenever the
// thread's view should catch up: after a write lands, with the message it
// wrote, which the operator has seen as theirs, or goes stale.
//
// A write's request id lets the server recognize a retry of a write that
// landed though its answer was lost. A retry keeps the id only while its
// content is unchanged and the thread shows no message beyond what the failed
// attempt had seen: otherwise a write that did land would be replayed in place
// of an answer to something newer. A stale write was refused and recorded
// nowhere, so its resend keeps the id.
export function useWriter(target: ThreadTarget, onWritten: (reached?: number) => void): Writer {
  const { csrf } = useSession();
  const onFailure = useUnauthenticatedCheck();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<unknown>(undefined);
  const attempt = useRef<{ content: string; requestId: string; seenThrough: number }>(undefined);
  const { id } = target;

  const write = useCallback(
    async (
      content: WriteContent,
      seenThrough: number,
      readThrough: number | undefined,
      forDraft: ForDraft,
      before?: () => Promise<void>,
    ): Promise<Outcome> => {
      const text = JSON.stringify(content);
      const keepId = attempt.current !== undefined && seenThrough <= attempt.current.seenThrough;
      if (!keepId || attempt.current?.content !== text) {
        attempt.current = { content: text, requestId: newRequestId(), seenThrough };
      }
      attempt.current.seenThrough = seenThrough;
      const { requestId } = attempt.current;
      // Hold pending across async draft fencing as well as the POST so
      // send-guards (navigation shortcuts, settle checkbox, dictation) stay
      // locked while the send is underway.
      setPending(true);
      setFailure(undefined);
      try {
        await before?.();
        // A draft whose revision is in doubt and cannot be read refuses the
        // write, which fails as any other would.
        const draftRevision = await forDraft(requestId);
        const done = await request<WebWriteResult>("POST", threadPath(id, "/messages"), {
          csrf,
          body: {
            ...content,
            request_id: requestId,
            seen_through: seenThrough,
            ...(readThrough === undefined ? {} : { read_through: readThrough }),
            draft_revision: draftRevision,
          },
        });
        attempt.current = undefined;
        onWritten(done.seq);
        return { written: done.seq, draft: done.draft };
      } catch (error) {
        if (error instanceof ApiFailure && error.code === "stale") {
          const stale = Math.max(seenThrough, ...(error.missed ?? []).map((m) => m.seq));
          // Refused and recorded nowhere, it keeps its request id for the
          // resend once the page shows what it missed.
          if (attempt.current?.requestId === requestId) {
            attempt.current.seenThrough = stale;
          }
          onWritten();
          return { stale };
        }
        // A request id a save spent lands no more as the page states it
        // (spentRefusal), so the words go as a new write.
        if (spentRefusal(error)) {
          attempt.current = undefined;
        }
        setFailure(error);
        onFailure(error);
        return { failed: error };
      } finally {
        setPending(false);
      }
    },
    [id, csrf, onFailure, onWritten],
  );
  return { pending, failure, write };
}
