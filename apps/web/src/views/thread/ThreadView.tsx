import type {
  Message,
  ParticipantsResult,
  ThreadGetResult,
  ThreadDraft,
  ThreadSummary,
  ThreadsView,
  UnreadInput,
} from "@wayfarerlabs/agention-api";
import { isEmptyThreadDraft } from "@wayfarerlabs/agention-api";
import {
  Fragment,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { describeFailure, PageFailure, query, request, threadPath } from "../../api.ts";
import { useFilesInDraft } from "../../attach/attach.ts";
import {
  Loadable,
  PageHeading,
  PathPart,
  SettledMark,
  Tags,
  ThreadTitle,
  usePageTitle,
} from "../../components.tsx";
import { useAction, useFresh, useReading, useStillOpen } from "../../data.ts";
import { threadKey } from "../../drafts/device.ts";
import type { DraftState } from "../../drafts/draft-state.ts";
import type { DraftHolder } from "../../drafts/holder.ts";
import { useDraft } from "../../drafts/use-draft.ts";
import {
  AbsenceReason,
  absenceOf,
  plural,
  asksOutcomeWords,
  Spoken,
  threadWhereabouts,
  Time,
} from "../../format.tsx";
import { Icon, Mark } from "../../icons.tsx";
import { useShortcuts } from "../../keyboard.tsx";
import { takeNotice } from "../../notice.ts";
import { useDraftsMoved } from "../../old-format/drafts.ts";
import {
  Link,
  listHref,
  navigate,
  sessionHref,
  threadPathParts,
  useListView,
} from "../../router.tsx";
import { useVoiceOn } from "../../voice/Dictation.tsx";
import { SessionPageLink } from "../session-page-link.tsx";
import { Composer, useAfterSending } from "./Composer.tsx";
import { ThreadCodeLinks } from "./CodeLinks.tsx";
import { ThreadFiles } from "./files/FileList.tsx";
import { HeldOffer } from "./HeldOffer.tsx";
import { covers, openingPoint, useHold } from "./hold.ts";
import {
  isUnread,
  jumpStops,
  type LoadedThread,
  type Place,
  readThrough,
  threadOrder,
  useThread,
} from "./loading.ts";
import {
  focusedMessage,
  type MessageContext,
  MessageList,
  mine,
  offersMarks,
  suggestionChoices,
} from "./Messages.tsx";
import { actOn } from "../list/actions.ts";
import { returnToList, useLeaving } from "./leaving.ts";
import { useSeen } from "./seen.ts";
import { liveAtPoint } from "./thread-at.ts";
import { ThreadBar } from "./ThreadBar.tsx";
import {
  keptParts,
  linksLeft,
  loadedFrom,
  type Staged,
  type StagedAnswer,
  staleChange,
  type ThreadTarget,
  useWriter,
  wordsFailure,
} from "./writer.ts";

// answerFirst says which ask to answer or decline before archiving.
const answerFirst = (ask: number) => `Answer or decline ask ${ask} first.`;

// The thread page follows email: what the operator has seen is read,
// answering happens on the message that asked, sent by the composer, and the ways off
// the page and the action on the thread as a whole sit in the bar at its
// foot (ThreadBar), under the composer's Send row. While the operator writes,
// the thread holds still (useHold).

// ThreadView is a thread's page, by the thread's number, opened at a message
// when its address names one (at).
export function ThreadView({ id, at }: { id: number; at?: number | undefined }) {
  // The list the page returns to, which the list beside it side by side can
  // change while it is open.
  const origin = useListView();
  // What the thread page that opened this one after sending left to say: what
  // it sent, which the composer says beside Send. It is taken at once, before
  // the thread loads, so none is left for a later page.
  const [arrived, setArrived] = useState<string>();
  useEffect(() => {
    const notice = takeNotice("thread");
    if (notice !== undefined) {
      setArrived(notice);
    }
  }, []);
  const loaded = useThread(id, at);
  // The operator's draft of a reply, which the server keeps.
  const draft = useDraft<ThreadDraft>(threadKey(id), emptyReply);
  // Whether the messages the operator archived are unfolded.
  const [unfolded, setUnfolded] = useState(false);
  // The page first shows once the thread and its draft load (useDraft waits
  // readWait at most for the draft), and then stays shown.
  // Reading waits for the same decision, so nothing is read while the page
  // still shows it loading.
  // Old format (agention#218): it waits for drafts under old keys to move too (useDraftsMoved).
  const draftsMoved = useDraftsMoved();
  // Browser drafts (remove 30 days after P1 ships): once the thread has
  // loaded, a draft this browser kept of it before the server kept drafts is
  // the page's to save (claimLegacy), and the page shows once it has claimed
  // it. Old format (agention#218): it waits for the move first (draftsMoved).
  const { holder } = draft;
  const [claimed, setClaimed] = useState(false);
  useEffect(() => {
    if (loaded.data !== undefined && draftsMoved && !claimed) {
      holder.claimLegacy();
      setClaimed(true);
    }
  }, [loaded.data, draftsMoved, claimed, holder]);
  const opened = useRef(false);
  // A page opening on a draft shows the thread at the draft's point, which it
  // can work out only once it holds every message after the point (covers),
  // so it loads them first and shows once it has them.
  const opening =
    loaded.data === undefined || !draft.ready
      ? undefined
      : openingPoint(draft.draft, loaded.data.thread.last_seq);
  const { hold: holdSpan } = loaded;
  useEffect(() => {
    if (!opened.current && opening !== undefined) {
      holdSpan(opening);
    }
  }, [opening, holdSpan]);
  const whole =
    loaded.data !== undefined &&
    (opening === undefined || covers(loaded.data.messages, opening, loaded.data.thread.last_seq));
  // Browser drafts (remove 30 days after P1 ships): the condition's claimed.
  if (loaded.data !== undefined && claimed && draft.ready && whole) {
    opened.current = true;
  }
  const revealed = opened.current;
  // The newest message the page has: the last loaded, or a later one the
  // operator wrote before the log caught up with it, those folded away
  // included, since the operator archived them. With nothing held, a write
  // states it as the latest it has seen (useHold).
  const shown = Math.max(loaded.data?.messages.at(-1)?.seq ?? 0, loaded.reached);
  usePageTitle(loaded.data === undefined ? `#${id}` : `#${id} ${loaded.data.thread.title}`);
  return (
    <Loadable
      data={revealed ? loaded.data : undefined}
      failure={loaded.failure}
      retry={loaded.refresh}
    >
      {(data) => (
        <ThreadPage
          data={data}
          at={at}
          origin={origin}
          shown={shown}
          revealed={revealed}
          loaded={loaded}
          unfolded={unfolded}
          setUnfolded={setUnfolded}
          arrived={arrived}
          draft={draft}
        />
      )}
    </Loadable>
  );
}

function ThreadPage({
  data,
  at,
  origin,
  shown,
  revealed,
  loaded,
  unfolded,
  setUnfolded,
  arrived,
  draft,
}: {
  data: LoadedThread;
  at: number | undefined;
  origin: ThreadsView;
  shown: number;
  revealed: boolean;
  loaded: ReturnType<typeof useThread>;
  unfolded: boolean;
  setUnfolded: (unfolded: boolean) => void;
  arrived: string | undefined;
  draft: DraftState<ThreadDraft> & { holder: DraftHolder<ThreadDraft> };
}) {
  const { thread, participants, marks } = data;
  const { reach, refresh, show } = loaded;
  const target: ThreadTarget = useMemo(
    () => ({ id: thread.id, agent: thread.agent, session: thread.session }),
    [thread.id, thread.agent, thread.session],
  );
  const written = useCallback(
    (through?: number) => {
      if (through !== undefined) {
        reach(through);
      }
      refresh();
    },
    [reach, refresh],
  );
  const writer = useWriter(target, written);
  // What follows a message the server accepts.
  const [after, setAfter] = useAfterSending();
  const unread = useAction();
  const archive = useAction();
  const marking = useAction();
  // The draft, every part of which the server keeps: the composer's text and
  // detail; whether its Details box shows, which once opened, or once a change
  // or an edit loads a detail into it, stays while it is in use, emptied or
  // not, until a write empties it or the change or edit is removed; whether
  // its message settles the thread, which a change or an edit of the settling
  // message that is the thread's latest loads on, so its replacement settles
  // again unless the operator turns it off; what is staged; its files; and
  // its pull requests and branches.
  const { holder } = draft;
  const { text, detail, details_open: detailsShown, settles, staged } = draft.draft;
  // The asks whose cards are recording their own words, and whether the
  // composer's dictation records, which hold the thread as a draft does.
  const [answersRecording, setAnswersRecording] = useState<ReadonlySet<number>>(new Set());
  const [dictating, setDictating] = useState(false);
  // The point the page last showed what arrived from, until focus moves to
  // what it showed.
  const [showedFrom, setShowedFrom] = useState<number>();
  // The thread as it stood at the point the draft was written against, while
  // there is one, and the messages after it.
  const hold = useHold({
    loaded: data.messages,
    last: thread.last_seq,
    shown,
    draft: draft.draft,
    holder,
    recording: dictating || answersRecording.size > 0,
    span: loaded.hold,
    showed: setShowedFrom,
  });
  const { messages, newest } = hold;
  // Where focus goes in place of a message that waits after the point: the
  // offer's first button, at the messages' foot or, after a refused send, in
  // the composer.
  const offer = useRef<HTMLButtonElement>(null);
  // The messages the page shows as they stand, which a change judges once its
  // asks load. It is set as the page renders, as the composer's own is, since
  // the change reads it after a wait that a refresh can end; a refresh can
  // still land one render too late to count.
  const shownNow = useRef(messages);
  shownNow.current = messages;
  const pointNow = useRef(hold.point);
  pointNow.current = hold.point;
  // The agent's messages that were unread when the page showed them stay
  // marked new and unread until the operator leaves the page.
  const fresh = useFresh(
    useMemo(
      () => messages.filter((message) => isUnread(message, marks)).map((message) => message.seq),
      [messages, marks],
    ),
  );
  const setText = useDraftPart(holder, "text");
  const setDetail = useDraftPart(holder, "detail");
  const setDetailsShown = useDraftPart(holder, "details_open");
  const setSettles = useDraftPart(holder, "settles");
  const setStaged = useCallback(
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
  const voiceOn = useVoiceOn();
  // How many drafts have ended, sent or discarded, which the composer counts.
  const draftsEnded = useRef(0);
  // What the composer's Send shortcut does, which the composer keeps current.
  const sendByKey = useRef(() => {});
  // The draft's files; a draft loaded from elsewhere, or discarded, brings
  // its own, and the composer opens afresh on it.
  const { files, replacements } = useFilesInDraft(holder, target);
  // Kept files belong to the replacement staged, which loaded them, so they
  // go once none is staged: removed, sent, or dropped by what landed since.
  // They go before the page paints, so it never shows them unstaged.
  const { dropKept } = files;
  useLayoutEffect(() => {
    if (staged?.replaces === undefined) {
      dropKept();
    }
  }, [staged, dropKept]);
  // A refusal of an answer's own words belongs to the answers sent: it shows
  // while they stay staged as they were sent, and goes once they change.
  const [sentStaged, setSentStaged] = useState<Staged>();
  // The messages the operator wrote on this page.
  const [writtenHere, setWrittenHere] = useState<ReadonlySet<number>>(new Set());
  // The operator is every thread's audience, so its open asks are open to
  // them.
  const openCount = thread.open_asks.count;
  // Archive all archives through the newest message shown, so it waits only
  // for an ask open at or before it, as the server refuses.
  const archiveWaits =
    hold.point === undefined
      ? openCount > 0
      : (thread.open_asks.earliest?.seq ?? Number.POSITIVE_INFINITY) <= hold.point;
  // How many times the operator has asked why Archive all waits, by pressing
  // it or e, since the asks open to them last closed.
  const [archiveAsked, setArchiveAsked] = useState(0);
  if (!archiveWaits && archiveAsked !== 0) {
    setArchiveAsked(0);
  }
  // archiveHint says which ask to answer or decline before archiving through
  // a message: the earliest open to the operator, when it is in that message
  // or before it.
  const archiveHint = (seq: number) => {
    const earliest = thread.open_asks.earliest;
    return earliest !== undefined && earliest.seq <= seq ? answerFirst(earliest.number) : undefined;
  };

  // Marking unread from a message returns to the list, and archiving all of
  // the thread goes where Auto-advance says, as email does, so the page does
  // not read the thread again at once; the page they leave is replaced, so
  // going back does not either. One that lands after the operator moved on to
  // another page leaves them there. Archiving through a message stays on the
  // page. Going to the list goes to it as it stands once the change lands
  // (returnToList), which side by side the list beside the thread may have
  // changed meanwhile.
  const stillOpen = useStillOpen();
  // The message the latest mark from a message was made from, and the mark.
  const [markedFrom, setMarkedFrom] = useState<{ seq: number; mark: "unread" | "archive" }>();
  const leaveWith = async (
    action: ReturnType<typeof useAction>,
    change: (csrf: string | undefined) => Promise<unknown>,
    onward: () => void = returnToList,
  ) => {
    const done = await action.run(change);
    if (done !== undefined && stillOpen()) {
      onward();
    }
  };
  // Archiving reads the thread through the message it archives through, since
  // acting on a thread reads it, both in one request, as the list's Mark read
  // and archive: the server keeps the thread as it is while an ask open to
  // the operator sits at or before that message, which the page says as it
  // says why it waits.
  const archiveAndRead = async (csrf: string | undefined, through: number) => {
    const done = await actOn("read_and_archive", [{ thread_id: target.id, through }], csrf);
    const [kept] = done.kept;
    if (kept !== undefined) {
      const [ask] = kept.open_asks;
      throw new PageFailure(
        ask === undefined ? "Answer or decline the asks open to you first." : answerFirst(ask),
      );
    }
    return done;
  };
  // Reading's stop, for the page leaving a thread it archived, set once
  // reading is.
  const stopReading = useRef(() => {});
  // Thread above and Thread below, Archive all and a send's way on
  // (useLeaving).
  const ways = useLeaving({
    target,
    // While messages wait after the point, Archive all archives through it.
    last: hold.point !== undefined && hold.held > 0 ? hold.point : data.thread.last_seq,
    later: hold.held === 0 && data.later,
    loadFailure: loaded.failure,
    show,
    archive,
    unread,
    marking: markedFrom !== undefined,
    clearMarking: () => setMarkedFrom(undefined),
    archiveAndLeave: (through, onward) =>
      leaveWith(archive, (csrf) => archiveAndRead(csrf, through), onward),
    stopReading: () => stopReading.current(),
    showArchived: refresh,
    stillOpen,
    sendPending: writer.pending,
    after,
  });
  const { busy, archiveAll, openNeighbor, onwardFailure: failedOnward } = ways;
  // Archiving through a message stays on the page, where the messages
  // archived fold away, and focus moves to the fold.
  const fold = useRef<HTMLButtonElement>(null);
  const [toFold, setToFold] = useState(false);
  const archiveThrough = async (message: Message) => {
    setMarkedFrom({ seq: message.seq, mark: "archive" });
    const done = await archive.run((csrf) => archiveAndRead(csrf, message.seq));
    if (done !== undefined) {
      setUnfolded(false);
      setToFold(true);
      refresh();
    }
  };
  // Why the latest mark from a message failed.
  const markFailure =
    markedFrom === undefined
      ? undefined
      : markedFrom.mark === "archive"
        ? archive.failure
        : unread.failure;
  const archivedThrough = marks.archived_through;
  // A message the operator writes while the thread is archived for them is
  // archived with the rest, but stays in view until they leave the page.
  const keptInView = [...writtenHere].filter((seq) => seq <= archivedThrough);
  // The page marks new, with the closed envelope, the messages that were unread
  // when it showed them, until the archive mark covers them: a message archived
  // since folds away. Reading does not unmark them; what is unread now is the
  // marks' to say.
  const markedNew = useMemo(
    () => new Set([...fresh].filter((seq) => seq > archivedThrough)),
    [fresh, archivedThrough],
  );
  // The messages archived fold into one line at the top, once the earliest
  // message loaded is one of them or follows them.
  const folding = archivedThrough > 0 && (messages[0]?.seq ?? 1) <= archivedThrough + 1;
  useLayoutEffect(() => {
    if (toFold && folding) {
      fold.current?.focus();
      setToFold(false);
    }
  }, [toFold, folding]);
  const listed =
    folding && !unfolded
      ? messages.filter(
          (message) => message.seq > archivedThrough || keptInView.includes(message.seq),
        )
      : messages;
  // The archived divider leads the first message listed after the archive
  // mark while the messages archived are unfolded; folded, their fold marks
  // where they end. It shows only where the mark meets the messages loaded,
  // which is when they fold, and never while nothing listed follows it.
  const firstAfterArchived =
    unfolded && folding ? listed.find((message) => message.seq > archivedThrough)?.seq : undefined;

  // Reading means seen: the read mark moves through the run of messages the
  // operator has seen after it (useSeen), never through what is folded away
  // or waits after the point, which have no end on screen to see. What is
  // archived counts as read, as it does for what is unread, so what the page
  // saw at or before either mark is read already, and stays so for the page
  // should the read mark go back.
  const bar = useRef<HTMLElement>(null);
  const seen = useSeen(
    listed.map((message) => message.seq),
    readThrough(marks),
    bar,
  );
  const reading = useReading(
    useMemo(
      // Each answer of the thread's is a new look, which retries a failed mark.
      () =>
        revealed
          ? { through: seen.through ?? 0, read: readThrough(data.marks), now: seen.now }
          : undefined,
      [seen.through, seen.now, data, revealed],
    ),
    (through, csrf) =>
      request<ParticipantsResult>("POST", threadPath(thread.id, "/read"), {
        csrf,
        body: { through },
      }),
    refresh,
  );
  stopReading.current = reading.stop;
  // Every read the page started, as it reads what the operator saw and by
  // Mark read, which a mark unread landing first would see undone.
  const readsPending = reading.pending || marking.pending;
  const leaving = busy || readsPending;

  // focusOn shows a message, loading its page when needed and unfolding the
  // messages archived when it is among them, which leaves the archive mark as
  // it is, then moves focus to it, or to an ask's card on it. When that load
  // fails, focus stays where it is, and a later load never moves it.
  const [focusing, setFocusing] = useState<{ place: Place; failedBefore: unknown }>();
  // The place focus waits to move to while it waits after the point.
  const awaiting = useRef<Place>(undefined);
  const focusOn = useCallback(
    (place: Place) => {
      // A message after the point waits behind the offer, which takes focus
      // until it shows the message.
      const point = pointNow.current;
      if (point !== undefined && place.seq > point) {
        awaiting.current = place;
        offer.current?.focus();
        return;
      }
      setFocusing({ place, failedBefore: loaded.failure });
      show(place.seq);
    },
    [show, loaded.failure],
  );
  useLayoutEffect(() => {
    if (focusing === undefined) {
      return;
    }
    const { place, failedBefore } = focusing;
    if (loaded.failure !== undefined && loaded.failure !== failedBefore) {
      setFocusing(undefined);
    } else if (listed.some((message) => message.seq === place.seq)) {
      document
        .getElementById(place.ask === undefined ? `message-${place.seq}` : `ask-${place.ask}`)
        ?.focus();
      setFocusing(undefined);
    } else if (messages.some((message) => message.seq === place.seq)) {
      // Loaded but folded away: focus waits for it to show.
      setUnfolded(true);
    }
  }, [focusing, messages, listed, loaded.failure, setUnfolded]);
  // Once the page shows what arrived, focus moves to the place it waited for,
  // or else to the first message shown, since the offer that had it goes. A
  // point that moves past the place without showing, as a draft loaded from
  // another device brings, or clears, leaves no place waiting.
  useEffect(() => {
    if (showedFrom === undefined) {
      const waiting = awaiting.current;
      if (waiting !== undefined && (hold.point === undefined || hold.point >= waiting.seq)) {
        awaiting.current = undefined;
      }
      return;
    }
    if (hold.point !== undefined && hold.point <= showedFrom) {
      return;
    }
    setShowedFrom(undefined);
    const first = listed.find((message) => message.seq > showedFrom);
    const place = awaiting.current ?? (first === undefined ? undefined : { seq: first.seq });
    awaiting.current = undefined;
    if (place !== undefined) {
      focusOn(place);
    }
  }, [showedFrom, hold.point, focusOn, listed]);

  // An address naming a message, /t/123.4, moves focus to it as it opens,
  // which brings it into view, and again each time the address comes to name
  // another; one naming a message past the thread's latest opens the thread
  // as usual.
  const openedAt = useRef<number>(undefined);
  useEffect(() => {
    if (at !== openedAt.current) {
      openedAt.current = at;
      if (at !== undefined && at <= thread.last_seq) {
        focusOn({ seq: at });
      }
    }
  }, [at, thread.last_seq, focusOn]);

  // The jump to unread goes to its next stop after the last it went to,
  // starting after what the operator had read when the page opened and
  // wrapping round. Reaching messages not loaded, it shows them and looks
  // again once they load; when that load fails, or would load nothing, the
  // press ends there.
  const jump = useMemo(() => jumpStops(data, messages, hold.point), [data, messages, hold.point]);
  const [openedThrough] = useState(() => readThrough(data.marks));
  const jumped = useRef<Place>(undefined);
  const [seeking, setSeeking] = useState<{ failedBefore: unknown }>();
  useEffect(() => {
    if (seeking === undefined) {
      return;
    }
    if (loaded.failure !== undefined && loaded.failure !== seeking.failedBefore) {
      setSeeking(undefined);
      return;
    }
    const from = jumped.current;
    const next =
      jump.stops.find((stop) =>
        from === undefined ? stop.seq > openedThrough : threadOrder(stop, from) > 0,
      ) ?? jump.stops[0];
    if (next?.load !== undefined) {
      if (!show(next.load) && !loaded.loading) {
        setSeeking(undefined);
      }
      return;
    }
    setSeeking(undefined);
    if (next !== undefined) {
      jumped.current = next;
      focusOn(next);
    }
  }, [seeking, jump, openedThrough, show, focusOn, loaded.failure, loaded.loading]);
  // Its label says where it goes, and how many there are: unread messages
  // while there are any, otherwise the open asks it goes round.
  const jumpTo =
    jump.unread > 0
      ? { label: "Jump to unread", count: jump.unread, one: "unread message" }
      : jump.asks > 0
        ? { label: "Jump to open ask", count: jump.asks, one: "open ask" }
        : undefined;

  // Mark read reads the thread through the newest message shown, the point
  // while messages wait after it, whatever the operator has seen of it.
  const unreadShown = messages.some((message) => isUnread(message, marks));
  // Once a mark unread has begun, it reads nothing, which could land after it.
  const markRead = async () => {
    if (!unreadShown || marking.pending || unreadHeld.current) {
      return;
    }
    const done = await marking.run((csrf) =>
      request<ParticipantsResult>("POST", threadPath(thread.id, "/read"), {
        csrf,
        body: { through: newest },
      }),
    );
    if (done !== undefined) {
      refresh();
    }
  };

  const find = useCallback(
    (seq: number) => messages.find((message) => message.seq === seq),
    [messages],
  );
  // Mark unread from here, from a message's options or U.
  const markUnread = (message: Message) => {
    unreadHeld.current = true;
    reading.stop();
    setMarkedFrom({ seq: message.seq, mark: "unread" });
    void leaveWith(unread, (csrf) =>
      request<ParticipantsResult>("POST", threadPath(target.id, "/unread"), {
        csrf,
        body: { from: message.seq } satisfies UnreadInput,
      }),
    );
  };
  // U marks the thread unread from the message that holds focus; with none,
  // from the first live one the page marks unread, so the thread is unread
  // again as it was on opening; or with none, from the agent's latest
  // loaded; and only while that message offers Mark unread from here, by its
  // sequence.
  // It waits until every read mark the page started has settled, since one
  // landing after it would undo it, then looks again at the message as the
  // page shows it then, and starts nothing while the page is on its way
  // elsewhere (busy), as while a mark from a message or Archive all is under
  // way. It is held from the press, so a second press before the page
  // renders again starts no other. The page reads on until the mark goes
  // ahead, which stops it, so one that does not, as when the message was
  // replaced meanwhile, leaves the page reading what it shows.
  const [unreadAsked, setUnreadAsked] = useState<number>();
  const unreadHeld = useRef(false);
  useEffect(() => {
    if (unreadAsked === undefined && !unread.pending) {
      unreadHeld.current = false;
    }
  });
  useEffect(() => {
    if (unreadAsked === undefined || readsPending) {
      return;
    }
    setUnreadAsked(undefined);
    const from = find(unreadAsked);
    if (!busy && from !== undefined && offersMarks(from, archivedThrough)) {
      markUnread(from);
    }
  }, [unreadAsked, readsPending]);
  const markUnreadByKey = () => {
    if (unreadHeld.current || busy) {
      return;
    }
    const focused = focusedMessage();
    const from =
      focused !== undefined
        ? find(focused)
        : (messages.find((message) => message.live && markedNew.has(message.seq)) ??
          messages.findLast((message) => message.live && !mine(message)));
    if (from !== undefined && offersMarks(from, archivedThrough)) {
      unreadHeld.current = true;
      setUnreadAsked(from.seq);
    }
  };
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
  const composing = (current: ThreadDraft, uploads: number) =>
    !isEmptyThreadDraft(current) || uploads > 0;
  const drafting = composing(draft.draft, files.files.length);
  // The page's uploads as it last rendered, for a judgement after a wait.
  const uploadsNow = useRef(files.files.length);
  uploadsNow.current = files.files.length;
  const loading = useAction();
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
    setSettles(message.settles === true && message.seq === thread.last_seq);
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
    if (staged?.replaces !== undefined) {
      setText("");
      setDetail("");
      setDetailsShown(false);
      setSettles(false);
      holder.change((current) => ({ ...current, ...linksLeft(current) }));
    }
    setStaged(undefined);
  };
  const context: MessageContext = {
    target,
    origin,
    find,
    addressed: at,
    actions: {
      staged,
      stage: setStaged,
      drafting,
      loading: loading.pending,
      wordsFailure: (ask) =>
        staged !== undefined && staged === sentStaged
          ? wordsFailure(writer.failure, staged, ask)
          : undefined,
      voiceOn,
      writing: writer.pending,
      draftsEnded: () => draftsEnded.current,
      send: () => sendByKey.current(),
      recording: (ask, active) =>
        setAnswersRecording((current) => {
          if (current.has(ask) === active) {
            return current;
          }
          const next = new Set(current);
          if (active) {
            next.add(ask);
          } else {
            next.delete(ask);
          }
          return next;
        }),
      changeAnswers: (message) => void changeAnswers(message),
      edit: (message) =>
        replace(message, { kind: "edit", replaces: message.seq, kept: keptParts(message) }),
      markUnread,
      archiveThrough: (message) => void archiveThrough(message),
      archiveHint: (message) => archiveHint(message.seq),
      archivedThrough,
      markingHeld: leaving,
      markFailure:
        markedFrom === undefined || markFailure === undefined
          ? undefined
          : {
              seq: markedFrom.seq,
              action: markedFrom.mark === "archive" ? "Archiving" : "Marking unread",
              failure: markFailure,
            },
    },
    // The agent's read mark: the session is the thread's requester.
    agentRead: participants.find((each) => each.role === "requester")?.read_through ?? 0,
  };

  // Archive all, by its button or e: nothing while the page is leaving,
  // and while an ask is open to the operator, why it waits.
  const pressArchive = () => {
    if (leaving) {
      return;
    }
    if (archiveWaits) {
      setArchiveAsked((count) => count + 1);
    } else {
      archiveAll();
    }
  };

  // The thread page's shortcuts each do what a control on it does, and only
  // while that control could; choosing a suggestion picks it as a press of
  // its control does, and moves focus there.
  const composerBox = useRef<HTMLTextAreaElement>(null);
  useShortcuts("Thread", {
    backToList: () => navigate(listHref(origin)),
    reply: () => composerBox.current?.focus(),
    archive: pressArchive,
    markThreadRead: () => void markRead(),
    markUnreadFrom: markUnreadByKey,
    openAbove: () => void openNeighbor("above"),
    openBelow: () => void openNeighbor("below"),
    jump: () => {
      if (jumpTo !== undefined) {
        setSeeking({ failedBefore: loaded.failure });
      }
    },
    choose: (key) => {
      const choice = suggestionChoices()[Number(key) - 1];
      choice?.click();
      choice?.focus();
    },
  });

  const tags = thread.credential_active ? [] : [{ label: "No active credential" }];
  return (
    <article>
      <header className="thread-header">
        <div className="thread-title">
          <PageHeading>
            <ThreadTitle thread={thread} />
          </PageHeading>
          {thread.archived && <Mark icon="archive" label="Archived" />}
        </div>
        {/* Where the thread is: each part opens the list narrowed to it,
            and beside the session, a small link opens its own page. */}
        <p className="where">
          {threadPathParts(thread, origin).map((part) => (
            <Fragment key={part.kind}>
              <Link to={part.href}>
                <PathPart kind={part.kind}>{part.label}</PathPart>
              </Link>
              {part.kind === "session" && (
                <SessionPageLink agent={thread.agent} session={thread.session} />
              )}{" "}
            </Fragment>
          ))}
          · started <Time value={thread.created_at} />
        </p>
        {thread.settled_by !== undefined && (
          <p className="thread-status settled">
            <SettledMark thread={thread} /> <Time value={thread.updated_at} />
          </p>
        )}
        {asksOutcomeWords(thread) !== undefined && (
          <p className="muted thread-status">{asksOutcomeWords(thread)}</p>
        )}
        {thread.stranded === true && <Stranded thread={thread} />}
        {tags.length > 0 && <Tags tags={tags} />}
        {(jumpTo !== undefined || unreadShown) && (
          <div className="actions">
            {jumpTo !== undefined && (
              <button type="button" onClick={() => setSeeking({ failedBefore: loaded.failure })}>
                <Spoken
                  shown={`${jumpTo.label} (${jumpTo.count})`}
                  spoken={`${jumpTo.label}, ${plural(jumpTo.count, jumpTo.one)}`}
                />
              </button>
            )}
            {unreadShown && (
              <button
                type="button"
                className="secondary"
                disabled={marking.pending}
                onClick={() => void markRead()}
              >
                Mark read
              </button>
            )}
          </div>
        )}
        {failedOnward !== undefined && <HeadFailure {...failedOnward} />}
        <HeadFailure action="Reading this thread" failure={reading.failure} />
        <HeadFailure action="Marking this thread read" failure={marking.failure} />
      </header>

      <ThreadFiles target={target} totals={data.files} showMessage={(seq) => focusOn({ seq })} />
      <ThreadCodeLinks pullRequests={data.pull_requests} branches={data.branches} origin={origin} />

      {/* The session named leads to its page, which shows its credentials
          and any registration waiting to be approved onto it. */}
      {!thread.credential_active && (
        <p className="notice">
          <Link to={sessionHref(thread.agent, thread.session)}>
            {thread.agent}/{thread.session}
          </Link>{" "}
          has no active credential, so the agent cannot read what you write until a registration for
          this session is approved.
        </p>
      )}

      <section aria-label="Messages">
        {folding && (
          <button
            ref={fold}
            type="button"
            className="fold"
            aria-expanded={unfolded}
            onClick={() => setUnfolded(!unfolded)}
          >
            <Icon name="archive" />
            <span className="fold-label">
              {plural(archivedThrough - keptInView.length, "archived message")}
            </span>
            <Icon name="expand" />
          </button>
        )}
        {data.earlier && (!folding || unfolded) && (
          <button type="button" className="secondary more" onClick={loaded.earlier}>
            Show earlier messages
          </button>
        )}
        <MessageList
          messages={listed}
          unread={markedNew}
          context={context}
          firstAfterArchived={firstAfterArchived}
          endOf={seen.endOf}
        />
        <HeadFailure action="Loading that message" failure={loading.failure} />
        {!hold.alert && <HeldOffer hold={hold} thread={thread.id} focus={offer} />}
        {data.later && hold.point === undefined && (
          <button type="button" className="secondary more" onClick={loaded.later}>
            Show later messages
          </button>
        )}
      </section>

      <Composer
        key={replacements}
        draft={draft}
        writer={writer}
        sending={setSentStaged}
        wrote={(seq) => setWrittenHere((current) => new Set([...current, seq]))}
        arrived={arrived}
        hold={hold}
        offer={offer}
        onDictating={setDictating}
        after={after}
        setAfter={setAfter}
        onward={ways.sentOnward}
        moving={ways.moving}
        onwardFailure={failedOnward && failedWords(failedOnward.action, failedOnward.failure)}
        text={text}
        setText={setText}
        detail={detail}
        setDetail={setDetail}
        detailsShown={detailsShown}
        setDetailsShown={setDetailsShown}
        settles={settles}
        setSettles={setSettles}
        staged={staged}
        stage={setStaged}
        unstage={unstage}
        loading={loading.pending}
        context={{ target, origin, find }}
        files={files}
        box={composerBox}
        sendByKey={sendByKey}
        recordingAnswer={answersRecording.size > 0}
        voiceOn={voiceOn}
        draftsEnded={draftsEnded}
      />
      <ThreadBar
        origin={origin}
        busy={busy}
        leaving={leaving}
        asksOpen={archiveWaits}
        openNeighbor={(direction) => void openNeighbor(direction)}
        onArchive={pressArchive}
        whyAsked={archiveAsked}
        bar={bar}
      />
    </article>
  );
}

// Stranded says, on a stranded thread, why its session has not read the
// operator's latest messages: it stopped, with its outcome, or it is quiet,
// with when it was last seen. A session with no active credential is
// explained by the notice under the head.
function Stranded({ thread }: { thread: ThreadSummary }) {
  const absence = absenceOf(threadWhereabouts(thread));
  if (absence === undefined || absence.kind === "credential") {
    return null;
  }
  return (
    <p className="muted stranded">
      Its session has not read your latest messages: <AbsenceReason absence={absence} />.
    </p>
  );
}

// failedWords says which action on the thread failed, and why.
const failedWords = (action: string, failure: unknown) =>
  `${action} failed: ${describeFailure(failure)}`;

// HeadFailure says which action on the thread failed, and why.
function HeadFailure({ action, failure }: { action: string; failure: unknown }) {
  return failure === undefined ? null : (
    <div className="notice danger" role="alert">
      <p>{failedWords(action, failure)}</p>
    </div>
  );
}

// An empty reply's draft, which counts from the message the composer starts
// it at.
const emptyReply = (): ThreadDraft => ({
  text: "",
  detail: "",
  details_open: false,
  settles: false,
  basis: 0,
  files: [],
  pull_requests: [],
  branches: [],
  waiting: [],
});

// useDraftPart gives a setter of one part of the draft, as a state's setter
// is, which changes nothing when the part stays as it is.
function useDraftPart<K extends "text" | "detail" | "details_open" | "settles">(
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
