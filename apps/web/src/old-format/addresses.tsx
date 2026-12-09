import {
  type SessionThread,
  sessionOpenThreadMessage,
  type ThreadIdResult,
} from "@wayfarerlabs/agention-api";
import { useEffect } from "react";
import { request, sessionPath } from "../api.ts";
import { Loadable, usePageTitle } from "../components.tsx";
import { useResource } from "../data.ts";
import { openedThreadState } from "../opening-threads.tsx";
import { navigate } from "../router.tsx";
import { threadHref } from "../routes.ts";
import { sessionThreadHref } from "./session-thread.ts";

// Old addresses, and the old message an older service worker posts, which
// the shell looks up and replaces with the thread's own; session-thread.ts
// says what the old format is and what removes it (agention#218).

// findThreadId finds a thread's number by its session and its number within
// it, through the web mount's lookup. A thread the operator has none of fails
// as not_found.
export async function findThreadId(
  { agent, session, thread }: SessionThread,
  signal?: AbortSignal,
): Promise<number> {
  const path = sessionPath(agent, session, `/threads/${thread}/id`);
  return (await request<ThreadIdResult>("GET", path, { signal })).id;
}

// SessionThreadView looks up the thread an old address names and replaces
// the address with the thread's own, keeping the list it returns to; while it
// looks, or when the operator has no such thread, it shows what the thread
// page shows while it loads, or that it is not found.
export function SessionThreadView({ thread }: { thread: SessionThread }) {
  const found = useResource((signal) => findThreadId(thread, signal));
  useEffect(() => {
    if (found.data !== undefined) {
      navigate(threadHref(found.data), { replace: true, state: window.history.state });
    }
  }, [found.data]);
  usePageTitle("Thread");
  return (
    <Loadable data={undefined} failure={found.failure} retry={found.refresh}>
      {() => null}
    </Loadable>
  );
}

// openSessionThread opens the thread a message from the service worker
// names by its session and its number within it, as a worker older than
// numbering threads across the system names it, and the current one does for
// a notification such a worker showed, at its old address. A message of any
// other shape is ignored.
export function openSessionThread(data: unknown): void {
  const message = sessionOpenThreadMessage.safeParse(data);
  if (message.success) {
    navigate(sessionThreadHref(message.data), { state: openedThreadState() });
  }
}
