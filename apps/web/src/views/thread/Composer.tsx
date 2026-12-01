import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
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
import { ConfirmButton, Status, useScrollClearOf } from "../../components.tsx";
import { isEmptyThreadDraft, namesAny, type ThreadDraft } from "@wayfarerlabs/agention-api";
import { useDeviceChoice, useDeviceOption } from "../../device.ts";
import { DraftStatusLine } from "../../drafts/DraftStatus.tsx";
import { spentRefusal } from "../../drafts/sync.ts";
import type { DraftState } from "../../drafts/draft-state.ts";
import type { DraftHolder } from "../../drafts/holder.ts";
import { otherLabel, quoted } from "../../format.tsx";
import { IconCheckbox, PickList } from "../../icon-controls.tsx";
import { Icon, type IconName } from "../../icons.tsx";
import { useFieldShortcuts } from "../../keyboard.tsx";
import { useDictationInto } from "../../voice/Dictation.tsx";
import { CodeLinksButton, CodeLinksField, useCodeLinksControl } from "./CodeLinksField.tsx";
import { type MessageContext, MessageView } from "./Messages.tsx";
import {
  blank,
  contentOf,
  draftProblems,
  failureAt,
  ownWords,
  type Staged,
  type StagedAnswer,
  sendable,
  staleChange,
  withoutAnswer,
  type WriteContent,
  type Writer,
  wordsRefused,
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

// describeAnswer names a staged answer by its ask's number, in the card's
// terms: declined, the suggestions picked with notes when words go beside
// them, or Other, or on an ask without suggestions, the answer written.
function describeAnswer(staged: StagedAnswer): string {
  const { answer, labels } = staged;
  const notes = answer.picks.length > 0 && ownWords(staged) !== undefined;
  const chosen = [
    ...answer.picks.map((pick) => quoted([labels[pick] ?? `#${pick + 1}`])),
    ...(answer.other ? [otherLabel] : []),
    ...(notes ? ["with notes"] : []),
  ];
  const what = answer.declined
    ? "Declined"
    : labels.length === 0
      ? ownWords(staged) === undefined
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

// Where Send takes the operator once the server accepts the message: nowhere,
// staying on the thread; back to the list; or on to the thread above or
// below.
export const destinations = ["stay", "list", "above", "below"] as const;
export type Destination = (typeof destinations)[number];

// What follows a message the server accepts: whether the thread is archived,
// and where the operator goes, which the archive does not change.
export interface AfterSending {
  to: Destination;
  archive: boolean;
}

// Each destination as After sending offers it: its arrow, the word the
// control shows where it has room, and what its option says it does, naming
// sending, since a phone's own picker shows the options without the
// control's name.
const destinationOptions: readonly {
  value: Destination;
  icon: IconName;
  shown: string;
  label: string;
}[] = [
  { value: "stay", icon: "stay", shown: "Stay", label: "After sending, stay on this thread" },
  { value: "list", icon: "arrow-left", shown: "List", label: "After sending, go back to the list" },
  {
    value: "above",
    icon: "arrow-up",
    shown: "Above",
    label: "After sending, open the thread above",
  },
  {
    value: "below",
    icon: "arrow-down",
    shown: "Below",
    label: "After sending, open the thread below",
  },
];

// Where this device keeps where to go after sending, and whether to archive
// the thread then.
export const afterSendingChoice = "agention.after-sending";
export const archiveAfterSendingChoice = "agention.archive-after-sending";

// Where an earlier release kept whether to go back after sending, which this
// device's choice carries on from: back to the list, or staying.
export const goBackChoice = "agention.go-back-after-sending";

// useAfterSending gives what follows a message the server accepts, choices
// this device keeps: back to the list, archiving nothing, unless they choose
// otherwise, or, with no destination kept, as the earlier release's choice to
// go back or stay was. It gives a way to change and keep them too.
export function useAfterSending(): [AfterSending, (after: AfterSending) => void] {
  const [wentBack] = useDeviceChoice(goBackChoice, true);
  const [to, keepTo] = useDeviceOption(
    afterSendingChoice,
    destinations,
    wentBack ? "list" : "stay",
  );
  const [archive, keepArchive] = useDeviceChoice(archiveAfterSendingChoice, false);
  const choose = (after: AfterSending) => {
    keepTo(after.to);
    keepArchive(after.archive);
  };
  return [{ to, archive }, choose];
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
  arrived,
  shown,
  text,
  setText,
  detail,
  setDetail,
  detailsShown,
  setDetailsShown,
  settles,
  setSettles,
  staged,
  stage,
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
  // Told what is staged as it is sent, which a refusal belongs to.
  sending: (staged: Staged | undefined) => void;
  // Told the sequence of each message the server accepts.
  wrote: (seq: number) => void;
  // Told, once a message lands, what was sent and the message the server
  // accepted, to go where After sending says (useLeaving).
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
  // What the thread page that opened this one after sending sent, which it
  // says beside Send, where its own would be.
  arrived: string | undefined;
  // The last message the operator has seen: on screen, or read or written
  // since the page last loaded.
  shown: number;
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  detail: string;
  setDetail: Dispatch<SetStateAction<string>>;
  // Whether the Details box shows, which the page holds beside the detail,
  // since a change or an edit that loads one shows it.
  detailsShown: boolean;
  setDetailsShown: Dispatch<SetStateAction<boolean>>;
  // Whether the message settles the thread, which the page holds beside the
  // text, since an edit or a change of a settling message loads it on.
  settles: boolean;
  setSettles: Dispatch<SetStateAction<boolean>>;
  staged: Staged | undefined;
  stage: Dispatch<SetStateAction<Staged | undefined>>;
  // Drops what is staged, with the text and detail a change or an edit
  // loaded.
  unstage: () => void;
  // Whether a change or an edit is loading the messages it needs, which holds
  // the composer until they arrive.
  loading: boolean;
  // How the missed messages of a stale write read, without actions.
  context: MessageContext;
  // The files the draft carries, which the page holds beside the text, since
  // an edit loads the files of the message it replaces.
  files: DraftFiles;
  // The message box, which the page's reply shortcut puts focus in.
  box: RefObject<HTMLTextAreaElement | null>;
  // Where the composer puts what its Send shortcut does, for the asks'
  // cards, whose fields' own Send shortcut does the same.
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
  // The message the draft was started from: the last one on screen when the
  // operator started typing, staging or recording, so a message that lands
  // meanwhile, or one the page has not shown, makes the write stale instead
  // of being answered unseen. Emptying the composer ends the draft, unless a
  // recording is still to become its text. A draft still in the composer when
  // a write lands counts from at least the message it wrote, and one the page
  // opened with counts from where it started, or from what the page shows when
  // that is earlier. The draft keeps it.
  const { holder } = held;
  const [basis, setBasis] = useState(() =>
    isEmptyThreadDraft(held.draft) ? undefined : Math.min(held.draft.basis, shown),
  );
  useEffect(() => {
    if (basis !== undefined) {
      holder.change((current) => (current.basis === basis ? current : { ...current, basis }));
    }
  }, [holder, basis]);
  const { pull_requests: pullRequests, branches } = held.draft;
  const empty = blank(text) && blank(detail) && files.files.length === 0 && !namesAny(held.draft);
  const codeLinks = useCodeLinksControl({ pull_requests: pullRequests, branches }, (update) =>
    holder.change(update),
  );
  const [dictating, setDictating] = useState(false);
  // A recording here or on an ask's card.
  const recording = dictating || recordingAnswer;
  useEffect(() => {
    setBasis((current) =>
      staged === undefined && empty && !recording ? undefined : (current ?? shown),
    );
  }, [staged, empty, recording, shown]);
  // How many drafts had ended as a recording started, so a transcript that
  // arrives after its draft was discarded is dropped rather than starting a
  // new one.
  const endedAtRecording = useRef(0);
  const [changed, setChanged] = useState<string>();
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
  // What keeps Send waiting: the files, a recording here or on an ask's card,
  // whose answer this Send sends, or a discard on its way.
  const waiting =
    sendWait(files.files, recording) ??
    (held.operation === "discard" ? "Waiting for the discard to finish." : undefined);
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

  // restage judges what is staged now, which sends next, by what landed since
  // it was staged: a stale write's missed messages, or the write that landed.
  // What they made impossible to send goes; anything staged since the page
  // last showed what is staged stays. It says what changed, if anything.
  const restage = (
    landed: Parameters<typeof staleChange>[1],
  ): { notice: string | undefined; left: Staged | undefined } => {
    const now = latest.current.staged;
    const change = staleChange(now, landed);
    if (change !== undefined) {
      stage((current) => (current === now ? change.left : current));
    }
    return { notice: change?.change, left: change === undefined ? now : change.left };
  };

  const write = async (content: WriteContent) => {
    // The draft as sent, which alone leaves it once the write lands.
    const submitted = holder.snapshot().draft;
    const sentDetail = detail;
    const sentStaged = staged;
    const sentFiles = fileIds;
    // The send's operation ends only by sent or resumed (answered), so
    // whatever happens after the wait, the page is never left holding a send
    // that is over.
    let answered = false;
    const settleWrite = async () => {
      // The write states the draft's revision, which it ends, keeping the
      // write's request id: the save waiting is cancelled, since what it would
      // save is being sent.
      const outcome = await files.carry(
        sentFiles,
        async () => {
          const forDraft = (requestId: string) => holder.forSend(requestId);
          return writer.missed === undefined
            ? writer.write(content, basis ?? shown, shown, forDraft)
            : writer.readAndWrite(content, forDraft);
        },
        (ended) => ended !== undefined && "written" in ended,
      );
      // A send refused as spent never lands: the page reads its draft again,
      // and the words go as a new write.
      const spent = outcome !== undefined && "failed" in outcome && spentRefusal(outcome.failed);
      if (outcome === undefined || !("written" in outcome)) {
        answered = true;
        holder.resumed({ spent });
      }
      if (outcome === undefined) {
        return;
      }
      if ("failed" in outcome) {
        expireRefused(files, outcome.failed, sentFiles);
        if (spent) {
          holder.readAgain();
        }
        return;
      }
      if ("missed" in outcome) {
        // What the missed messages made impossible to send goes, and the page
        // says what; the rest, the text, the detail and the files stay. What is
        // staged may be what was sent, with answers picked again since, or what
        // replaced it.
        const { notice } = restage(outcome.missed);
        if (notice !== undefined) {
          setChanged(notice);
        }
        return;
      }
      wrote(outcome.written);
      draftsEnded.current += 1;
      // Clear only what was sent: text typed meanwhile is a new draft, and so
      // are files added meanwhile. The draft drops the files sent now too,
      // before what is left of it is judged, rather than once the page next
      // renders, which may be after it has gone.
      files.sent(sentFiles);
      holder.keepUnsent(submitted);
      // The Details box folds with the detail it sent; one typed meanwhile
      // stays in sight.
      if (latest.current.detail === sentDetail) {
        setDetailsShown(false);
      }
      // What the write did judges what is staged now as missed messages do,
      // without a word: an answer picked again since to an ask it answered goes.
      restage([content]);
      // What is left is a draft of its own, on the revision the write left.
      setBasis((current) =>
        current === undefined ? undefined : Math.max(current, outcome.written),
      );
      answered = true;
      holder.sent(outcome.draft);
      const sent = sentStatus(sentStaged);
      setStatus(sent);
      onward(sent, outcome.written);
    };
    try {
      await settleWrite();
    } finally {
      if (!answered) {
        holder.resumed();
      }
    }
  };

  // send sends the draft as it stands, after a stale write too, so what the
  // operator changed since goes with it.
  const send = () => {
    setStatus("");
    setChanged(undefined);
    sending(staged);
    void write(contentOf(draft, staged));
  };

  // Its shortcuts, within its fields: Send, while Send can, which the asks'
  // cards' fields share, and one to leave it, for its heading, where the
  // page's own shortcuts act again.
  const heading = useRef<HTMLHeadingElement>(null);
  const sendIfCan = () => {
    if (canSend) {
      send();
    }
  };
  useLayoutEffect(() => {
    sendByKey.current = sendIfCan;
  });
  const fieldKeys = useFieldShortcuts("Composer", {
    send: sendIfCan,
    leaveComposer: () => heading.current?.focus(),
  });

  // After a stale write, a draft left to send goes again once the missed
  // messages are read; otherwise they are only marked read.
  const resend = changed === undefined && ready;

  const readMissed = async () => {
    const through = await writer.readMissed();
    if (through !== undefined) {
      setBasis(through);
    }
  };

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
    // A send on its way holds Discard, which the draft's holder would refuse.
    if (held.operation !== undefined) {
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
    },
  });
  // After sending sits beside Send, and drops below the row while dictation
  // records or has more to show there, so the row stays short at the foot of
  // a phone's screen.
  const afterOption = (
    <AfterSendingOption
      value={after}
      onChange={setAfter}
      disabled={moving}
      hadFocus={afterHadFocus}
    />
  );
  return (
    <section className="composer" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} ref={heading} tabIndex={-1}>
        Reply
      </h2>
      {writer.missed !== undefined && (
        <div className="notice warning stale" role="alert">
          <p>
            {writer.missed.length === 1 ? "A message was" : `${writer.missed.length} messages were`}{" "}
            added while you were writing. Your draft is kept.
            {changed !== undefined && ` ${changed} Choose again once you have read them.`}
          </p>
          <ol className="messages">
            {writer.missed.map((message) => (
              <li key={message.seq}>
                <MessageView message={message} context={context} />
              </li>
            ))}
          </ol>
          <button
            type="button"
            disabled={writer.pending || held.operation !== undefined}
            onClick={resend ? send : () => void readMissed()}
          >
            {resend ? "Mark these read and send again" : "Mark these read"}
          </button>
        </div>
      )}
      <form onSubmit={(event) => event.preventDefault()} onKeyDown={fieldKeys} noValidate>
        <DraftStatusLine
          state={held}
          holder={holder}
          hasDraft={!empty || staged !== undefined || settles}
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
        {/* A recording has its own Discard, so this one waits until the
            recording is done with. */}
        {(!empty || staged !== undefined || settles) && !dictation.busy && (
          <ConfirmButton
            label="Discard draft"
            confirmLabel="Discard"
            question="Discard this draft, with what it stages and its files?"
            disabled={writer.pending || loading || held.operation !== undefined}
            onConfirm={() => void discard()}
          />
        )}
        {/* What answers Send and dictation show beside them, as the row stays
            at the foot of the screen: a failure above them, and what was
            sent or heard after them. */}
        <div ref={actions} className="actions">
          {otherFailure !== undefined && (
            <div className="notice danger" role="alert">
              <p>{describeFailure(otherFailure)}</p>
            </div>
          )}
          {voiceOn && dictation.problem}
          <button
            type="button"
            disabled={!canSend}
            aria-describedby={waiting === undefined ? undefined : `${id}-hold`}
            onClick={send}
          >
            Send
          </button>
          <AttachButton draft={files} attach={attach} disabled={loading} />
          <CodeLinksButton control={codeLinks} disabled={loading} />
          {voiceOn && dictation.controls}
          {!dictation.busy && afterOption}
          {waiting !== undefined && (
            <p id={`${id}-hold`} className="hint hold">
              {waiting}
            </p>
          )}
          {said !== "" && <Status>{said}</Status>}
          {voiceOn && dictation.said}
        </div>
        {dictation.busy && afterOption}
      </form>
    </section>
  );
}

// AfterSendingOption is After sending, compact enough for the Send row at a
// phone's width: a pick list of where Send takes the operator, its arrow the
// way it goes, and a checkbox for archiving the thread first, which goes
// with any of them. It sits in that row, which stays at the foot of the
// screen, and below it while dictation shows its controls; no style can move
// a control out of that row, so moving it mounts it afresh. The one leaving
// records, in its layout cleanup, which of its controls had focus, before
// React removes it from the page; the one arriving gives that control focus
// back in the same commit's layout effects, before dictation's own focus
// moves run.
function AfterSendingOption({
  value,
  onChange,
  disabled,
  hadFocus,
}: {
  value: AfterSending;
  onChange: (value: AfterSending) => void;
  disabled: boolean;
  // The place among its controls of the one that had focus, or -1.
  hadFocus: RefObject<number>;
}) {
  const pair = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = pair.current;
    const controls = () => [...(element?.querySelectorAll<HTMLElement>("select, input") ?? [])];
    controls()[hadFocus.current]?.focus();
    hadFocus.current = -1;
    return () => {
      hadFocus.current = controls().findIndex((control) => control === document.activeElement);
    };
  }, [hadFocus]);
  const to = destinationOptions.find((option) => option.value === value.to);
  return (
    <div ref={pair} className="after-sending">
      {/* For the eye, where there is room: each control's name says it. */}
      <span className="caption" aria-hidden="true">
        After sending
      </span>
      <PickList
        icon={to?.icon ?? "arrow-left"}
        label="After sending"
        value={value.to}
        options={destinationOptions}
        disabled={disabled}
        choose={(chosen) => onChange({ ...value, to: chosen })}
      />
      <IconCheckbox
        icon="archive"
        shown="Archive"
        name="Archive after sending"
        checked={value.archive}
        disabled={disabled}
        onChange={(archive) => onChange({ ...value, archive })}
      />
    </div>
  );
}
