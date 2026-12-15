import { useEffect, useRef, useState } from "react";
import { PageFailure } from "../../api.ts";
import { type Action, useAction } from "../../data.ts";
import { leaveNotice } from "../../notice.ts";
import { currentListView, listHref, navigate } from "../../router.tsx";
import { threadHref } from "../../routes.ts";
import type { FoundIn } from "../list/follow-open.ts";
import type { ListedThread } from "../list/listing.ts";
import type { AfterSending } from "./AfterSending.tsx";
import type { FinishDestination } from "./finishing.ts";
import { type Direction, neighborIn, neighborsQuery } from "./neighbor-thread.ts";
import type { ThreadTarget } from "./writer.ts";

// The ways a thread's page leaves for another: Thread above and Thread below;
// finishing the thread, which goes where finishing goes (finishing.ts), as
// Archive all, Snooze, Mark unread from here, and Archive through here on the
// latest message do; and a send's way on as After sending says, moving on there or
// staying, archiving the thread first when it says so. One rule holds for
// them all: while a way on is under way, or a send that will archive the
// thread or take the page somewhere is on its way, no other way on starts,
// and a send's own way on, once it lands, waits only for the others. Each
// leaves only if the page is still open once it is ready to.

// returnToList leaves the thread page for the list it returns to, as it
// stands when called, replacing the page's history entry, so going back does
// not open the thread again.
function returnToList(): void {
  navigate(listHref(currentListView()), { replace: true });
}

// The list's status, once a way to the thread above or below went back to it
// at the end of the list that way.
export const endOfList: Record<Direction, string> = {
  above: "No thread above this one in the list.",
  below: "No thread below this one in the list.",
};

// goToNeighbor leaves the thread page for the thread found above or below,
// carrying on the list it was found in and the session it was found in
// there, which the list beside it follows it to (FoundIn), or, at the end
// that way, for that list, which says so. What a send that goes on so sent
// is said where it goes.
function goToNeighbor(
  thread: ListedThread | undefined,
  direction: Direction,
  from: string,
  replace: boolean,
  sent?: string,
): void {
  if (thread === undefined) {
    const end = endOfList[direction];
    leaveNotice(sent === undefined ? end : `${sent} ${end}`);
    navigate(from, { replace });
  } else {
    if (sent !== undefined) {
      leaveNotice(sent, "thread");
    }
    const state: FoundIn = { from, session: `${thread.agent}/${thread.session}` };
    navigate(threadHref(thread.id), { replace, state });
  }
}

// The actions on the thread whose failures a way on can meet.
const archivingWords = "Archiving this thread";
const snoozingWords = "Snoozing this thread";
const findingWords = "Finding the thread to open";

// How many times a way to the thread above or below asks for it, while the
// operator keeps changing the list it is found in.
const findingTries = 3;

// The thread found above or below, none at the end of the list that way, the
// address of the list it was found in, and the query it was asked by, with
// the folds then.
interface Found {
  thread: ListedThread | undefined;
  from: string;
  asked: string;
}

// An Archive all under way: where it goes once archived, staying only for a
// send that says so, what the send that started it sent, if one did, and the
// message it archives through at least, the one that send wrote, which can
// lie past the latest the page has loaded, as a stale send's retry places it;
// and the thread that send found to go to before it went, if it found one.
interface Archiving {
  to: FinishDestination | "stay";
  sent: string | undefined;
  atLeast: number;
  found: Found | undefined;
}

interface Leaving {
  target: ThreadTarget;
  // The thread as loaded: its latest message, and whether later messages
  // than those on screen remain to load.
  last: number;
  later: boolean;
  // Why the thread's last load failed, and a way to show a message, loading
  // what it takes.
  loadFailure: unknown;
  show: (seq: number) => void;
  // The thread's archive and unread marks, whose actions a mark from a
  // message shares; marking says the latest was one, whose failure is that
  // message's to say. The thread's snooze, whose action Snooze runs.
  archive: Action;
  unread: Action;
  snooze: Action;
  marking: boolean;
  clearMarking: () => void;
  // Archives the thread through a message, as archive's action, and, once
  // that lands with the page still open, goes onward.
  archiveAndLeave: (through: number, onward: () => void) => Promise<void>;
  // Shows the thread as it stands once archived, for a send that archives it
  // and stays.
  showArchived: () => void;
  // Stops the page reading as it leaves a thread it archived, which archiving
  // read, so nothing it sends on its way out reads after that.
  stopReading: () => void;
  stillOpen: () => boolean;
  // Where finishing the thread goes, as the operator has it chosen now.
  to: FinishDestination;
  // Whether a send is on its way, and what follows a send, as the operator
  // has it chosen now.
  sendPending: boolean;
  after: AfterSending;
}

// useLeaving gives the page's ways on, whether one holds the page, and why
// the last failed.
export function useLeaving({
  target,
  last,
  later,
  loadFailure,
  show,
  archive,
  unread,
  snooze,
  marking,
  clearMarking,
  archiveAndLeave,
  showArchived,
  stopReading,
  stillOpen,
  to,
  sendPending,
  after,
}: Leaving) {
  const finding = useAction();
  // Archive all first shows every message through the thread's latest,
  // loading later pages as needed, then archives through the latest, so it
  // never archives a message the page has not shown: one sent from the page
  // counts only once the page has loaded through it, with the messages before
  // it. When loading them fails, it stops and says so, until the operator
  // chooses it again. Once archived, it finishes the thread (finish), or,
  // started by a send that stays, shows it archived. Should finding where to
  // go fail, the page stays on the thread, archived, and says so, as it stays
  // for a send that says to.
  const [archivingAll, setArchivingAll] = useState<Archiving>();
  const [showingFailure, setShowingFailure] = useState<unknown>();
  // The failure the thread's last load had when Archive all was chosen.
  const failedBefore = useRef<unknown>(undefined);
  const moving =
    unread.pending ||
    archive.pending ||
    snooze.pending ||
    finding.pending ||
    archivingAll !== undefined;
  // A send that will archive holds the page as one that will leave it does.
  const sendGoing = sendPending && (after.archive || after.moveOn);
  // moving and the choices as they stand now, not as this render saw them,
  // for a send's way on, which runs from the render that sent the message
  // once the server accepts it, and goes by the choices as they stand then.
  // Each way on that starts marks moving at once, before the page renders it.
  // sendGoing needs no such copy: only the operator's own ways on read it,
  // from handlers the page's latest render built.
  const movingNow = useRef(moving);
  movingNow.current = moving;
  const afterNow = useRef(after);
  afterNow.current = after;
  const toNow = useRef(to);
  toNow.current = to;
  // start starts a way on, unless another holds it back; a send's own waits
  // only for the others. bySend says so outright, though the render a send's
  // way on comes from never sees that send on its way.
  const start = (bySend: boolean) => {
    if (movingNow.current || (!bySend && sendGoing)) {
      return false;
    }
    movingNow.current = true;
    finding.clear();
    archive.clear();
    snooze.clear();
    setShowingFailure(undefined);
    return true;
  };
  // ask asks for the thread above or below in the list the page returns to
  // as it stands now. Should the operator change that list or its folds while
  // the server answers, as the list beside the thread lets them, it asks
  // again in the list as it then stands, so the page keeps their latest
  // choice and the thread it opens is one found in the list it returns to;
  // it asks a few times at most, then fails rather than go by an answer for a
  // list the operator has since left. The query asked by names the list and
  // its folds both (neighborsQuery), as goOn compares it.
  const ask = async (direction: Direction): Promise<Found> => {
    let view = currentListView();
    for (let tries = 1; ; tries += 1) {
      const { thread, asked } = await neighborIn(view, target.id, direction);
      const now = currentListView();
      if (!stillOpen() || neighborsQuery(now) === asked) {
        return { thread, from: listHref(view), asked };
      }
      if (tries === findingTries) {
        throw new PageFailure("The list kept changing. Try again.");
      }
      view = now;
    }
  };
  // go goes to the thread found, or to the list at its end, saying what a
  // send that went on so sent; only a way on that finished the thread
  // replaces the page.
  const go = (found: Found, direction: Direction, replace: boolean, sent: string | undefined) => {
    if (replace) {
      stopReading();
    }
    goToNeighbor(found.thread, direction, found.from, replace, sent);
  };
  // find asks for the thread above or below and goes there, staying and
  // saying so should asking fail.
  const find = async (direction: Direction, replace: boolean, sent: string | undefined) => {
    const found = await finding.run(() => ask(direction));
    if (found !== undefined && stillOpen()) {
      go(found, direction, replace, sent);
    }
  };
  // goOn goes to the thread found before the page changed the thread, while
  // the list it was found in, and its folds, are still those the page asks
  // by, or else asks for it now.
  const goOn = (
    direction: Direction,
    replace: boolean,
    sent: string | undefined,
    found: Found | undefined,
  ) => {
    if (found !== undefined && neighborsQuery(currentListView()) === found.asked) {
      go(found, direction, replace, sent);
    } else {
      void find(direction, replace, sent);
    }
  };
  // finish leaves a thread the operator finished, once the change that
  // finished it lands with the page still open, for where finishing goes
  // (destination), in place of this page in history, so going back does not
  // return to it: back to the list as it then stands (returnToList), or to
  // the thread above or below, which the server finds around the thread
  // where it stood in that list, or found before a send that finished it,
  // saying there what that send sent.
  const finish = (destination: FinishDestination, sent?: string, found?: Found) => {
    if (destination === "list") {
      if (sent !== undefined) {
        leaveNotice(sent);
      }
      stopReading();
      returnToList();
    } else {
      goOn(destination, true, sent, found);
    }
  };
  // startArchiving starts Archive all once start lets it, going to where
  // once archived, saying what a send that started it sent, through the
  // message that send wrote at least.
  const startArchiving = (archiving: Archiving) => {
    clearMarking();
    failedBefore.current = loadFailure;
    setArchivingAll(archiving);
    show(Math.max(last, archiving.atLeast));
  };
  const archiveAll = () => {
    if (start(false)) {
      startArchiving({ to: toNow.current, sent: undefined, atLeast: 0, found: undefined });
    }
  };
  const openNeighbor = (direction: Direction) => {
    if (start(false)) {
      void find(direction, false, undefined);
    }
  };
  // snoozeAndFinish snoozes the thread by change once start lets it, and, once
  // that lands with the page still open, finishes it as Archive all does.
  const snoozeAndFinish = async (change: (csrf: string | undefined) => Promise<unknown>) => {
    if (!start(false)) {
      return;
    }
    const done = await snooze.run(change);
    if (done !== undefined && stillOpen()) {
      finish(toNow.current);
    }
  };
  useEffect(() => {
    if (archivingAll === undefined) {
      return;
    }
    const { to: going, sent, atLeast, found } = archivingAll;
    if (loadFailure !== undefined && loadFailure !== failedBefore.current) {
      setArchivingAll(undefined);
      setShowingFailure(loadFailure);
    } else if (!later && last >= atLeast) {
      setArchivingAll(undefined);
      void archiveAndLeave(last, () => {
        if (going === "stay") {
          showArchived();
        } else {
          finish(going, sent, found);
        }
      });
    }
  }, [archivingAll, last, later, loadFailure]);
  // What a send moving on to the thread above or below found before it went:
  // the thread around this one where it stood before the message moved it,
  // as the list's order can.
  const foundBeforeSending = useRef<Found>(undefined);
  // beforeSending asks, before a send goes, where it will move on to, while
  // After sending says to move on to the thread above or below; should asking
  // fail, the send goes all the same, and its way on asks again once it lands.
  const beforeSending = async () => {
    foundBeforeSending.current = undefined;
    const direction = toNow.current;
    if (!afterNow.current.moveOn || direction === "list") {
      return;
    }
    try {
      foundBeforeSending.current = await ask(direction);
    } catch {
      // Asked again once the message lands.
    }
  };
  // A send's way on, once the server accepts the message written, with the
  // page still open: where After sending says, saying there what was sent,
  // once the thread is archived when After sending says that too.
  const sentOnward = (sent: string, written: number) => {
    const { moveOn, archive: archives } = afterNow.current;
    const found = foundBeforeSending.current;
    foundBeforeSending.current = undefined;
    if ((!moveOn && !archives) || !stillOpen() || !start(true)) {
      return;
    }
    const going = moveOn ? toNow.current : "stay";
    if (archives) {
      // Run as Archive all is, through the message sent at least, but left
      // to the server to refuse while an ask is open, since what was just
      // sent may have answered it; a refusal shows, naming the ask.
      startArchiving({ to: going, sent, atLeast: written, found });
    } else if (going === "list") {
      leaveNotice(sent);
      returnToList();
    } else if (going !== "stay") {
      goOn(going, false, sent, found);
    }
  };
  // A mark from a message says its own failure there, not here.
  const archiveFailure = marking ? undefined : (archive.failure ?? showingFailure);
  const onwardFailure =
    finding.failure !== undefined
      ? { action: findingWords, failure: finding.failure }
      : archiveFailure !== undefined
        ? { action: archivingWords, failure: archiveFailure }
        : snooze.failure !== undefined
          ? { action: snoozingWords, failure: snooze.failure }
          : undefined;
  return {
    // Whether a way on holds the page, or a send that will archive the thread
    // or take the page somewhere is on its way.
    busy: moving || sendGoing,
    // Whether a way on is under way, which holds Send back, so a send never
    // lands to find its own way on refused.
    moving,
    archiveAll,
    snoozeAndFinish,
    openNeighbor,
    finish: () => finish(toNow.current),
    // Clears why the last way on failed, for a mark from a message that may
    // finish the thread, as each way on clears it as it starts.
    clearFailure: () => {
      finding.clear();
      setShowingFailure(undefined);
    },
    beforeSending,
    sentOnward,
    // Why the way on last failed, as the action that failed and its failure,
    // which the head says, and the composer too,
    // since a phone's keyboard can hide the head.
    onwardFailure,
  };
}
