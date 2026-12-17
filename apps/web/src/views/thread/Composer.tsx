import {
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { describeFailure } from "../../api.ts";
import {
  attachmentsOf,
  attachPasted,
  type DraftFiles,
  expireRefused,
  sendWait,
} from "../../attach/attach.ts";
import { AttachButton } from "../../attach/AttachButton.tsx";
import { AttachList } from "../../attach/AttachList.tsx";
import {
  ConfirmButton,
  focusLeftWith,
  Sheet,
  Status,
  useScrollClearOf,
} from "../../components.tsx";
import {
  isEmptyThreadDraft,
  type ThreadDraft,
  type WaitingWords as Waiting,
} from "@wayfarerlabs/agention-api";
import { useStillOpen } from "../../data.ts";
import { DraftStatusLine } from "../../drafts/DraftStatus.tsx";
import { settleDraftSend } from "../../drafts/send.ts";
import { spentRefusal } from "../../drafts/sync.ts";
import type { DraftState } from "../../drafts/draft-state.ts";
import { sentWords } from "../../drafts/device.ts";
import type { DraftHolder } from "../../drafts/holder.ts";
import { otherLabel, quoted } from "../../format.tsx";
import { Icon } from "../../icons.tsx";
import { useFieldShortcuts } from "../../keyboard.tsx";
import { useDictationInto } from "../../voice/Dictation.tsx";
import { type AfterSending, AfterSendingOption } from "./AfterSending.tsx";
import type { FinishDestination } from "./finishing.ts";
import { CodeLinksButton, CodeLinksField, useCodeLinksControl } from "./CodeLinksField.tsx";
import { HeldOffer } from "./HeldOffer.tsx";
import type { Hold } from "./hold.ts";
import type { MessageContext } from "./Messages.tsx";
import { openAsksIn } from "./thread-at.ts";
import { useDraftPart, useStaged } from "./replacement.ts";
import { SendStrip, stripSummary, useOnScreen, WaitHint } from "./SendStrip.tsx";
import { WaitingWords } from "./WaitingWords.tsx";
import {
  contentOf,
  draftProblems,
  failureAt,
  type Staged,
  type StagedAnswer,
  sendable,
  staleChange,
  withoutAnswer,
  type WriteContent,
  type Writer,
  wordsRefused,
  wordsRefusedAt,
} from "./writer.ts";

// The composer: a Markdown box for the message's text, a Details box for its
// detail, folded under it until opened, the files it carries, the pull
// requests and branches it names, and one Send button, with Attach and the
// git control beside it, and dictation while voice is on. Choosing
// files or pasting images into either box attaches them, and Send waits for
// their uploads, and for a recording, here or on an ask's card, until its
// text is in or it is discarded. What the message
// does besides its text comes from the thread's messages: answers written on
// asks' cards, a change of the answers a message of the operator's carries,
// or an edit of one of their messages. A line above the box names each answer
// by its ask's number, or the change or edit. Beside answers the box holds
// additional information; Send sends the answers, the text or both as one
// message, once there is something complete to send and each box is within
// its bound. Settle the thread makes the message settle it, its text saying
// why; the server refuses it while an ask would stay open, and says so there.
//
// Send at the composer's foot reads the thread through the message it sends
// and goes where After sending says. While answers wait to be sent and that
// Send is off screen, the Send strip stands in for it (SendStrip.tsx): its
// Send sends the same message from the same draft, but states how far the
// operator has read, so the server reads the thread no further but for the
// messages whose asks it answers, and stays, whatever After sending says,
// the page holding still. Its Edit message opens the composer's boxes, the
// same draft's, in a sheet over the page, whose Send does as the strip's
// does; closing the sheet keeps the draft, and the boxes return to the
// composer. A send from either that is refused for messages that arrived
// closes the sheet, and the strip offers them as the composer does. A send
// in place states as seen the thread as the view at the draft's point
// stands (Hold's asOf), so messages that were there as the operator started
// writing, beyond what the page had loaded, do not refuse it.

// describeAnswer names a staged answer by its ask's number, in the card's
// terms: declined, the suggestions picked with notes when words go beside
// them, or Other, or on an ask without suggestions, the answer written.
function describeAnswer(staged: StagedAnswer): string {
  const { answer, labels } = staged;
  const notes = answer.picks.length > 0 && sentWords(staged) !== undefined;
  const chosen = [
    ...answer.picks.map((pick) => quoted([labels[pick] ?? `#${pick + 1}`])),
    ...(answer.other ? [otherLabel] : []),
    ...(notes ? ["with notes"] : []),
  ];
  const what = answer.declined
    ? "Declined"
    : labels.length === 0
      ? sentWords(staged) === undefined
        ? "nothing written"
        : "your answer"
      : chosen.length === 0
        ? "nothing chosen"
        : chosen.join(", ");
  return `Ask ${staged.ask}: ${what}`;
}

// describeReplacement names a change of answers or an edit, which is removed
// whole.
function describeReplacement(staged: Staged): string {
  if (staged.kind === "edit") {
    return `Editing message #${staged.replaces}`;
  }
  const several = staged.answers.length > 1;
  return `Changing your ${several ? "answers" : "answer"}: ${staged.answers.map(describeAnswer).join(" · ")}`;
}

// describeDropped says which answers a change leaves with the message it
// changes, because their asks were since revised or retracted.
function describeDropped(dropped: number[]): string {
  const asks = dropped.map((ask) => `ask ${ask}`);
  const named = asks.length === 1 ? asks[0] : `${asks.slice(0, -1).join(", ")} and ${asks.at(-1)}`;
  return asks.length === 1
    ? `Your answer to ${named} stays with that message: the agent since revised or retracted it.`
    : `Your answers to ${named} stay with that message: the agent since revised or retracted those asks.`;
}

function sentStatus(staged: Staged | undefined): string {
  if (staged?.kind === "edit") {
    return "Message replaced.";
  }
  if (staged?.kind === "answers") {
    const several = staged.answers.length > 1;
    return staged.replaces !== undefined
      ? several
        ? "Answers changed."
        : "Answer changed."
      : several
        ? "Answers sent."
        : staged.answers[0]?.answer.declined === true
          ? "Declined."
          : "Answer sent.";
  }
  return "Message sent.";
}

// How long the Send strip says what a send in place sent, once nothing
// waits, in milliseconds.
const stripSaysFor = 5_000;

// The root's property holding how tall the Send row is, which the page's
// scroll padding keeps clear.
const sendRowHeight = "--send-row-height";

export function Composer({
  draft: held,
  writer,
  sending,
  wrote,
  onward,
  onwardFailure,
  moving,
  after,
  setAfter,
  finishTo,
  beforeSending,
  arrived,
  hold,
  readMark,
  onStrip,
  barHides,
  offer,
  onDictating,
  unstage,
  loading,
  context,
  files,
  box,
  sendByKey,
  recordingAnswer,
  voiceOn,
  draftsEnded,
}: {
  // The draft, which the server keeps, and its holder, which saves it.
  draft: DraftState<ThreadDraft> & { holder: DraftHolder<ThreadDraft> };
  // Writes to the thread; the page holds it, so a refusal that names an
  // answer's own words shows at their field on the ask's card.
  writer: Writer;
  // Told what is staged as it is sent, which a refusal belongs to, and
  // whether the send stays in place, as one from the Send strip does, so it
  // holds back no way on.
  sending: (staged: Staged | undefined, inPlace: boolean) => void;
  // Told the sequence of each message the server accepts.
  wrote: (seq: number) => void;
  // Asked, as a send starts, to find where it will move on to, before the
  // message moves the thread; and told, once a message lands, what was sent
  // and the message the server accepted, to go where After sending says
  // (useLeaving).
  beforeSending: () => Promise<void>;
  onward: (sent: string, written: number) => void;
  // Why the page's last way on failed, which it says beside Send after what
  // was sent, as the page's head does out of sight above a phone's keyboard.
  onwardFailure: string | undefined;
  // Whether the page is moving to another thread or the list, which holds
  // Send and After sending back, so a send never lands to find its own way
  // on refused.
  moving: boolean;
  // What follows a message the server accepts, which this device keeps, and
  // a way to choose it.
  after: AfterSending;
  setAfter: (after: AfterSending) => void;
  // Where finishing the thread goes, which moving on after sending goes to.
  finishTo: FinishDestination;
  // What the thread page that opened this one after sending sent, which it
  // says beside Send, where its own would be.
  arrived: string | undefined;
  // The point the page holds the thread at while the operator writes, which
  // a write states it has seen through, and the messages after it.
  hold: Hold;
  // How far the operator has read the thread as the Send strip's Send is
  // pressed, which its write states it has read through, so later messages
  // stay unread. The server reads on through the messages whose asks the
  // write answers.
  readMark: () => number;
  // Told the Send strip's element as it comes and goes, which the page
  // measures, and how much of the screen's foot the thread's bar hides,
  // which the composer's Send row must clear to count as on screen.
  onStrip: (element: HTMLElement | null) => void;
  barHides: number;
  // Where the page moves focus to the offer of what arrived after the point,
  // which the composer makes after a refused send, until they are shown.
  offer: RefObject<HTMLButtonElement | null>;
  // Told when the composer's dictation starts and stops recording, which
  // holds the thread as a draft does.
  onDictating: (active: boolean) => void;
  // Drops what is staged, with the text and detail a change or an edit
  // loaded.
  unstage: () => void;
  // Whether a change or an edit is loading the messages it needs, which holds
  // the composer until they arrive.
  loading: boolean;
  // The thread, and how its messages are found and named.
  context: MessageContext;
  // The files the draft carries, which the page holds beside the text, since
  // an edit loads the files of the message it replaces.
  files: DraftFiles;
  // The message box, which the page's reply shortcut puts focus in.
  box: RefObject<HTMLTextAreaElement | null>;
  // Where the composer puts what the asks' cards' fields' Send shortcut
  // does: send in place, as the Send strip's Send does, while the strip
  // shows, and as its own Send does otherwise.
  sendByKey: RefObject<() => void>;
  // Whether an ask's card is recording its answer's own words, which holds
  // the draft open as the composer's own recording does.
  recordingAnswer: boolean;
  // Whether to offer dictation (useVoiceOn), which the page reads once for
  // the composer and the asks' cards.
  voiceOn: boolean;
  // How many drafts have ended, sent or discarded, which the composer counts
  // and dictation, here and on the asks' cards, checks a transcript against.
  draftsEnded: RefObject<number>;
}) {
  const { holder } = held;
  const {
    text,
    detail,
    details_open: detailsShown,
    settles,
    staged,
    pull_requests: pullRequests,
    branches,
  } = held.draft;
  const setText = useDraftPart(holder, "text");
  const setDetail = useDraftPart(holder, "detail");
  const setDetailsShown = useDraftPart(holder, "details_open");
  const setSettles = useDraftPart(holder, "settles");
  const stage = useStaged(holder);
  // Whether the composer holds anything: the draft, or files still uploading,
  // which join it once they finish.
  const holdsAnything = !isEmptyThreadDraft(held.draft) || files.files.length > 0;
  const codeLinks = useCodeLinksControl({ pull_requests: pullRequests, branches }, (update) =>
    holder.change(update),
  );
  const [dictating, setDictating] = useState(false);
  // A recording here or on an ask's card.
  const recording = dictating || recordingAnswer;
  // How many drafts had ended as a recording started, so a transcript that
  // arrives after its draft was discarded is dropped rather than starting a
  // new one.
  const endedAtRecording = useRef(0);
  // What it says beside Send: what was sent, here or, on arriving from the
  // thread a send left, there. The page takes what that thread left before
  // the thread loads, so it is there when the composer first shows.
  const [status, setStatus] = useState(arrived ?? "");
  const said = onwardFailure === undefined ? status : `${status} ${onwardFailure}`.trim();
  const actions = useRef<HTMLDivElement>(null);
  useScrollClearOf(actions, sendRowHeight);
  // Which of After sending's controls had focus as dictation moved it.
  const afterHadFocus = useRef(-1);
  const id = useId();
  const { attachments, ids: fileIds } = attachmentsOf(files.files);
  const draft = { text, detail, attachments, pull_requests: pullRequests, branches, settles };
  // What keeps Send waiting: words waiting to be placed, the files, a
  // recording here or on an ask's card, whose answer this Send sends, or a
  // discard on its way.
  const waiting =
    held.draft.waiting.length > 0
      ? "Move or remove the words waiting above first."
      : (sendWait(files.files, recording) ??
        (held.operation === "discard" ? "Waiting for the discard to finish." : undefined));
  const ready = sendable(draft, staged) && waiting === undefined;
  // Send waits while a discard is on its way, and Discard while a send is,
  // as the draft's holder takes one at a time.
  const canSend = !writer.pending && !loading && !moving && ready && held.operation === undefined;
  const attach = useRef<HTMLButtonElement>(null);
  // What the composer holds as it stands, for a write whose answer lands
  // after the operator changed it. No recording starts while a write is on
  // its way. It is set as the page renders, not in an effect, so an answer
  // landing between a render and its effects would read what that render
  // shows. That ordering is defensive: while a write is on its way, what this
  // holds changes only by discrete events, whose effects run before the
  // answer can land, now that dictation waits for writes.
  const holds = { text, detail, staged, files: files.files };
  const latest = useRef(holds);
  latest.current = holds;
  const detailBox = useRef<HTMLTextAreaElement>(null);
  // Opening the Details box moves focus into it, in place of the control
  // that opened it.
  const focusDetail = useRef(false);
  useLayoutEffect(() => {
    if (focusDetail.current && detailsShown) {
      focusDetail.current = false;
      detailBox.current?.focus();
    }
  });

  // restage judges what is staged now, which sends next, by the write that
  // just landed: what it made impossible to send goes, as an answer picked
  // again since to an ask it answered, and words in it the write did not
  // send wait for the operator to place them.
  const restage = (landed: WriteContent) =>
    holder.change((current) => {
      const judged = staleChange(current.staged, [landed]);
      if (judged === undefined) {
        return current;
      }
      const sent = (words: Waiting) =>
        landed.answers?.some(
          (answer) =>
            answer.ask === words.ask &&
            "text" in answer &&
            answer.text?.trim() === words.words.trim(),
        ) === true;
      const { staged: _, ...rest } = current;
      const kept = {
        ...rest,
        waiting: [...current.waiting, ...judged.waiting.filter((words) => !sent(words))],
      };
      return judged.left === undefined ? kept : { ...kept, staged: judged.left };
    });

  // write sends content, from the composer's foot, or in place (inPlace),
  // from the Send strip or its sheet, and says how it ended.
  const write = async (
    content: WriteContent,
    inPlace: boolean,
  ): Promise<"sent" | "stale" | { failed: unknown }> => {
    const sentDetail = detail;
    const sentStaged = staged;
    const sentFiles = fileIds;
    let refused = false;
    let failed: unknown;
    const written = await settleDraftSend(holder, files, sentFiles, async () => {
      // The write states the draft's revision, which it ends, keeping the
      // write's request id: the save waiting is cancelled, since what it would
      // save is being sent. In place, it states as seen the thread as the
      // view at the point stands, how far the operator has read, and finds
      // nowhere to move on to.
      const outcome = await writer.write(
        content,
        inPlace ? hold.asOf : hold.newest,
        inPlace ? readMark() : undefined,
        (requestId) => holder.forSend(requestId),
        inPlace ? undefined : beforeSending,
      );
      if ("failed" in outcome) {
        expireRefused(files, outcome.failed, sentFiles);
        failed = outcome.failed;
        // A send refused as spent never lands: the page reads its draft again,
        // and the words go as a new write.
        return { kind: "resumed", spent: spentRefusal(outcome.failed) };
      }
      if ("stale" in outcome) {
        // Messages arrived after the point the draft was written against: the
        // draft stays as it is, and the composer offers them in place of
        // Send's answer.
        hold.refused(outcome.stale);
        refused = true;
        return { kind: "resumed" };
      }
      wrote(outcome.written);
      draftsEnded.current += 1;
      return {
        kind: "sent",
        standing: outcome.draft,
        value: outcome.written,
        beforeSent: () => {
          // The Details box folds with the detail it sent; one typed meanwhile
          // stays in sight.
          if (latest.current.detail === sentDetail) {
            setDetailsShown(false);
          }
          // What the write did judges what is staged now, without a word: an
          // answer picked again since to an ask it answered goes.
          restage(content);
          // What is left is a draft of its own, on the revision the write left.
          hold.wrote(outcome.written);
        },
      };
    });
    if (written === undefined) {
      return refused ? "stale" : { failed };
    }
    const sent = sentStatus(sentStaged);
    if (inPlace) {
      if (stillOpen()) {
        setStripSaid(sent);
      }
    } else {
      setStatus(sent);
      onward(sent, written);
    }
    return "sent";
  };

  // send sends the draft as it stands, from the composer's foot or in place.
  const send = (inPlace: boolean) => {
    setStatus("");
    setStripSaid("");
    hold.sending();
    sending(staged, inPlace);
    return write(contentOf(draft, staged), inPlace);
  };

  // Editing in the sheet, which holds the composer's boxes while it is open.
  const [editing, setEditing] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  // The Send strip's element, for focus, which the page is told of too.
  const strip = useRef<HTMLElement>(null);
  const stripRef = useCallback(
    (element: HTMLElement | null) => {
      strip.current = element;
      onStrip(element);
    },
    [onStrip],
  );
  // What a send in place sent, which the strip says for a moment once
  // nothing waits, where the operator is.
  const [stripSaid, setStripSaid] = useState("");
  useEffect(() => {
    if (stripSaid === "") {
      return;
    }
    const clearing = window.setTimeout(() => setStripSaid(""), stripSaysFor);
    return () => window.clearTimeout(clearing);
  }, [stripSaid]);
  // The answers waiting to be sent, which the Send strip offers to send in
  // place while the composer's Send row is off screen; it is watched only
  // while there are any.
  const answers = staged?.kind === "answers" ? staged : undefined;
  const rowOnScreen = useOnScreen(actions, barHides, answers !== undefined);
  const stripShown = answers !== undefined && rowOnScreen === false;
  // Where focus goes when the sheet closes and the control that opened it
  // has gone, as when the last answer was removed in it.
  const focusOnClose = useRef(false);
  // Where focus goes once a send from the sheet is refused for messages that
  // arrived: the strip's offer of them.
  const focusOffer = useRef(false);
  // The ask whose own words a send from the sheet had refused, whose field
  // takes focus once the sheet has closed.
  const focusWords = useRef<number>(undefined);
  const stillOpen = useStillOpen();
  // sendInPlace sends from the strip, the sheet, or an ask's card while the
  // strip shows. Once the message lands the sheet closes, and focus, left on
  // the strip, the sheet, that card, or nothing, goes to the card of the
  // first ask answered, where the operator was, without scrolling; refused
  // for messages that arrived, the sheet closes too, so the strip's offer of
  // them can be reached.
  //
  // A send that lands once the composer has gone, as when the operator moved
  // on to another thread while it was on its way, which a send in place lets
  // them, settles its draft and does nothing more, leaving that page's focus
  // alone. One refused for an answer's own words, whose field is on its card
  // behind the sheet, closes the sheet and moves focus to that field, which
  // says why, as the composer's refusal of them does there.
  const sendInPlace = async () => {
    const sent = answers?.answers;
    const first = sent?.[0]?.ask;
    const card = first === undefined ? null : cardOf(first);
    const ended = await send(true);
    if (!stillOpen()) {
      return;
    }
    const fromSheet = sheet.current?.open === true;
    if (typeof ended === "object") {
      const words = sent?.[wordsRefusedAt(ended.failed) ?? -1]?.ask;
      if (words !== undefined && fromSheet) {
        focusWords.current = words;
        sheet.current?.close();
      }
      return;
    }
    sheet.current?.close();
    if (ended === "stale") {
      focusOffer.current = fromSheet;
    } else if (
      first !== undefined &&
      card !== null &&
      focusLeftWith(strip.current, sheet.current, card)
    ) {
      cardOf(first)?.focus({ preventScroll: true });
    }
  };
  // cardOf finds the card of an ask on this thread's page.
  const cardOf = (ask: number) =>
    heading.current?.closest(".thread-page")?.querySelector<HTMLElement>(`#ask-${ask}`) ?? null;
  // Once the strip offers what arrived, a refusal from the sheet moves focus
  // there; once the sheet has closed, focus left on nothing, or on a strip
  // that has gone, goes to the card of the first answer waiting, or else to
  // the message box.
  useLayoutEffect(() => {
    if (focusOffer.current && hold.alert && offer.current !== null) {
      focusOffer.current = false;
      offer.current.focus();
    }
    if (focusOnClose.current && !editing) {
      focusOnClose.current = false;
      const lost =
        document.activeElement === null ||
        document.activeElement === document.body ||
        strip.current?.hidden === true;
      if (lost && !focusOffer.current && focusWords.current === undefined) {
        const first = answers?.answers[0]?.ask;
        const card = first === undefined ? null : cardOf(first);
        (card ?? box.current)?.focus({ preventScroll: card !== null });
      }
    }
    if (focusWords.current !== undefined && !editing) {
      const field = cardOf(focusWords.current)?.querySelector<HTMLElement>(
        'textarea[aria-invalid="true"]',
      );
      focusWords.current = undefined;
      field?.focus();
    }
  });

  // Its shortcuts, within its fields: Send, while Send can, which the asks'
  // cards' fields share, in place while the strip shows, and one to leave
  // it, for its heading, where the page's own shortcuts act again.
  const heading = useRef<HTMLHeadingElement>(null);
  const sendIfCan = () => {
    if (canSend) {
      void send(false);
    }
  };
  const sendInPlaceIfCan = () => {
    if (canSend) {
      void sendInPlace();
    }
  };
  // An ask's card sends from the middle of the thread while the strip
  // shows, so its shortcut then sends in place too.
  useLayoutEffect(() => {
    sendByKey.current = stripShown ? sendInPlaceIfCan : sendIfCan;
  });
  const fieldKeys = useFieldShortcuts("Composer", {
    send: sendIfCan,
    leaveComposer: () => heading.current?.focus(),
  });
  // In the sheet, its own keys send in place, and leave it by closing it,
  // unless it holds still.
  const sheetKeys = useFieldShortcuts("Reply sheet", {
    sendFromSheet: sendInPlaceIfCan,
    closeSheet: () => {
      if (!sheetHeld) {
        sheet.current?.close();
      }
    },
  });

  // The refusal the operator has since answered by changing Settle the thread,
  // which no longer shows there.
  const [answeredRefusal, setAnsweredRefusal] = useState<unknown>(undefined);
  // Why a box keeps Send unavailable shows at that box, and so does a refusal
  // that names it; one that names an answer's own words shows at their field,
  // and any other here.
  const problems = draftProblems(draft);
  const textRefused = failureAt(writer.failure, "text");
  const detailRefused = failureAt(writer.failure, "detail");
  // A refusal on settling holds only until the toggle changes.
  const settlesRefused =
    writer.failure === answeredRefusal ? undefined : failureAt(writer.failure, "settles");
  const textError = problems.text ?? textRefused;
  const detailError = problems.detail ?? detailRefused;
  const settlesError = problems.settles ?? settlesRefused;
  const otherFailure =
    writer.failure !== undefined &&
    textRefused === undefined &&
    detailRefused === undefined &&
    failureAt(writer.failure, "settles") === undefined &&
    !wordsRefused(writer.failure)
      ? writer.failure
      : undefined;
  const removed = () => box.current?.focus();

  // discard ends the draft: what is staged, with what it loaded, the text,
  // the details and the files, whose uploads go once the server has ended it.
  const discard = async () => {
    // A send on its way or an unresolved conflict holds Discard, which the
    // draft's holder would refuse.
    if (held.operation !== undefined || held.status.kind === "conflict") {
      return;
    }
    draftsEnded.current += 1;
    setStatus("");
    await holder.discard();
    removed();
  };

  // A paste of images into either box attaches them.
  const paste = attachPasted(files);

  // Dictation goes into the box that last had focus, unless the draft it
  // was recorded for was discarded meanwhile.
  const { dictation, focused } = useDictationInto({
    boxes: { text: box, detail: detailBox },
    first: "text",
    set: (which, value) => (which === "detail" ? setDetail : setText)(value),
    accepts: () => draftsEnded.current === endedAtRecording.current,
    // A recording waits while a message is on its way, since the draft it
    // would be for may be the one sent.
    disabled: loading || writer.pending,
    onActive: (active) => {
      if (active) {
        endedAtRecording.current = draftsEnded.current;
      }
      setDictating(active);
      onDictating(active);
    },
  });
  // After sending sits beside Send, and drops below the row while dictation
  // records or has more to show there, so the row stays short at the foot of
  // a phone's screen. It is held while a way on moves the page, and while a
  // message is on its way, as Settle the thread is: the send's way on goes by
  // these choices once it lands, and a send that moves on finds where to go
  // before the message moves the thread in the list's order, so a choice
  // changed meanwhile could go by the order the message itself produced.
  const afterOption = (
    <AfterSendingOption
      value={after}
      to={finishTo}
      onChange={setAfter}
      disabled={moving || writer.pending}
      hadFocus={afterHadFocus}
    />
  );
  // Why the last send failed, unless a box or an answer's field says, shown
  // where the send came from: the sheet while it is open, the strip while it
  // shows, or beside the composer's Send.
  const failureNotice = otherFailure !== undefined && (
    <div className="notice danger" role="alert">
      <p>{describeFailure(otherFailure)}</p>
    </div>
  );
  // What the operator edits, in the composer, or in the sheet while it is
  // open: the draft's status, the words waiting to be placed, what is
  // staged, the boxes, the files, the pull requests and branches, and Settle
  // the thread.
  const fields = (
    <>
      <DraftStatusLine state={held} holder={holder} hasDraft={holdsAnything} />
      <WaitingWords
        draft={held.draft}
        holder={holder}
        thread={context.target.id}
        asks={openAsksIn(hold.messages)}
      />
      {staged?.kind === "answers" && staged.replaces === undefined ? (
        <ul className="staged">
          {staged.answers.map((each) => (
            <li key={each.ask}>
              <p>{describeAnswer(each)}</p>
              <button
                type="button"
                className="secondary"
                aria-label={`Remove the answer to ask ${each.ask}`}
                onClick={() => {
                  stage((current) => withoutAnswer(current, each.ask));
                  removed();
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        staged !== undefined && (
          <div className="staged">
            <p>{describeReplacement(staged)}</p>
            {staged.kind === "answers" && staged.dropped !== undefined && (
              <p className="dropped">{describeDropped(staged.dropped)}</p>
            )}
            <button
              type="button"
              className="secondary"
              onClick={() => {
                unstage();
                removed();
              }}
            >
              Remove
            </button>
          </div>
        )
      )}
      <label htmlFor={`${id}-text`}>
        {staged?.kind === "answers" ? "Additional information" : "Message"}
      </label>
      <p className="hint" id={`${id}-hint`}>
        Markdown.
      </p>
      <textarea
        ref={box}
        id={`${id}-text`}
        rows={4}
        disabled={loading}
        value={text}
        aria-invalid={textError === undefined ? undefined : true}
        aria-describedby={`${id}-hint${textError === undefined ? "" : ` ${id}-error`}`}
        onFocus={() => focused("text")}
        onChange={(event) => setText(event.target.value)}
        onPaste={paste}
      />
      {textError !== undefined && (
        <p id={`${id}-error`} className="field-error">
          {textError}
        </p>
      )}
      {detailsShown ? (
        <>
          <label htmlFor={`${id}-detail`}>Details</label>
          <p className="hint" id={`${id}-detail-hint`}>
            Markdown, shown folded under the message.
          </p>
          <textarea
            ref={detailBox}
            id={`${id}-detail`}
            rows={8}
            disabled={loading}
            value={detail}
            aria-invalid={detailError === undefined ? undefined : true}
            aria-describedby={`${id}-detail-hint${detailError === undefined ? "" : ` ${id}-detail-error`}`}
            onFocus={() => focused("detail")}
            onChange={(event) => setDetail(event.target.value)}
            onPaste={paste}
          />
          {detailError !== undefined && (
            <p id={`${id}-detail-error`} className="field-error">
              {detailError}
            </p>
          )}
        </>
      ) : (
        <button
          type="button"
          className="quiet detail-fold"
          aria-expanded={false}
          disabled={loading}
          onClick={() => {
            focusDetail.current = true;
            setDetailsShown(true);
          }}
        >
          <Icon name="expand" />
          Details
        </button>
      )}
      <AttachList draft={files} attach={attach} disabled={loading} />
      <CodeLinksField control={codeLinks} disabled={loading} />
      <label className="check">
        <input
          type="checkbox"
          checked={settles}
          // Held while a message is sending, as Discard is: the send clears
          // the toggle once it lands, which would undo a choice made meanwhile.
          disabled={writer.pending || loading}
          aria-invalid={settlesError === undefined ? undefined : true}
          aria-describedby={settlesError === undefined ? undefined : `${id}-settle-error`}
          onChange={(event) => {
            setAnsweredRefusal(writer.failure);
            setSettles(event.target.checked);
          }}
        />
        Settle the thread
      </label>
      {settlesError !== undefined && (
        <p id={`${id}-settle-error`} className="field-error">
          {settlesError}
        </p>
      )}
    </>
  );
  // The tools beside Send, in the composer's row or the sheet's foot: Attach,
  // the git control, and dictation's controls while voice is on.
  const tools = (
    <>
      <AttachButton draft={files} attach={attach} disabled={loading} />
      <CodeLinksButton control={codeLinks} disabled={loading} />
      {voiceOn && dictation.controls}
    </>
  );
  // The sheet holds still while its message is on its way or a recording is
  // under way, as the new-thread sheet does.
  const sheetHeld = writer.pending || recording;
  return (
    <>
      <section className="composer" aria-labelledby={`${id}-heading`}>
        <h2 id={`${id}-heading`} ref={heading} tabIndex={-1}>
          Reply
        </h2>
        {hold.alert && !stripShown && (
          <HeldOffer hold={hold} thread={context.target.id} focus={offer} alert />
        )}
        <form onSubmit={(event) => event.preventDefault()} onKeyDown={fieldKeys} noValidate>
          {!editing && fields}
          {/* A recording has its own Discard, so this one waits until the
              recording is done with. */}
          {holdsAnything && !dictation.busy && (
            <ConfirmButton
              label="Discard draft"
              confirmLabel="Discard"
              question="Discard this draft, with what it stages and its files?"
              disabled={
                writer.pending ||
                loading ||
                held.operation !== undefined ||
                held.status.kind === "conflict"
              }
              onConfirm={() => void discard()}
            />
          )}
          {/* What answers Send and dictation show beside them, as the row stays
              at the foot of the screen: a failure above them, and what was
              sent or heard after them. */}
          <div ref={actions} className="actions">
            {!editing && !stripShown && failureNotice}
            {voiceOn && !editing && dictation.problem}
            <button
              type="button"
              disabled={!canSend}
              aria-describedby={waiting === undefined ? undefined : `${id}-hold`}
              onClick={() => void send(false)}
            >
              Send
            </button>
            {!editing && tools}
            {!dictation.busy && afterOption}
            <WaitHint id={`${id}-hold`} waiting={waiting} />
            {said !== "" && <Status>{said}</Status>}
            {voiceOn && !editing && dictation.said}
          </div>
          {dictation.busy && afterOption}
        </form>
      </section>
      <SendStrip
        strip={stripRef}
        shown={stripShown || (answers === undefined && stripSaid !== "")}
        summary={
          answers === undefined
            ? undefined
            : stripSummary(answers.answers, answers.replaces !== undefined)
        }
        canSend={canSend}
        waiting={waiting}
        busy={writer.pending}
        said={stripSaid}
        send={() => void sendInPlace()}
        edit={() => setEditing(true)}
      >
        {stripShown && !editing && failureNotice}
        {stripShown && hold.alert && (
          <HeldOffer hold={hold} thread={context.target.id} focus={offer} alert />
        )}
      </SendStrip>
      {editing && (
        <Sheet
          sheet={sheet}
          heading="Reply"
          held={sheetHeld}
          heldThroughBack={recording}
          onClose={() => {
            focusOnClose.current = true;
            setEditing(false);
          }}
          onSubmit={(event) => {
            event.preventDefault();
            sendInPlaceIfCan();
          }}
          onKeyDown={sheetKeys}
          foot={
            <>
              <div className="sheet-tools">{tools}</div>
              <button
                type="button"
                className="secondary"
                disabled={sheetHeld}
                onClick={() => sheet.current?.close()}
              >
                Close
              </button>
              <button
                type="submit"
                disabled={!canSend}
                aria-describedby={waiting === undefined ? undefined : `${id}-sheet-hold`}
              >
                Send
              </button>
            </>
          }
        >
          {fields}
          <WaitHint id={`${id}-sheet-hold`} waiting={waiting} />
          {voiceOn && dictation.problem}
          {voiceOn && dictation.said}
          {failureNotice}
        </Sheet>
      )}
    </>
  );
}
