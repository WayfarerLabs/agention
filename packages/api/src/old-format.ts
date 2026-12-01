import { z } from "zod";
import { queryNumber, sequence, threadId } from "./bounds.ts";
import { name } from "./names.ts";
import { sessionParams } from "./routes.ts";

// The old format: a thread named by its session and its number within it, as
// everything from before threads were numbered across the system names it.
// The web UI still reads it in its old addresses, the drafts it kept under
// their old keys, and notifications an older service worker shows, and the
// push payload still carries it for such a worker. The first release more
// than 30 days after the one that numbered threads across the system removes
// this module and every reader of it (agention#218), each marked with that
// issue.

// A thread's number within its session, which counts from 1 in each session.
export const threadNumber = sequence.min(1);

// A thread by its session and its number within it.
export const sessionThread = z.object({ agent: name, session: name, thread: threadNumber });
export type SessionThread = z.infer<typeof sessionThread>;

// The old-address lookup's path parameters, and its answer: the thread's
// number across the system.
export const sessionThreadParams = sessionParams.extend({ number: queryNumber(threadNumber) });
export type SessionThreadParams = z.infer<typeof sessionThreadParams>;
export const threadIdResult = z.object({ id: threadId });
export type ThreadIdResult = z.infer<typeof threadIdResult>;

// The fields pushPayload carries for a device whose service worker is older
// than numbering threads across the system. A worker that old can outlive
// the 30 days while a web UI window stays open; it then shows its generic
// notification, which cannot open its thread: it focuses an open web UI
// window or opens the inbox, until every window closes.
export const oldPushFields = sessionThread;

// What a service worker that old tells a web UI window when the operator
// opens a notification, which the page still opens, and what the current one
// tells it for a notification such a worker showed.
export const sessionOpenThreadMessage = sessionThread.extend({ type: z.literal("open-thread") });
export type SessionOpenThreadMessage = z.infer<typeof sessionOpenThreadMessage>;
