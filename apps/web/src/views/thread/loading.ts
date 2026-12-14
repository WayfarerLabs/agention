import type { Marks, Message, ThreadGetResult } from "@wayfarerlabs/agention-api";
import { useCallback, useRef, useState } from "react";
import { PageFailure, query, request, threadPath } from "../../api.ts";
import { useResource } from "../../data.ts";
import { mine } from "./Messages.tsx";
import { openAsksIn } from "./thread-at.ts";

// What the thread page loads: the span of the thread's messages it shows,
// following the latest while it reaches them, and where the jump to unread
// goes among them.

// The messages the page shows at first, and adds each time it shows more.
export const pageSize = 50;
// The most messages one request reads.
const requestLimit = 100;
// The most times one load reads its span again, after the thread moved
// between its requests, before it fails.
export const rereadLimit = 2;

// The messages on screen: from start through end, or through the latest.
interface Span {
  start: number;
  end: number | "latest";
}

// readThrough is how far the operator has read a thread: through the greater
// of their read and archive marks, since an archived message is never
// unread.
export const readThrough = (marks: Marks) => Math.max(marks.read_through, marks.archived_through);

// isUnread says whether a message is unread: a live message of the agent's
// beyond how far the operator has read, as the thread's unread count counts
// them.
export const isUnread = (message: Message, marks: Marks) =>
  message.seq > readThrough(marks) && message.live && !mine(message);

// openingSpan picks the page the view opens on: for an address naming a
// message of the thread (at), the page starting at it, or the newest page
// when that holds it; otherwise the newest page, unless the operator's first
// unread message after those they archived comes before it, when the page
// starts there.
function openingSpan(answer: ThreadGetResult, at: number | undefined): Span {
  const { last_seq: last } = answer.thread;
  const newest = Math.max(1, last - pageSize + 1);
  const firstUnread = readThrough(answer.marks) + 1;
  const start =
    at !== undefined && at <= last
      ? Math.min(newest, at)
      : firstUnread <= last
        ? Math.min(newest, firstUnread)
        : newest;
  const end = start + pageSize - 1;
  return { start, end: end >= last ? "latest" : end };
}

// readSpan reads a thread's messages from start through through, or through
// the latest when that comes first, at most requestLimit a request, with what
// else the last request gave, and after, the last message read.
//
// Its messages are as they stood at one moment. Each request reads at its
// own, so a span taking several reads them again whenever the thread's latest
// moved between them, as by a message replacing one already read: every
// change to a thread's messages is a message, so a latest that held still
// means nothing in its messages changed. A thread that keeps moving through
// rereadLimit more reads fails.
export async function readSpan(
  id: number,
  start: number,
  through: number,
  signal?: AbortSignal,
): Promise<{ answer: ThreadGetResult; messages: Message[]; after: number }> {
  const path = threadPath(id);
  // readOnce reads the span once, saying whether the thread's latest moved
  // between its requests, which only ever raises it.
  const readOnce = async () => {
    const messages: Message[] = [];
    let after = start - 1;
    const readOn = async () => {
      const limit = Math.min(requestLimit, through - after);
      const answer = await request<ThreadGetResult>("GET", `${path}${query({ after, limit })}`, {
        signal,
      });
      messages.push(...answer.messages);
      after = messages.at(-1)?.seq ?? after;
      return answer;
    };
    let answer = await readOn();
    const first = answer.thread.last_seq;
    while (answer.messages.length > 0 && after < Math.min(through, answer.thread.last_seq)) {
      answer = await readOn();
    }
    return { answer, messages, after, moved: answer.thread.last_seq !== first };
  };
  let read = await readOnce();
  for (let again = 0; read.moved && again < rereadLimit; again++) {
    read = await readOnce();
  }
  if (read.moved) {
    throw new PageFailure("The thread kept changing as it loaded.");
  }
  const { answer, messages, after } = read;
  return { answer, messages, after };
}

export interface LoadedThread extends ThreadGetResult {
  // Whether messages come before or after the ones on screen.
  earlier: boolean;
  later: boolean;
}

// useThread loads the thread and the span of its messages on screen. The
// first load chooses the span; each refresh reloads it, following the latest
// messages when the span reaches them. reach extends the span through a
// message the operator wrote, so the log never stops short of it; show
// extends it to hold a message, such as an open ask, and says whether it had
// to.
//
// A load shows its messages as they stood at one moment (readSpan). What else
// a load gives, such as the marks, comes from its last request. A load whose
// thread keeps moving fails, so the page keeps what it showed, offering to
// try again, and a later refresh loads it afresh.
export function useThread(id: number, at: number | undefined) {
  const path = threadPath(id);
  const span = useRef<Span>(undefined);
  // The thread's latest message, as loaded.
  const latest = useRef(0);
  // The latest message the operator has seen outside the log, which a load
  // shows only once it finishes.
  const [reached, setReached] = useState(0);
  const resource = useResource<LoadedThread>(async (signal) => {
    if (span.current === undefined) {
      span.current = openingSpan(
        await request<ThreadGetResult>("GET", `${path}${query({ limit: 1 })}`, { signal }),
        at,
      );
    }
    const { start, end } = span.current;
    const { answer, messages, after } = await readSpan(
      id,
      start,
      end === "latest" ? Number.MAX_SAFE_INTEGER : end,
      signal,
    );
    latest.current = Math.max(latest.current, answer.thread.last_seq);
    return { ...answer, messages, earlier: start > 1, later: after < answer.thread.last_seq };
  });
  const { refresh } = resource;
  const extend = useCallback(
    (seq: number): boolean => {
      const current = span.current;
      if (current === undefined) {
        return false;
      }
      const start = Math.min(current.start, Math.max(1, seq));
      const end =
        current.end === "latest" || seq <= current.end
          ? current.end
          : seq >= latest.current
            ? "latest"
            : seq;
      if (start === current.start && end === current.end) {
        return false;
      }
      span.current = { start, end };
      refresh();
      return true;
    },
    [refresh],
  );
  const earlier = useCallback(() => {
    if (span.current !== undefined) {
      extend(span.current.start - pageSize);
    }
  }, [extend]);
  const later = useCallback(() => {
    const current = span.current;
    if (current !== undefined && current.end !== "latest") {
      extend(current.end + pageSize);
    }
  }, [extend]);
  // hold keeps the span through the latest message, starting at or before
  // point, while the page holds the thread at it: what a held point's view
  // works out needs every message after it (threadAt), and showing what
  // arrived needs no load.
  const hold = useCallback(
    (point: number) => {
      const current = span.current;
      if (current === undefined) {
        return;
      }
      const start = current.start > point ? Math.max(1, point - pageSize + 1) : current.start;
      if (start === current.start && current.end === "latest") {
        return;
      }
      span.current = { start, end: "latest" };
      refresh();
    },
    [refresh],
  );
  const reach = useCallback((seq: number) => {
    setReached((current) => Math.max(current, seq));
    const current = span.current;
    if (current !== undefined && current.end !== "latest" && seq > current.end) {
      span.current = { ...current, end: seq >= latest.current ? "latest" : seq };
    }
  }, []);
  return { ...resource, earlier, later, reach, show: extend, hold, reached };
}

// A place the page moves focus to: a message, or the card of an ask on it.
export interface Place {
  seq: number;
  ask?: number;
}

// A stop of the jump to unread: a place, or, where messages the page has not
// loaded hold unread ones, the first of those messages, which the jump shows
// through load before it looks again.
interface Stop extends Place {
  load?: number;
}

// threadOrder orders places as the thread does: by message, and on one
// message, a card after the message and by ask number.
export const threadOrder = (a: Place, b: Place) => a.seq - b.seq || (a.ask ?? 0) - (b.ask ?? 0);

// jumpStops lists the stops of the jump to unread in thread order, and counts
// the unread messages, those the page shows and those it has not loaded, and
// the open asks it goes to. Unread goes by the thread's marks as they stand,
// not by the envelope a message shows, so reading moves both the count and
// the stops. Its stops are each unread message the page shows (shown) and
// each ask the thread's summary lists, the 50 most pressing open to the
// operator, read or not, the card standing for its message. While the page
// holds the thread at a point, nothing after it is a stop: the asks are those
// open at the point on the messages shown, with the summary's before them,
// and the messages loaded after the point, which the span then holds through
// the latest, are left out of the count.
export function jumpStops(
  data: LoadedThread,
  shown: readonly Message[],
  point: number | undefined,
): { stops: Stop[]; unread: number; asks: number } {
  const { thread, messages, marks } = data;
  const first = shown[0]?.seq ?? 1;
  const asks: Stop[] =
    point === undefined
      ? thread.open_asks.asks.map((ask) => ({ seq: ask.seq, ask: ask.number }))
      : [
          ...thread.open_asks.asks
            .filter((ask) => ask.seq < first)
            .map((ask) => ({ seq: ask.seq, ask: ask.number })),
          ...openAsksIn(shown).map(({ seq, ask }) => ({ seq, ask })),
        ];
  const asking = new Set(asks.map((ask) => ask.seq));
  const unreadShown = shown.filter((message) => isUnread(message, marks));
  const unread: Stop[] = unreadShown
    .filter((message) => !asking.has(message.seq))
    .map((message) => ({ seq: message.seq }));
  // The thread counts the unread messages; those the page has not loaded lie
  // before the first message it has, where the jump shows them all from the
  // first, since the page shows one run of messages, or after the last, where
  // it shows the next page.
  const hidden = Math.max(
    0,
    thread.unread - messages.filter((message) => isUnread(message, marks)).length,
  );
  const read = readThrough(marks);
  const after = Math.max(read, messages.at(-1)?.seq ?? 0);
  const unseen: Stop[] =
    hidden === 0
      ? []
      : [
          ...(read + 1 < first ? [{ seq: read + 1, load: read + 1 }] : []),
          ...(point === undefined && after < thread.last_seq
            ? [{ seq: after + 1, load: after + pageSize }]
            : []),
        ];
  return {
    stops: [...asks, ...unread, ...unseen].sort(threadOrder),
    unread: unreadShown.length + hidden,
    asks: asks.length,
  };
}
