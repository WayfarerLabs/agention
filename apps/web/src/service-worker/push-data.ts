import type { PushReason } from "@wayfarerlabs/agention-api";

// What the service worker reads, checked by hand, since it loads no schema
// library: a push's data, a notification or a close, the thread and the
// message a notification it showed names, which the page reads too as it
// closes notifications (push/clearing.ts), and the question the page asks it.
// This module does nothing as it loads, so the worker's checks are tested
// apart from the worker.

// The words a notification says why the thread needs the operator in.
export const reasonWords: Record<PushReason, string> = {
  blocking: "Blocking ask",
  urgent: "Urgent ask",
  open: "Open ask",
  message: "New message",
};

export const isReason = (value: unknown): value is PushReason =>
  typeof value === "string" && Object.hasOwn(reasonWords, value);

// threadTag is the tag of a thread's notifications, by its number, so a later
// one replaces the one before it and a close finds them.
export const threadTag = (id: number): string => `#${id}`;

// counted says whether a value is a whole number from 1 that JavaScript
// represents exactly, as a thread's number and a message's sequence are.
const counted = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

// fieldOf reads a field of a value, when it is an object.
const fieldOf = (value: unknown, field: string): unknown =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[field]
    : undefined;

// notifiedThreadId reads the number of the thread a value names, if it names
// one.
export function notifiedThreadId(value: unknown): number | undefined {
  const id = fieldOf(value, "thread_id");
  return counted(id) ? id : undefined;
}

// Where a push or a notification stands in its thread's order: the thread's
// wake count, how many of its snoozes ended at their wake time while still in
// effect, then the message, compared in that order, so a wake's notification
// of a message stands after the close of the same message (ADR 0020).
export interface Pair {
  wake: number;
  seq: number;
}

// atOrBefore says whether a pair stands at or before another.
export const atOrBefore = (pair: Pair, other: Pair): boolean =>
  pair.wake < other.wake || (pair.wake === other.wake && pair.seq <= other.seq);

// wakeOf reads the wake count a push or a notification names: 0 when it names
// none, as a server and a worker from before snooze send and keep, and
// nothing when it names one that is not a whole number from 0.
function wakeOf(value: unknown): number | undefined {
  const wake = fieldOf(value, "wake");
  if (wake === undefined) {
    return 0;
  }
  return typeof wake === "number" && Number.isSafeInteger(wake) && wake >= 0 ? wake : undefined;
}

// notifiedPairOf reads the pair a push or a notification names, if it names
// a message: a notification from a worker before closing names none, and is
// older than any close of its thread.
export function notifiedPairOf(value: unknown): Pair | undefined {
  const seq = fieldOf(value, "seq");
  const wake = wakeOf(value);
  return counted(seq) && wake !== undefined ? { wake, seq } : undefined;
}

// shownAtOf reads when the worker showed a notification, by this device's
// clock, from what the notification keeps, or nothing for one that keeps no
// time, as a worker from before closing notifications shows them.
export function shownAtOf(value: unknown): number | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const { shown_at: at } = value as Record<string, unknown>;
  return typeof at === "number" && Number.isFinite(at) ? at : undefined;
}

// A push's data as the worker shows it: the thread, by its number, the pair
// of the notification, when the push names a message, its title, and why it
// needs the operator.
export interface Notified {
  threadId: number;
  pair?: Pair;
  title: string;
  why: PushReason;
}

// A close as the worker reads it: the thread, by its number, and the pair of
// the notification it closes, with every older one of the thread.
export interface Closing {
  threadId: number;
  pair: Pair;
}

// The data a push is typed by, a PushMessageData, typed by the one method
// read, since the page, which shares this module, has no worker types.
type PushData = { text(): string } | null;

// jsonOf reads a push's data as JSON, or nothing when it holds none.
function jsonOf(data: PushData): unknown {
  try {
    return data === null ? undefined : JSON.parse(data.text());
  } catch {
    return undefined;
  }
}

// payloadOf reads a push's data as a notification: a thread, the pair of the
// message that notified, its title, and why it needs the operator. A field it
// does not know is ignored.
export function payloadOf(data: PushData): Notified | undefined {
  const value = jsonOf(data);
  const threadId = notifiedThreadId(value);
  if (threadId === undefined || wakeOf(value) === undefined) {
    return undefined;
  }
  const { title, why } = value as Record<string, unknown>;
  const pair = notifiedPairOf(value);
  return typeof title === "string" && isReason(why)
    ? { threadId, ...(pair === undefined ? {} : { pair }), title, why }
    : undefined;
}

// closingOf reads a push's data as a close: the type close, a thread by its
// number, and the pair of the notification it closes.
export function closingOf(data: PushData): Closing | undefined {
  const value = jsonOf(data);
  const threadId = notifiedThreadId(value);
  const pair = notifiedPairOf(value);
  return fieldOf(value, "type") === "close" && threadId !== undefined && pair !== undefined
    ? { threadId, pair }
    : undefined;
}

// What the page asks the active service worker, to learn whether it closes a
// notification on a close push; a worker that does answers with the question
// itself, on the port it came with. A worker from before closing has no
// listener and never answers.
export const canCloseQuestion = { type: "can-close" } as const;

// isCanClose says whether a message is the question, or its answer.
export const isCanClose = (value: unknown): boolean => fieldOf(value, "type") === "can-close";
