import type { OpenThreadMessage, PushReason } from "@wayfarerlabs/agention-api";
import { notifiedSessionThread } from "../old-format/session-thread.ts";
import { threadHref } from "../routes.ts";

// What the service worker reads, checked by hand, since it loads no schema
// library: a push's data, and the thread a notification it showed names,
// which the page reads too as it closes notifications (push/clearing.ts).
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

// The thread a notification names, as the worker shows and opens it: what
// the notification keeps of it, which threadOf reads back when the operator
// opens it; its tag, so a later notification of the thread replaces this
// one; the notification's heading, from the thread's title; its route, where
// the worker opens a new window; and what tells a web UI window to open it.
export interface NotifiedThread {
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
    data: { thread_id: id },
    tag: `#${id}`,
    heading: (title) => `#${id} ${title}`,
    href: threadHref(id),
    message,
  };
}

// notifiedThreadId reads the number of the thread a value names by its
// number, if it names one: a whole number from 1 that JavaScript represents
// exactly.
export function notifiedThreadId(value: unknown): number | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const { thread_id: id } = value as Record<string, unknown>;
  return typeof id === "number" && Number.isSafeInteger(id) && id >= 1 ? id : undefined;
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

// A push's data as the worker shows it: the thread, its title, and why it
// needs the operator.
export interface Notified {
  thread: NotifiedThread;
  title: string;
  why: PushReason;
}

// payloadOf reads a push's data as a notification: a thread, its title, and
// why it needs the operator. A field it does not know is ignored.
// data is a PushMessageData, typed by the one method read, since the page,
// which shares this module, has no worker types.
export function payloadOf(data: { text(): string } | null): Notified | undefined {
  let value: unknown;
  try {
    value = data === null ? undefined : JSON.parse(data.text());
  } catch {
    return undefined;
  }
  const thread = threadOf(value);
  if (thread === undefined) {
    return undefined;
  }
  const { title, why } = value as Record<string, unknown>;
  return typeof title === "string" && isReason(why) ? { thread, title, why } : undefined;
}
