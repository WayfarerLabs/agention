import { isEmptyThreadDraft, type Message, type ThreadDraft } from "@wayfarerlabs/agention-api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DraftHolder } from "../../drafts/holder.ts";
import { threadAt } from "./thread-at.ts";
import { draftAfter, type StagedChange } from "./writer.ts";

// A thread holds still while the operator writes in it: while its draft
// holds something, the page shows the thread as it stood at the point the
// draft was written against, and messages after that point wait behind an
// offer to show them, however they arrived: while the operator wrote, while
// they were away, or as another device wrote. With no draft the page follows
// the latest message, as it always did. A draft that ends leaves the point
// where it was while messages wait after it, until the operator shows them.
//
// The point is the page's own, saved in the draft (its basis) with the time
// the page shows it as of when later (basis_as_of), so a page that opens the
// draft, here or on another device, shows the thread as it was written.
// Showing what arrived moves it to the newest message loaded, first saying
// what that would change of the draft, when it would change anything
// (draftAfter): picks and declines on asks since revised, withdrawn or
// answered, and changes or edits of messages since replaced, whose words wait
// for the operator to place them.

export interface Hold {
  // The message the page shows the thread as at, or undefined while it
  // follows the latest.
  point: number | undefined;
  // The messages as the page shows them (threadAt).
  messages: Message[];
  // The newest message the page shows: the point, or the newest it has.
  newest: number;
  // The newest message the thread had as the view the page shows stands:
  // newest, or for writing that started on messages loaded without all that
  // followed them, the thread's latest then, which were there all along
  // rather than arriving while the operator wrote. A send from the middle of
  // the thread states it as seen (Composer.tsx).
  asOf: number;
  // How many messages came after the point.
  held: number;
  // What showing them would change of the draft, while the page says so
  // before showing them.
  showing: StagedChange[] | undefined;
  // Whether the page has loaded every message held, which showing them
  // waits on: a refused send can name messages before the page loads them.
  ready: boolean;
  // Whether the last send was refused for messages held, which the composer
  // then offers in place of the messages' foot, until they show.
  alert: boolean;
  // show shows what arrived, or says first what that would change, once the
  // page has loaded it.
  show(): void;
  // showAnyway shows what arrived once the page has said what that changes,
  // unless more has arrived since that would change more, which it says.
  showAnyway(): void;
  // keepWriting leaves what arrived waiting, closing what the page said.
  keepWriting(): void;
  // wrote moves the point to a message the page wrote, which leaves nothing
  // held: a write lands only once nothing arrived after what it states as
  // seen, the point, or for a send in place the view's time (asOf), so any
  // messages it passes over were there as the view stood.
  wrote(seq: number): void;
  // refused notes that a write was refused as stale, naming messages through
  // through, which count as held until the page loads them.
  refused(through: number): void;
  // sending clears a refusal as the operator sends again.
  sending(): void;
}

// openingPoint gives the point a page opening on a draft starts at, which is
// never past the thread's latest, or undefined for no draft.
export const openingPoint = (draft: ThreadDraft, last: number): number | undefined =>
  isEmptyThreadDraft(draft) ? undefined : Math.min(draft.basis, last);

// A view's time: the page shows the messages through point as they stood
// when the thread's latest was latest, which is later.
interface AsOf {
  point: number;
  latest: number;
}

// asOfDraft gives the time a draft was written as of, beside its basis.
const asOfDraft = (draft: ThreadDraft): AsOf | undefined =>
  draft.basis_as_of === undefined ? undefined : { point: draft.basis, latest: draft.basis_as_of };

// atBasis gives a draft written against point as of latest, or as of point
// itself with no latest.
function atBasis(draft: ThreadDraft, point: number, latest: number | undefined): ThreadDraft {
  const { basis_as_of: _, ...rest } = draft;
  return { ...rest, basis: point, ...(latest === undefined ? {} : { basis_as_of: latest }) };
}

// covers says whether the page holds every message after point through
// latest, which can replace, answer or withdraw what the thread showed at the
// point: the view at the point is exact only then, and showing what arrived
// judges them all. A thread's messages are numbered one after another and
// never removed, and a read returns each of them, replaced, withdrawn or
// archived alike, so counting them is exact.
export function covers(loaded: readonly Message[], point: number, latest: number): boolean {
  return (
    loaded.filter((message) => message.seq > point && message.seq <= latest).length ===
    latest - point
  );
}

// useHold holds the thread page's point. loaded is the messages loaded,
// last the thread's latest, and shown the newest message the page has
// otherwise, loaded or written; recording says whether a recording is under
// way for the draft, which holds the thread as a draft does; span keeps the
// loaded span through the latest from the point (useThread's hold); showed
// is told, once the page shows what arrived, the point it showed it from.
export function useHold({
  loaded,
  last,
  shown,
  draft,
  holder,
  recording,
  span,
  showed,
}: {
  loaded: readonly Message[];
  last: number;
  shown: number;
  draft: ThreadDraft;
  holder: DraftHolder<ThreadDraft>;
  recording: boolean;
  span: (point: number) => void;
  showed?: (from: number) => void;
}): Hold {
  const writing = !isEmptyThreadDraft(draft) || recording;
  // A page that opens on a draft starts at its point, which is never past
  // the thread's latest.
  const [point, setPoint] = useState<number | undefined>(() => openingPoint(draft, last));
  const [showing, setShowing] = useState<StagedChange[]>();
  // The time the view at a point is as of, when later than the point
  // (below): where writing started on messages loaded without all that
  // followed them, here or where the draft was written. It holds only while
  // the point is the one it names, so the view changes only as the point
  // moves, by Show, or by a draft loaded from elsewhere, which brings its own.
  const [asOf, setAsOf] = useState<AsOf | undefined>(() => asOfDraft(draft));
  // The latest message a stale refusal named, which the page may not have
  // loaded yet, while the refusal stands.
  const [refusedThrough, setRefusedThrough] = useState<number>();
  const latest = Math.max(last, refusedThrough ?? 0);
  const newest = point ?? shown;
  const lastNow = useRef(last);
  lastNow.current = last;

  // A draft loaded from elsewhere brings its own point and time, as one the
  // page opens on does; any pending Show warning or stale-send refusal
  // belonged to the draft it replaced.
  useEffect(
    () =>
      holder.listen({
        replaced: (to) => {
          setShowing(undefined);
          setRefusedThrough(undefined);
          if (!isEmptyThreadDraft(to)) {
            setAsOf(asOfDraft(to));
            setPoint(Math.min(to.basis, lastNow.current));
          }
        },
      }),
    [holder],
  );
  // Writing starts at what the page shows, as it shows it; with nothing
  // written and nothing waiting, the page follows the latest again.
  useEffect(() => {
    if (writing && point === undefined) {
      setPoint(shown);
      setAsOf(shown < last ? { point: shown, latest: last } : undefined);
    } else if (!writing && point !== undefined && latest <= point) {
      setPoint(undefined);
    }
  }, [writing, point, shown, last, latest]);
  // A refusal belongs to the draft it refused, so it goes once the draft
  // ends, as by Discard draft, leaving the offer at the messages' foot.
  useEffect(() => {
    if (!writing) {
      setRefusedThrough(undefined);
    }
  }, [writing]);
  // The view's time at the point, when later than it.
  const later = asOf?.point === point ? asOf?.latest : undefined;
  // The draft keeps the point while it holds something, and the time the
  // page shows it as of, so a page that opens it shows the thread the same,
  // its basis only ever rising: a point behind it, as another device's draft
  // brings, is this page's alone until it shows what arrived. At the point,
  // the page's time replaces whatever time the draft held there.
  useEffect(() => {
    if (point !== undefined && writing) {
      holder.change((current) =>
        isEmptyThreadDraft(current) ||
        current.basis > point ||
        (current.basis === point && current.basis_as_of === later)
          ? current
          : atBasis(current, point, later),
      );
    }
  }, [holder, point, later, writing]);
  useEffect(() => {
    if (point !== undefined) {
      span(point);
    }
  }, [point, span]);

  // The view is the messages through the point as they stood once the
  // thread's latest was the point, or, for writing that started on messages
  // loaded without all that followed them, as they stood when it started
  // (asOf), since a page following the latest showed them so: a message
  // replaced by one the page had not loaded showed as replaced, and stays so
  // until the operator shows what arrived. The draft keeps that time beside
  // its point, so a page that opens it, after a reload or on another device,
  // shows the same. A load reads its messages at one moment (useThread), so
  // that time is the one the messages shown stood at.
  //
  // Showing judges every message after the point through the latest, so it
  // waits until the page holds each of them, and so does the view: a span
  // still loading back toward the point can already reach the latest, and
  // one not yet reaching the latest misses what replaced a message since.
  // Meanwhile the page keeps the last view it worked out whole. A page
  // opening on a draft shows once the first one is (ThreadView).
  const ready = point !== undefined && covers(loaded, point, latest);
  const projection = useMemo(
    () =>
      point === undefined
        ? [...loaded]
        : ready
          ? threadAt(loaded, later ?? point).filter((message) => message.seq <= point)
          : undefined,
    [loaded, point, later, ready],
  );
  const lastWhole = useRef<Message[]>(projection ?? []);
  if (projection !== undefined) {
    lastWhole.current = projection;
  }
  const messages = projection ?? lastWhole.current;
  const after = useCallback(
    (from: number) => loaded.filter((message) => message.seq > from),
    [loaded],
  );

  // moveTo shows through to, judging the draft against what arrived as it
  // moves its point; with no draft the page follows the latest again.
  const moveTo = (from: number, to: number) => {
    setShowing(undefined);
    setRefusedThrough(undefined);
    if (isEmptyThreadDraft(holder.snapshot().draft)) {
      setPoint(writing ? to : undefined);
    } else {
      const landed = after(from).filter((message) => message.seq <= to);
      holder.change((current) =>
        atBasis(draftAfter(current, landed)?.draft ?? current, to, undefined),
      );
      setPoint(to);
    }
    showed?.(from);
  };
  const loadedThrough = loaded.at(-1)?.seq ?? 0;
  const show = () => {
    if (point === undefined || !ready || loadedThrough <= point) {
      return;
    }
    const judged = draftAfter(holder.snapshot().draft, after(point));
    if (judged === undefined) {
      moveTo(point, loadedThrough);
    } else {
      setShowing(judged.changes);
    }
  };
  const showAnyway = () => {
    const to = loaded.at(-1)?.seq;
    if (point === undefined || to === undefined || showing === undefined || !ready) {
      return;
    }
    const judged = draftAfter(holder.snapshot().draft, after(point));
    const said = new Set(showing.map((change) => JSON.stringify(change)));
    if (
      judged !== undefined &&
      judged.changes.some((change) => !said.has(JSON.stringify(change)))
    ) {
      setShowing(judged.changes);
      return;
    }
    moveTo(point, to);
  };
  const held = point === undefined ? 0 : Math.max(0, latest - point);
  return {
    point,
    messages,
    newest,
    asOf: Math.max(newest, later ?? 0),
    held,
    showing,
    ready,
    alert: refusedThrough !== undefined && held > 0,
    show,
    showAnyway,
    keepWriting: () => setShowing(undefined),
    wrote: (seq) =>
      setPoint((current) => (current === undefined ? undefined : Math.max(current, seq))),
    refused: (through) => setRefusedThrough((current) => Math.max(current ?? 0, through)),
    sending: () => setRefusedThrough(undefined),
  };
}
