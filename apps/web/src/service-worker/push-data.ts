import type { OpenThreadMessage, PushReason } from "@wayfarerlabs/agention-api";
import { notifiedSessionThread } from "../old-format/session-thread.ts";
import { threadHref } from "../routes.ts";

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

// The thread a notification names, as the worker shows and opens it: its
// number, when it names it by one, which a close names it by; what the
// notification keeps of it, which threadOf reads back when the operator
// opens it; its tag, so a later notification of the thread replaces this
// one; the notification's heading, from the thread's title; its route, where
// the worker opens a new window; and what tells a web UI window to open it.
export interface NotifiedThread {
  id?: number;
  data: object;
  tag: string;
  heading: (title: string) => string;
  href: string;
  message: { type: "open-thread" };
}

// numberedThread is a thread by its number, which a notification leads with,
// as in "#123 Release checklist".
function numberedThread(id: number): NotifiedThread {
  const message: OpenThreadMessage = { type: "open-thread", thread_id: id };
  return {
    id,
    data: { thread_id: id },
    tag: `#${id}`,
    heading: (title) => `#${id} ${title}`,
    href: threadHref(id),
    message,
  };
}

// counted says whether a value is a whole number from 1 that JavaScript
// represents exactly, as a thread's number and a message's sequence are.
const counted = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

// fieldOf reads a field of a value, when it is an object.
const fieldOf = (value: unknown, field: string): unknown =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[field]
    : undefined;

// notifiedThreadId reads the number of the thread a value names by its
// number, if it names one.
export function notifiedThreadId(value: unknown): number | undefined {
  const id = fieldOf(value, "thread_id");
  return counted(id) ? id : undefined;
}

// notifiedSeqOf reads the message a push or a notification names by its
// sequence, if it names one: a notification from a worker before closing
// keeps none, and is older than any close of its thread.
export function notifiedSeqOf(value: unknown): number | undefined {
  const seq = fieldOf(value, "seq");
  return counted(seq) ? seq : undefined;
}

// threadOf reads the thread a value names, or nothing when it names none.
export function threadOf(value: unknown): NotifiedThread | undefined {
  const id = notifiedThreadId(value);
  if (id !== undefined) {
    return numberedThread(id);
  }
  return notifiedSessionThread(value); // Old format (agention#218): older pushes and workers.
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

// A push's data as the worker shows it: the thread, the message that
// notified, when the push names it, its title, and why it needs the
// operator.
export interface Notified {
  thread: NotifiedThread;
  seq?: number;
  title: string;
  why: PushReason;
}

// A close as the worker reads it: the thread, by its number, and the message
// whose notification it closes, with every older one of the thread.
export interface Closing {
  threadId: number;
  seq: number;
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

// payloadOf reads a push's data as a notification: a thread, the message
// that notified, its title, and why it needs the operator. A field it does
// not know is ignored.
export function payloadOf(data: PushData): Notified | undefined {
  const value = jsonOf(data);
  const thread = threadOf(value);
  if (thread === undefined) {
    return undefined;
  }
  const { title, why } = value as Record<string, unknown>;
  const seq = notifiedSeqOf(value);
  return typeof title === "string" && isReason(why)
    ? { thread, ...(seq === undefined ? {} : { seq }), title, why }
    : undefined;
}

// closingOf reads a push's data as a close: the type close, a thread by its
// number, and a message's sequence.
export function closingOf(data: PushData): Closing | undefined {
  const value = jsonOf(data);
  const threadId = notifiedThreadId(value);
  const seq = notifiedSeqOf(value);
  return fieldOf(value, "type") === "close" && threadId !== undefined && seq !== undefined
    ? { threadId, seq }
    : undefined;
}

// What the page asks the active service worker, to learn whether it closes a
// notification on a close push; a worker that does answers with the question
// itself, on the port it came with. A worker from before closing has no
// listener and never answers.
export const canCloseQuestion = { type: "can-close" } as const;

// isCanClose says whether a message is the question, or its answer.
export const isCanClose = (value: unknown): boolean => fieldOf(value, "type") === "can-close";
