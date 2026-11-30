import type { SessionOpenThreadMessage, SessionThread } from "@wayfarerlabs/agention-api";
import { namePattern } from "@wayfarerlabs/agention-api/name-pattern";

// The old format: a thread named by its session and its number within it, as
// everything from before threads were numbered across the system names it.
// This directory holds every part of the web UI that still reads it: old
// addresses, which the shell looks up and replaces with the thread's own
// (addresses.tsx); drafts kept under their old keys, which move to the
// thread's number (drafts.ts); and notifications an older service worker
// showed, or a push names the thread in alone. The first release more than 30
// days after the one that numbered threads across the system removes the
// directory, and every call into it, each marked with agention#218.
//
// This module holds no React, no DOM and no schema, so the service worker
// shares it, as it does routes.ts.

// The route of an old address, /s/<agent>/<session>/threads/<n>: a thread
// open on the Threads tab, as a thread by its number is, which the shell
// looks up.
export interface SessionThreadRoute {
  name: "thread";
  sessionThread: SessionThread;
}

const sessionThreadRoute = /^\/s\/([^/]+)\/([^/]+)\/threads\/([1-9]\d{0,15})$/;

// matchSessionThread reads the route of an old address, if pathname is one.
export function matchSessionThread(pathname: string): SessionThreadRoute | undefined {
  const [, agent, session, thread] = sessionThreadRoute.exec(pathname) ?? [];
  const sessionThread = sessionThreadOf({ agent, session, thread: Number(thread) });
  return sessionThread === undefined ? undefined : { name: "thread", sessionThread };
}

// sessionThreadHref is a thread's old address.
export function sessionThreadHref({ agent, session, thread }: SessionThread): string {
  return `/s/${agent}/${session}/threads/${thread}`;
}

// sessionThreadOf reads the thread a value names by its session and its
// number within it: an agent's and a session's name, and a whole number from
// 1 that JavaScript represents exactly. Any other field is left out.
export function sessionThreadOf(value: unknown): SessionThread | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const { agent, session, thread } = value as Record<string, unknown>;
  return typeof agent === "string" &&
    namePattern.test(agent) &&
    typeof session === "string" &&
    namePattern.test(session) &&
    typeof thread === "number" &&
    Number.isSafeInteger(thread) &&
    thread >= 1
    ? { agent, session, thread }
    : undefined;
}

// notifiedSessionThread reads the thread a push or a notification names by
// its session and its number within it alone, as the service worker's
// NotifiedThread (push-data.ts), which shows it with its title alone, tags it
// by its session and number, keeps it so, and opens it at its old address or
// by the old message.
export function notifiedSessionThread(value: unknown) {
  const thread = sessionThreadOf(value);
  if (thread === undefined) {
    return undefined;
  }
  const message: SessionOpenThreadMessage = { type: "open-thread", ...thread };
  return {
    data: thread,
    tag: `${thread.agent}/${thread.session}/${thread.thread}`,
    heading: (title: string) => title,
    href: sessionThreadHref(thread),
    message,
  };
}
